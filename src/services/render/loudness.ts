/**
 * Lautheit des fertigen Videos nach EBU R 128 mit dem FFmpeg-Filter loudnorm, in zwei Durchgängen:
 * erst messen, dann mit den Messwerten gleichmäßig anheben oder absenken.
 */

import {PEAK_TOLERANCE_DB} from './verify';

export interface LoudnessTarget {
  /** Ziel der integrierten Lautheit in LUFS. Für Social Media üblich: -14. */
  targetLufs: number;
  /** Höchster zulässiger Spitzenpegel in dBTP. */
  truePeakDb: number;
  /** Zulässige Lautheitsspanne in LU. */
  rangeLu: number;
}

export interface LoudnessMeasurement {
  inputI: number;
  inputTp: number;
  inputLra: number;
  inputThresh: number;
  outputI: number;
  outputTp: number;
  outputLra: number;
  targetOffset: number;
  /** "linear" (gleichmäßige Verstärkung) oder "dynamic" (mit Begrenzung der Spitzen). */
  normalizationType: string;
}

const numberOf = (value: unknown): number => {
  if (value === '-inf') return -Infinity;
  if (value === 'inf') return Infinity;
  return Number(value);
};

/** Liest den Messbericht, den loudnorm mit print_format=json ans Ende seiner Ausgabe schreibt. */
export function parseLoudnormReport(stderr: string): LoudnessMeasurement | null {
  const blocks = stderr.match(/\{[^{}]*"input_i"[^{}]*\}/g);
  if (!blocks) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(blocks[blocks.length - 1]);
  } catch {
    return null;
  }
  return {
    inputI: numberOf(raw.input_i),
    inputTp: numberOf(raw.input_tp),
    inputLra: numberOf(raw.input_lra),
    inputThresh: numberOf(raw.input_thresh),
    outputI: numberOf(raw.output_i),
    outputTp: numberOf(raw.output_tp),
    outputLra: numberOf(raw.output_lra),
    targetOffset: numberOf(raw.target_offset),
    normalizationType: String(raw.normalization_type ?? ''),
  };
}

/** Stiller oder fast stiller Ton lässt sich nicht sinnvoll auf eine Ziellautheit bringen. */
export function isSilent(measured: LoudnessMeasurement): boolean {
  return ![measured.inputI, measured.inputTp, measured.inputLra, measured.inputThresh, measured.targetOffset].every(Number.isFinite);
}

/**
 * Verständliche Fassung der Angabe, wie loudnorm angepasst hat.
 * "dynamic" wählt FFmpeg von selbst, wenn die gleichmäßige Anhebung die Spitzen über die Grenze heben würde.
 */
export function normalizationLabel(type: string): string {
  if (type === 'linear') return 'gleichmäßig angepasst';
  if (type === 'dynamic') return 'dynamisch angepasst, weil die Spitzen sonst über der Grenze lägen';
  return type;
}

/** Filterangabe für den ersten Durchgang (ohne Messwerte) oder den zweiten (mit Messwerten). */
export function loudnormFilter(target: LoudnessTarget, measured?: LoudnessMeasurement): string {
  const parts = [`I=${target.targetLufs}`, `TP=${target.truePeakDb}`, `LRA=${target.rangeLu}`];
  if (measured) {
    parts.push(
      `measured_I=${measured.inputI}`,
      `measured_TP=${measured.inputTp}`,
      `measured_LRA=${measured.inputLra}`,
      `measured_thresh=${measured.inputThresh}`,
      `offset=${measured.targetOffset}`,
      'linear=true',
    );
  }
  parts.push('print_format=json');
  return `loudnorm=${parts.join(':')}`;
}

/** Zuschlag, um den die Grenze beim erneuten Kodieren zusätzlich gesenkt wird. */
const PEAK_MARGIN_DB = 0.1;

/**
 * Die AAC-Kodierung hebt einzelne Spitzen leicht an: loudnorm hält die Grenze am unkomprimierten Ton ein, die fertige
 * Datei liegt trotzdem darüber (gemessen: -0,82 statt -1 dBTP). Deshalb wird die fertige Datei nachgemessen.
 * Rückgabe: die tiefere Grenze für einen neuen Durchgang oder null, wenn die Datei die Grenze einhält.
 */
export function nextPeakCeiling(ceilingDb: number, measuredTruePeakDb: number, limitDb: number): number | null {
  const over = measuredTruePeakDb - limitDb;
  if (!(over > PEAK_TOLERANCE_DB)) return null;
  return Math.round((ceilingDb - over - PEAK_MARGIN_DB) * 100) / 100;
}

/**
 * Erster Durchgang: nur messen, nichts schreiben. Der Bericht steht danach in der Fehlerausgabe.
 * Mit `before` wird hinter diesem Tonfilter gemessen (siehe peakHold.ts).
 */
export function buildMeasureArgs(input: string, target: LoudnessTarget, before: string | null = null): string[] {
  const filter = before === null ? loudnormFilter(target) : `${before},${loudnormFilter(target)}`;
  return ['-hide_banner', '-nostdin', '-nostats', '-i', input, '-vn', '-af', filter, '-f', 'null', '-'];
}

export interface FinalizeRequest {
  /** Gerendertes Video ohne Ton. */
  video: string;
  /** Unkomprimierter Ton als eigene Datei oder null, wenn das Video keinen Ton hat. */
  audio: string | null;
  /** Zieldatei, typischerweise eine .partial-Datei. */
  output: string;
  audioBitrateKbps: number;
  /** Tonfilter des zweiten Durchgangs oder null, wenn die Lautheit nicht angepasst wird. */
  filter: string | null;
}

/**
 * Macht aus dem gerenderten Bild und dem getrennten Ton die fertige MP4-Datei: Das Bild wird unverändert
 * übernommen, der Ton genau einmal als AAC kodiert. "faststart" lässt das Video im Netz sofort anlaufen.
 */
export function buildFinalizeArgs(request: FinalizeRequest): string[] {
  const args = ['-hide_banner', '-nostdin', '-nostats', '-y', '-i', request.video];
  if (request.audio !== null) args.push('-i', request.audio);
  args.push('-map', '0:v:0', '-c:v', 'copy');
  if (request.audio !== null) {
    args.push('-map', '1:a:0');
    if (request.filter !== null) args.push('-af', request.filter);
    args.push('-c:a', 'aac', '-b:a', `${request.audioBitrateKbps}k`, '-ar', '48000');
  } else {
    args.push('-an');
  }
  args.push('-movflags', '+faststart', request.output);
  return args;
}
