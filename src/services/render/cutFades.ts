import fs from 'node:fs/promises';
import {run} from '../exec';

/**
 * Tonblenden an den Schnittstellen: Der Ton wird kurz vor jedem Schnitt auf null ausgeblendet und gleich danach
 * wieder eingeblendet. Sonst knackt es, wenn zwei Tonstücke mitten in einer Schwingung aneinanderstoßen.
 * Gerechnet wird mit FFmpeg auf dem unkomprimierten Ton des gerenderten Videos, auf den Abtastwert genau.
 * Außerhalb der Blenden bleibt jeder Abtastwert unverändert.
 */

/**
 * Bis zu dieser Länge steht der Filter direkt in der Befehlszeile. Windows erlaubt gut 32 000 Zeichen
 * für den ganzen Aufruf, längere Filter gehen deshalb über eine Datei (FFmpeg ab Version 7).
 */
export const MAX_INLINE_FILTER_CHARS = 8000;

const format = (value: number) => String(Number(value.toFixed(6)));

/**
 * Pegel zwischen 0 und 1 abhängig von der Zeit t: An der nächstgelegenen Schnittstelle 0, im Abstand der Blendenlänge wieder 1.
 * Als Entscheidungsbaum geschrieben, damit FFmpeg pro Abtastwert nur wenige Vergleiche rechnet,
 * egal wie viele Schnitte es gibt.
 */
function gainExpression(points: number[], fade: string): string {
  if (points.length === 1) return `min(1,abs(t-${format(points[0])})/${fade})`;
  const half = Math.ceil(points.length / 2);
  const left = points.slice(0, half);
  const right = points.slice(half);
  const boundary = (left[left.length - 1] + right[0]) / 2;
  return `if(lt(t,${format(boundary)}),${gainExpression(left, fade)},${gainExpression(right, fade)})`;
}

/**
 * FFmpeg-Filter für die Blenden oder null, wenn nichts zu tun ist.
 * @param points Schnittstellen im fertigen Video in Sekunden
 * @param fadeSec Länge der Blende vor und nach jedem Schnitt in Sekunden, 0 schaltet ab
 */
export function cutFadeFilter(points: number[], fadeSec: number): string | null {
  if (points.length === 0 || !(fadeSec > 0)) return null;
  const sorted = [...new Set(points)].sort((a, b) => a - b);
  return `aeval='val(ch)*${gainExpression(sorted, format(fadeSec))}':c=same`;
}

export interface CutFadeArgsRequest {
  input: string;
  output: string;
  filter: string;
  /** Wohin ein Filter geschrieben wird, der für die Befehlszeile zu lang ist. */
  scriptFile: string;
}

/** Aufruf von FFmpeg. `script` ist der Inhalt, der vorher in die Filterdatei gehört, oder null. */
export function buildCutFadeArgs(request: CutFadeArgsRequest): {args: string[]; script: string | null} {
  const inline = request.filter.length <= MAX_INLINE_FILTER_CHARS;
  return {
    args: [
      '-hide_banner', '-nostdin', '-nostats', '-y',
      '-i', request.input,
      ...(inline ? ['-af', request.filter] : ['-/af', request.scriptFile]),
      '-c:a', 'pcm_s16le',
      request.output,
    ],
    script: inline ? null : request.filter,
  };
}

export interface CutFadeRequest {
  /** Unkomprimierter Ton des gerenderten Videos. Wird nur gelesen. */
  input: string;
  /** Zieldatei (WAV). */
  output: string;
  /** Schnittstellen im fertigen Video in Sekunden. */
  points: number[];
  fadeSec: number;
}

/** Schreibt den Ton mit Blenden an den Schnittstellen. Liefert false und schreibt nichts, wenn es nichts zu blenden gibt. */
export async function applyCutFades(ffmpeg: string, request: CutFadeRequest): Promise<boolean> {
  const filter = cutFadeFilter(request.points, request.fadeSec);
  if (filter === null) return false;
  const scriptFile = `${request.output}.filter.txt`;
  const {args, script} = buildCutFadeArgs({input: request.input, output: request.output, filter, scriptFile});
  try {
    if (script !== null) await fs.writeFile(scriptFile, script, 'utf8');
    await run(ffmpeg, args);
  } catch (error) {
    await fs.rm(request.output, {force: true});
    throw error;
  } finally {
    if (script !== null) await fs.rm(scriptFile, {force: true});
  }
  return true;
}
