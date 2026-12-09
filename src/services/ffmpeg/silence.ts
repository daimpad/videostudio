import type {TimeRange} from '../../shared/timeline';
import {run} from '../exec';

/**
 * Misst, wo der Ton einer Datei still ist (FFmpeg-Filter silencedetect).
 * Die Schnittregeln brauchen das, weil eine Sprechpause nicht still sein muss:
 * Lachen, Klatschen oder eine Handlung ohne Worte dürfen nicht als Pause wegfallen.
 */

export interface SilenceOptions {
  /** Leiser als dieser Pegel gilt als Stille. */
  thresholdDb: number;
  /** Kürzere Stille zählt nicht. */
  minSec: number;
}

export function buildSilenceArgs(input: string, options: SilenceOptions): string[] {
  return [
    '-hide_banner', '-nostdin', '-nostats',
    '-i', input,
    '-vn',
    '-af', `silencedetect=noise=${options.thresholdDb}dB:d=${options.minSec}`,
    '-f', 'null', '-',
  ];
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Liest die stillen Bereiche aus der Ausgabe von FFmpeg. Stille bis zum Dateiende hat dort kein eigenes Ende. */
export function parseSilenceReport(stderr: string, durationSec: number): TimeRange[] {
  const ranges: TimeRange[] = [];
  let openStart: number | null = null;
  const clamp = (value: number) => round3(Math.min(durationSec, Math.max(0, value)));
  for (const line of stderr.split(/\r?\n/)) {
    const start = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (start) {
      openStart = clamp(Number(start[1]));
      continue;
    }
    const end = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (end && openStart !== null) {
      const endSec = clamp(Number(end[1]));
      if (endSec > openStart) ranges.push({startSec: openStart, endSec});
      openStart = null;
    }
  }
  if (openStart !== null && durationSec > openStart) ranges.push({startSec: openStart, endSec: round3(durationSec)});
  return ranges;
}

/** Die stillen Bereiche einer Datei. Die Datei wird nur gelesen. */
export async function detectQuietRanges(file: string, options: SilenceOptions, durationSec: number, ffmpegPath = 'ffmpeg'): Promise<TimeRange[]> {
  const {stderr} = await run(ffmpegPath, buildSilenceArgs(file, options));
  return parseSilenceReport(stderr, durationSec);
}
