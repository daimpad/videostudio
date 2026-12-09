import fs from 'node:fs/promises';
import path from 'node:path';
import {renderMedia, selectComposition} from '@remotion/renderer';
import {VERSION as REMOTION_VERSION} from 'remotion/version';
import type {StudioConfig} from '../../shared/config';
import type {ExportReport} from '../../shared/exportReport';
import type {MediaInfo} from '../../shared/media';
import {run} from '../exec';
import {probeFile, probeFrameDurations} from '../ffmpeg/probe';
import {finalizeFile, partialPath} from '../files';
import {applyCutFades} from './cutFades';
import {buildFinalizeArgs, buildMeasureArgs, isSilent, loudnormFilter, nextPeakCeiling, parseLoudnormReport, type LoudnessMeasurement} from './loudness';
import {nextVersionIn, versionedName} from './outputNames';
import {holdPeaks, peakHoldWarning, type LinearBlock} from './peakHold';
import {browserOptions, bundleComposition} from './prepare';
import {RENDER_RETRY, retryTransient} from './retry';
import {mixSound, type SoundMixTrack} from './soundMix';
import {verifyExport, verifyLevels} from './verify';

/**
 * Der gemeinsame Weg jedes Exports, ob einzelnes Video oder Montage: bündeln, rendern, Tonblenden an den Schnittstellen,
 * Musik und Geräusche daruntermischen, Lautheit, fertige Datei ablegen und nachmessen. Was gerendert wird, bestimmt der Aufrufer mit Komposition und Angaben.
 * Untertitel, Bericht und Qualitätsprüfung macht er danach selbst.
 */

export type RenderStage = 'vorbereiten' | 'rendern' | 'ton' | 'pruefung' | 'qualitaet';

export interface RenderCoreRequest {
  root: string;
  config: StudioConfig;
  /** Kennung der Komposition, die gerendert wird. */
  compositionId: string;
  /** Die fertig aufgelösten Angaben für die Komposition. */
  inputProps: Record<string, unknown>;
  /** Soll das Video eine Tonspur haben? */
  audio: boolean;
  /**
   * Musik, Geräusche und Lautstärken, die nach dem Rendern mit FFmpeg unter den Ton der Komposition gemischt werden.
   * Ohne Angabe bleibt der Ton, wie die Komposition ihn liefert.
   */
  sound?: {
    /** Liefert die Komposition selbst Ton? Sonst ist Stille die Grundlage der Mischung. */
    base: boolean;
    /** Lautstärke des Tons der Komposition: Jeder Eintrag gilt ab `startSec` bis zum nächsten. */
    clipGains: {startSec: number; gainDb: number}[];
    tracks: SoundMixTrack[];
  } | null;
  /** Schneller, verkleinerter Entwurf statt des fertigen Videos. */
  draft: boolean;
  /** Namensanfang der Ausgabedateien, vor der laufenden Nummer. */
  prefix: string;
  /** Ordner für das Video. */
  targetDir: string;
  /** Ordner für Bericht und Angaben. */
  analysisDir: string;
  /** Schnittstellen im fertigen Video in Sekunden. Dort wird der Ton kurz geblendet. */
  cutPoints: number[];
  /** Hinweise des Laufs. Was beim Rendern anfällt, kommt dazu. */
  warnings: string[];
  /** Ordner für Zwischendateien. Der Aufrufer räumt ihn weg. */
  tempDir: string;
  /** Beginn des ganzen Laufs, für die Zeitmessung. */
  started: number;
  onProgress?: (stage: RenderStage, percent: number) => void;
}

export interface RenderCoreResult {
  exportVersion: number;
  output: string;
  reportFile: string;
  propsFile: string;
  settings: ExportReport['settings'];
  timing: Omit<ExportReport['timing'], 'totalMs'>;
  loudness: ExportReport['loudness'];
  /** Länge der Tonblende an jeder Schnittstelle. null, wenn nicht geblendet wurde. */
  fadeMs: number | null;
  verification: ExportReport['verification'];
  outputInfo: MediaInfo;
}

const MAX_BROWSER_MESSAGES = 20;
/** So oft wird der Ton höchstens kodiert, um die Spitzengrenze auch an der fertigen Datei einzuhalten. */
const MAX_ENCODE_PASSES = 3;
const finiteOrNull = (value: number) => (Number.isFinite(value) ? value : null);

/**
 * Rendert eine Komposition als MP4 (H.264, AAC). Jeder Lauf bekommt eine neue Nummer, vorhandene Dateien werden nie überschrieben.
 * Die fertige Datei wird mit ffprobe nachgemessen.
 */
