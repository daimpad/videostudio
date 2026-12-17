import type {ExportReport} from '../../shared/exportReport';
import {run} from '../exec';
import {buildFinalizeArgs, buildMeasureArgs, loudnormFilter, nextPeakCeiling, parseLoudnormReport, type LoudnessMeasurement, type LoudnessTarget} from './loudness';
import {holdPeaks, type LinearBlock} from './peakHold';

/** So oft wird der Ton höchstens kodiert, bis die fertige Datei den Spitzenpegel einhält. */
export const MAX_ENCODE_PASSES = 3;

const finiteOrNull = (value: number) => (Number.isFinite(value) ? value : null);

export interface LoudnessPassRequest {
  ffmpeg: string;
  /** Gerendertes Bild ohne Ton. Wird nur kopiert. */
  video: string;
  /** Unkomprimierter Ton, der gemessen wurde. Wird nur gelesen. */
  audio: string;
  /** Zieldatei, typischerweise eine .partial-Datei. Sie wird bei jedem Durchgang neu geschrieben. */
  output: string;
  audioBitrateKbps: number;
  target: LoudnessTarget;
  /** Messung von `audio` im ersten Durchgang. */
  measurement: LoudnessMeasurement;
  /** Eine Mischung bekommt vor der Lautheit die Vorstufe, die ihre Spitzen hält (peakHold.ts). */
  holdPeaks: boolean;
}

export interface LoudnessPassResult {
  loudness: NonNullable<ExportReport['loudness']>;
  /** Was loudnorm bei einer Mischung zuletzt am gleichmäßigen Anpassen gehindert hat, oder null. */
  blockedBy: LinearBlock | null;
}

/**
 * Zweiter Durchgang der Lautheit: Bild kopieren, Ton mit loudnorm auf das Ziel bringen und als AAC kodieren.
 * Die AAC-Kodierung hebt einzelne Spitzen leicht an. Deshalb wird die fertige Datei nachgemessen und der Ton,
 * falls nötig, mit einer tieferen Grenze noch einmal kodiert. Das Bild wird dabei jedes Mal nur kopiert.
 * Gemeinsam benutzt vom Export (renderCore.ts) und vom Erklärfilm mit Stimme (renderExplainer.ts).
 */
export async function finishWithLoudness(request: LoudnessPassRequest): Promise<LoudnessPassResult> {
  const {ffmpeg, target, measurement} = request;
  let loudness: NonNullable<ExportReport['loudness']> | null = null;
  let ceiling = target.truePeakDb;
  let blockedBy: LinearBlock | null = null;
  for (let pass = 1; ; pass++) {
    const passTarget = {...target, truePeakDb: ceiling};
    // Nur eine Mischung bekommt die Vorstufe. Ein einzelnes Video und eine Montage ohne Tongestaltung gehen den abgenommenen Weg.
    const held = request.holdPeaks ? await holdPeaks(ffmpeg, request.audio, passTarget, measurement) : null;
    blockedBy = held?.blockedBy ?? null;
    const stage = held?.filter ?? null;
    const loudnorm = loudnormFilter(passTarget, held?.measurement ?? measurement);
    const filter = stage === null ? loudnorm : `${stage},${loudnorm}`;
    const applied = parseLoudnormReport(
      (await run(ffmpeg, buildFinalizeArgs({video: request.video, audio: request.audio, output: request.output, audioBitrateKbps: request.audioBitrateKbps, filter}))).stderr,
    );
    if (!applied) {
      throw new Error('Die Lautheit wurde angepasst, FFmpeg hat aber kein Ergebnis dazu gemeldet.');
    }
    const file = parseLoudnormReport((await run(ffmpeg, buildMeasureArgs(request.output, target))).stderr);
    if (!file) {
      throw new Error('Die Lautheit der fertigen Datei konnte nicht gemessen werden: FFmpeg hat keinen Messbericht geliefert.');
    }
    // Mit Vorstufe sieht loudnorm den schon begrenzten Ton. Im Bericht steht als Eingang, was gemischt wurde.
    const input = held?.applied ? measurement : applied;
    loudness = {
      targetLufs: target.targetLufs,
      inputLufs: finiteOrNull(input.inputI),
      inputTruePeakDb: finiteOrNull(input.inputTp),
      outputLufs: finiteOrNull(applied.outputI),
      outputTruePeakDb: finiteOrNull(applied.outputTp),
      normalization: applied.normalizationType,
      truePeakLimitDb: target.truePeakDb,
      fileLufs: finiteOrNull(file.inputI),
      fileTruePeakDb: finiteOrNull(file.inputTp),
      peakCeilingDb: ceiling,
      encodePasses: pass,
      ...(held?.applied ? {peakHold: held.applied} : {}),
    };
    const lower = nextPeakCeiling(ceiling, file.inputTp, target.truePeakDb);
    if (lower === null || pass === MAX_ENCODE_PASSES) break;
    ceiling = lower;
  }
  return {loudness, blockedBy};
}
