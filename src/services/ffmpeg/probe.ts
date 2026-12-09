import fs from 'node:fs/promises';
import type {AudioInfo, MediaInfo, VideoInfo} from '../../shared/media';
import {run} from '../exec';

const HDR_TRANSFERS = new Set(['smpte2084', 'arib-std-b67']);

type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null;
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const num = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

function parseRational(value: unknown): [number, number] | null {
  if (typeof value !== 'string') return null;
  const [n, d] = value.split('/').map(Number);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return null;
  return [n, d];
}

function readRotation(stream: Raw): VideoInfo['rotation'] {
  let degrees = 0;
  const sideData = Array.isArray(stream.side_data_list) ? stream.side_data_list : [];
  const withRotation = sideData.find((entry) => isObject(entry) && entry.rotation !== undefined);
  if (isObject(withRotation)) {
    degrees = num(withRotation.rotation);
  } else if (isObject(stream.tags) && stream.tags.rotate !== undefined) {
    degrees = num(stream.tags.rotate);
  }
  const quarterTurns = ((Math.round(degrees / 90) % 4) + 4) % 4;
  return (quarterTurns * 90) as VideoInfo['rotation'];
}

function readVideo(stream: Raw): VideoInfo {
  const codedWidth = num(stream.width);
  const codedHeight = num(stream.height);
  const rotation = readRotation(stream);
  const swapped = rotation === 90 || rotation === 270;
  const displayWidth = swapped ? codedHeight : codedWidth;
  const displayHeight = swapped ? codedWidth : codedHeight;

  const nominal = parseRational(stream.r_frame_rate);
  const average = parseRational(stream.avg_frame_rate);
  // Exakter Bruchvergleich: Bei konstanter Bildrate sind beide Angaben identisch.
  const ratesDiffer = nominal !== null && average !== null && nominal[0] * average[1] !== average[0] * nominal[1];

  const colorTransfer = text(stream.color_transfer);
  const streamDuration = num(stream.duration);
  return {
    codec: text(stream.codec_name) ?? 'unbekannt',
    codedWidth,
    codedHeight,
    rotation,
    displayWidth,
    displayHeight,
    orientation: displayHeight > displayWidth ? 'portrait' : displayHeight < displayWidth ? 'landscape' : 'square',
    nominalFps: nominal ? nominal[0] / nominal[1] : 0,
    averageFps: average ? average[0] / average[1] : 0,
    variableFrameRateSuspected: ratesDiffer,
    durationSec: streamDuration > 0 ? streamDuration : null,
    pixelFormat: text(stream.pix_fmt),
    colorSpace: text(stream.color_space),
    colorTransfer,
    colorPrimaries: text(stream.color_primaries),
    isHdr: colorTransfer !== null && HDR_TRANSFERS.has(colorTransfer),
  };
}

function readAudio(stream: Raw): AudioInfo {
  return {
    codec: text(stream.codec_name) ?? 'unbekannt',
    sampleRate: num(stream.sample_rate),
    channels: num(stream.channels),
  };
}

/** Übersetzt die JSON-Ausgabe von ffprobe in die Angaben, die das Studio braucht. */
export function parseProbeOutput(raw: unknown): MediaInfo {
  if (!isObject(raw) || !isObject(raw.format) || !Array.isArray(raw.streams)) {
    throw new Error('Unerwartete ffprobe-Ausgabe: Angaben zu Container oder Streams fehlen.');
  }
  const streams = raw.streams.filter(isObject);
  const videoStream = streams.find((stream) => stream.codec_type === 'video');
  const audioStream = streams.find((stream) => stream.codec_type === 'audio');
  const bitRate = num(raw.format.bit_rate);

  return {
    container: text(raw.format.format_name) ?? 'unbekannt',
    durationSec: num(raw.format.duration) || num(videoStream?.duration),
    sizeBytes: num(raw.format.size),
    bitRate: bitRate > 0 ? bitRate : null,
    video: videoStream ? readVideo(videoStream) : null,
    audio: audioStream ? readAudio(audioStream) : null,
  };
}

/**
 * Wertet die Liste der Bilddauern aus, die ffprobe für die Pakete der Bildspur ausgibt (eine Zahl pro Zeile).
 * Rückgabe: jede vorkommende Dauer einmal, aufsteigend. Bei exakt konstanter Bildrate ist es genau ein Wert.
 */
export function parseFrameDurations(stdout: string): number[] {
  const durations = new Set<number>();
  for (const line of stdout.split(/\r?\n/)) {
    const value = Number.parseInt(line.split(',')[0], 10);
    if (Number.isFinite(value)) durations.add(value);
  }
  return [...durations].sort((a, b) => a - b);
}

/**
 * Misst an der Datei selbst, wie lang die einzelnen Bilder sind (in Zeiteinheiten der Bildspur).
 * Der Vergleich von Nenn- und Durchschnittsbildrate allein übersieht gerundete Zeitstempel,
 * wenn sich die Rundungen über die Länge des Videos gerade ausgleichen.
 */
export async function probeFrameDurations(file: string, ffprobePath = 'ffprobe'): Promise<number[]> {
  const {stdout} = await run(ffprobePath, [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'packet=duration',
    '-of', 'csv=p=0',
    '-i', file,
  ]);
  return parseFrameDurations(stdout);
}

export interface ProbeResult {
  /** Vollständige ffprobe-Ausgabe, wird zur Nachvollziehbarkeit gespeichert. */
  raw: unknown;
  info: MediaInfo;
}

export async function probeFile(file: string, ffprobePath = 'ffprobe'): Promise<ProbeResult> {
  const {stdout} = await run(ffprobePath, [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    '-i', file,
  ]);
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new Error(`ffprobe hat keine lesbare Ausgabe geliefert für: ${file}`);
  }
  return {raw, info: parseProbeOutput(raw)};
}

/** Misst eine Datei mit ffprobe. Dienste nehmen die Messung als Angabe, damit der Server eine mit Gedächtnis mitgeben kann. */
export type ProbeFile = (file: string, ffprobePath?: string) => Promise<ProbeResult>;

/**
 * Eine Messung mit Gedächtnis: Solange Größe und Änderungszeit einer Datei gleich bleiben, wird sie nicht noch einmal gemessen.
 * Für den Server der Oberfläche, der bei jeder Änderung an einer Schnittliste dieselben Arbeitskopien und Materialdateien ansieht.
 * Gemessen am Nachbau des Brückenvideos (5 Clips, 12 Dateien Material): Jeder Abruf des Stands startete ffprobe 29-mal und dauerte
 * 1,9 s. Eine gescheiterte Messung und eine fehlende Datei merkt sie sich nicht.
 */
export function cachedProbe(probe: ProbeFile = probeFile): ProbeFile {
  const known = new Map<string, {key: string; result: ProbeResult}>();
  return async (file, ffprobePath) => {
    const stat = await fs.stat(file).catch(() => null);
    if (stat === null) return probe(file, ffprobePath);
    const key = `${stat.mtimeMs}:${stat.size}`;
    const hit = known.get(file);
    if (hit?.key === key) return hit.result;
    const result = await probe(file, ffprobePath);
    known.set(file, {key, result});
    return result;
  };
}