export async function renderComposition(request: RenderCoreRequest): Promise<RenderCoreResult> {
  const {root, config, draft, prefix, targetDir, analysisDir, tempDir, warnings, inputProps} = request;
  let partial: string | null = null;
  try {
    const quality = draft ? config.export.draft : config.export;
    const scale = draft ? config.export.draft.scale : 1;
    const exportVersion = await nextVersionIn([targetDir, analysisDir], prefix);
    const output = path.join(targetDir, versionedName(prefix, exportVersion, 'mp4'));
    const reportFile = path.join(analysisDir, versionedName(prefix, exportVersion, 'export.json'));
    const propsFile = path.join(analysisDir, versionedName(prefix, exportVersion, 'props.json'));
    await fs.mkdir(targetDir, {recursive: true});
    const prepareMs = Date.now() - request.started;

    const bundleStarted = Date.now();
    const serveUrl = await bundleComposition(root, path.join(tempDir, 'bundle'));
    const retry = {...RENDER_RETRY, onRetry: (message: string) => warnings.push(message)};
    const composition = await retryTransient(
      'Komposition laden',
      () => selectComposition({serveUrl, id: request.compositionId, inputProps, chromiumOptions: browserOptions(config), logLevel: 'error'}),
      retry,
    );
    const bundleMs = Date.now() - bundleStarted;

    // Entwurf: Remotion schreibt Bild und AAC-Ton direkt in eine Datei.
    // Fertiges Video: Der Ton kommt unkomprimiert als eigene WAV-Datei, damit er nur ein einziges Mal als AAC kodiert wird.
    // Dasselbe gilt für einen Entwurf, unter dessen Ton noch Musik und Geräusche gemischt werden.
    // Der Ton darf dabei nicht als "pcm-16" in der Videodatei verlangt werden: Remotion legt sein Zwischenvideo dann
    // als Matroska an, das Zeitstempel auf Millisekunden rundet. Die Bilder wären abwechselnd 33 und 34 ms lang.
    const sound = request.sound ?? null;
    const direct = draft && sound === null;
    const intermediate = path.join(tempDir, 'render.mp4');
    const audioFile = !direct && (sound === null ? request.audio : sound.base) ? path.join(tempDir, 'ton.wav') : null;
    const audioOptions = direct
      ? {audioCodec: 'aac' as const, audioBitrate: `${config.export.audioBitrateKbps}k` as const}
      : audioFile !== null
        ? {separateAudioTo: audioFile}
        : {muted: true};
    const browserMessages = new Set<string>();
    const renderStarted = Date.now();
    await retryTransient('Rendern', () => renderMedia({
      composition,
      serveUrl,
      inputProps,
      codec: 'h264',
      ...audioOptions,
      outputLocation: intermediate,
      crf: quality.crf,
      x264Preset: quality.preset,
      pixelFormat: 'yuv420p',
      colorSpace: 'bt709',
      imageFormat: 'jpeg',
      jpegQuality: quality.jpegQuality,
      scale,
      concurrency: config.export.concurrency,
      chromiumOptions: browserOptions(config),
      overwrite: true,
      logLevel: 'error',
      onBrowserLog: (log) => {
        if ((log.type === 'error' || log.type === 'warning') && browserMessages.size < MAX_BROWSER_MESSAGES) {
          browserMessages.add(log.text);
        }
      },
      onProgress: ({progress}) => request.onProgress?.('rendern', Math.round(progress * 100)),
    }), retry);
    const renderMs = Date.now() - renderStarted;
    for (const message of browserMessages) warnings.push(`Meldung beim Rendern: ${message}`);

    const audioStarted = Date.now();
    let loudness: ExportReport['loudness'] = null;
    let fadeMs: number | null = null;
    if (direct) {
      await finalizeFile(intermediate, output);
    } else {
      request.onProgress?.('ton', 0);
      // Erst die Tonblenden an den Schnittstellen, dann Musik und Geräusche, dann die Lautheit:
      // Geblendet wird so nur der Originalton, die Musik läuft über den Schnitt. Und loudnorm misst und regelt den Ton, der auch im Video landet.
      // Ein Entwurf bekommt weder Tonblenden noch Lautheit, die Mischung begrenzt dort nur die Spitzen.
      // Bei einer Mischung hält vor der Lautheit ein Begrenzer die Spitzen, damit loudnorm alle Stellen um denselben Betrag anpasst (peakHold.ts).
      let audio = audioFile;
      if (!draft && audioFile !== null) {
        const faded = path.join(tempDir, 'ton-blenden.wav');
        if (await applyCutFades(config.tools.ffmpeg, {input: audioFile, output: faded, points: request.cutPoints, fadeSec: config.cutting.fadeMs / 1000})) {
          audio = faded;
          fadeMs = config.cutting.fadeMs;
        }
      }
      if (sound !== null) {
        const mixed = path.join(tempDir, 'ton-mischung.wav');
        await mixSound(config.tools.ffmpeg, {
          base: audio,
          durationSec: composition.durationInFrames / composition.fps,
          clipGains: sound.clipGains,
          tracks: sound.tracks,
          output: mixed,
          draft,
        });
        audio = mixed;
      }
      const target = config.export.loudness;
      let measurement: LoudnessMeasurement | null = null;
      if (!draft && audio !== null && target.enabled) {
        measurement = parseLoudnormReport((await run(config.tools.ffmpeg, buildMeasureArgs(audio, target))).stderr);
        if (!measurement) {
          throw new Error('Die Lautheit des gerenderten Videos konnte nicht gemessen werden: FFmpeg hat keinen Messbericht geliefert.');
        }
        if (isSilent(measurement)) {
          warnings.push('Der Ton ist still. Die Lautheit wurde deshalb nicht angepasst.');
          loudness = {
            targetLufs: target.targetLufs,
            inputLufs: null,
            inputTruePeakDb: null,
            outputLufs: null,
            outputTruePeakDb: null,
            normalization: 'übersprungen, weil der Ton still ist',
          };
          measurement = null;
        }
      }
      partial = partialPath(output);
      const finalizeWith = (filter: string | null) =>
        run(config.tools.ffmpeg, buildFinalizeArgs({video: intermediate, audio, output: partial!, audioBitrateKbps: config.export.audioBitrateKbps, filter}));
      if (measurement === null) {
        await finalizeWith(null);
      } else {
        // Die AAC-Kodierung hebt einzelne Spitzen leicht an. Deshalb wird die fertige Datei nachgemessen und der Ton,
        // falls nötig, mit einer tieferen Grenze noch einmal kodiert. Das Bild wird dabei jedes Mal nur kopiert.
        let ceiling = target.truePeakDb;
        let blockedBy: LinearBlock | null = null;
        for (let pass = 1; ; pass++) {
          const passTarget = {...target, truePeakDb: ceiling};
          // Nur die Mischung einer Montage bekommt die Vorstufe. Ein einzelnes Video und eine Montage ohne Tongestaltung gehen den abgenommenen Weg.
          const held = sound !== null && audio !== null ? await holdPeaks(config.tools.ffmpeg, audio, passTarget, measurement) : null;
          blockedBy = held?.blockedBy ?? null;
          const stage = held?.filter ?? null;
          const loudnorm = loudnormFilter(passTarget, held?.measurement ?? measurement);
          const applied = parseLoudnormReport((await finalizeWith(stage === null ? loudnorm : `${stage},${loudnorm}`)).stderr);
          if (!applied) {
            throw new Error('Die Lautheit wurde angepasst, FFmpeg hat aber kein Ergebnis dazu gemeldet.');
          }
          const file = parseLoudnormReport((await run(config.tools.ffmpeg, buildMeasureArgs(partial, target))).stderr);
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
        if (sound !== null && loudness !== null && loudness.normalization !== 'linear') {
          // Sagt die Vorstufe nichts, hat loudnorm anders entschieden als vorausgerechnet: Dann waren es die Spitzen.
          warnings.push(peakHoldWarning(blockedBy ?? 'spitzen', measurement, target));
        }
      }
      await finalizeFile(partial, output);
      partial = null;
      request.onProgress?.('ton', 100);
    }
    const audioMs = Date.now() - audioStarted;

    request.onProgress?.('pruefung', 0);
    const {info: outputInfo} = await probeFile(output, config.tools.ffprobe);
    const settings: ExportReport['settings'] = {
      width: Math.round(composition.width * scale),
      height: Math.round(composition.height * scale),
      fps: composition.fps,
      durationInFrames: composition.durationInFrames,
      crf: quality.crf,
      preset: quality.preset,
      jpegQuality: quality.jpegQuality,
      scale,
      audioBitrateKbps: config.export.audioBitrateKbps,
      concurrency: config.export.concurrency,
      gl: config.export.gl,
    };
    const problems = verifyExport(
      outputInfo,
      {width: settings.width, height: settings.height, fps: settings.fps, durationInFrames: settings.durationInFrames, audio: request.audio},
      await probeFrameDurations(output, config.tools.ffprobe),
    );
    if (loudness?.truePeakLimitDb !== undefined) {
      problems.push(
        ...verifyLevels({integratedLufs: loudness.fileLufs ?? null, truePeakDb: loudness.fileTruePeakDb ?? null}, {truePeakLimitDb: loudness.truePeakLimitDb}),
      );
    }

    return {
      exportVersion,
      output,
      reportFile,
      propsFile,
      settings,
      timing: {
        prepareMs,
        bundleMs,
        renderMs,
        audioMs,
        renderFps: Number((composition.durationInFrames / (renderMs / 1000)).toFixed(2)),
      },
      loudness,
      fadeMs,
      verification: {ok: problems.length === 0, problems},
      outputInfo,
    };
  } finally {
    if (partial !== null) await fs.rm(partial, {force: true});
  }
}

/** Die Teile des Exportberichts, die bei jedem Export gleich entstehen. Was nur ein Einzelvideo oder nur eine Montage hat, kommt dazu. */
export function exportReportBase(
  core: RenderCoreResult,
  info: {project: string; draft: boolean; subtitles: string | null; warnings: string[]; started: number},
): Omit<ExportReport, 'cuts' | 'montage'> {
  return {
    version: 1,
    project: info.project,
    kind: info.draft ? 'draft' : 'final',
    exportVersion: core.exportVersion,
    createdAt: new Date().toISOString(),
    output: core.output,
    subtitles: info.subtitles,
    propsFile: core.propsFile,
    settings: core.settings,
    timing: {...core.timing, totalMs: Date.now() - info.started},
    loudness: core.loudness,
    verification: core.verification,
    outputInfo: core.outputInfo,
    warnings: info.warnings,
    remotionVersion: REMOTION_VERSION,
  };
}
