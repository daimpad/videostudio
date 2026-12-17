import fs from 'node:fs/promises';
import {dbToLinear} from '../../shared/montageAudio';
import {run} from '../exec';
import {MAX_INLINE_FILTER_CHARS} from './cutFades';

/**
 * Mischt Musik und Geräusche unter den Originalton einer Montage und stellt dessen Lautstärke je Ausschnitt ein.
 * Gerechnet wird mit FFmpeg auf dem unkomprimierten Ton des gerenderten Videos, wie bei den Tonblenden und der Lautheit:
 * Beginn, Länge und Blenden jeder Spur stimmen so auf den Abtastwert genau. Die Mischung bleibt bis zur Lautheit in 32 Bit
 * Gleitkomma, damit laute Stellen nicht abgeschnitten werden. Die Tondateien werden nur gelesen.
 */

/** Abtastrate der Mischung. Remotion liefert den Originalton mit 48 kHz, alles andere wird darauf umgerechnet. */
export const MIX_SAMPLE_RATE = 48000;

/**
 * Im Entwurf wird keine Lautheit eingestellt. Damit eine laute Mischung dort nicht abgeschnitten wird, nimmt ein Begrenzer
 * alles zurück, was über die Vollaussteuerung hinausginge (1 entspricht 0 dBFS). Tiefer darf die Grenze nicht liegen:
 * Die Clips reichen selbst bis zur Vollaussteuerung. Mit -1 dBFS wurde die Sprache der Probe im Entwurf um 0,22 dB leiser,
 * mit 1 bleibt sie auf das Hundertstel gleich (gemessen am 8. Dezember 2026, -13,25 dB in beiden Fällen).
 */
export const DRAFT_LIMIT = 1;

export interface SoundMixTrack {
  /** Die Tondatei. Wird nur gelesen. */
  file: string;
  /** Anzahl der Kanäle der Datei. */
  channels: number;
  /** Beginn im fertigen Video in Sekunden. */
  startSec: number;
  /** Ab dieser Stelle der Datei wird gespielt. */
  fromSec: number;
  durationSec: number;
  gainDb: number;
  fadeInSec: number;
  fadeOutSec: number;
}

export interface SoundMixRequest {
  /** Der Originalton des gerenderten Videos als WAV oder null, wenn kein Clip Ton hat. Wird nur gelesen. */
  base: string | null;
  /** Länge des Videos in Sekunden. */
  durationSec: number;
  /** Lautstärke des Originaltons: Jeder Eintrag gilt ab `startSec` bis zum nächsten. */
  clipGains: {startSec: number; gainDb: number}[];
  tracks: SoundMixTrack[];
  /** Zieldatei (WAV). */
  output: string;
  /**
   * Entwurf: Spitzen werden begrenzt. Geschrieben wird immer in 32 Bit Gleitkomma, im fertigen Video für die Lautheit, im
   * Entwurf, weil FFmpeg eine 16-Bit-WAV-Datei auf S/PDIF-Daten prüft und eine Mischung, die mit einem gleichmäßigen Ton
   * beginnt, sonst als MPEG-Ton liest und kürzt.
   */
  draft: boolean;
}

/** Wie trackChain eine Mono-Datei auf beide Kanäle legt: in voller Lautstärke. */
const MONO_TO_STEREO = 'pan=stereo|c0=c0|c1=c0';

/**
 * Tonfilter, mit dem eine Datei so gemessen wird, wie sie gemischt wird, oder null, wenn sie unverändert gemessen werden kann.
 * Eine Mono-Datei liegt in der Mischung auf beiden Kanälen und ist dort 3 dB lauter als allein gemessen
 * (gemessen am 17. Dezember 2026 an einer Aufnahme der Stimme: 3,01 dB). `after` kommt dahinter, etwa angehängte Stille.
 */
export function asMixedMeasureFilter(channels: number, after: string | null = null): string | null {
  const parts = channels === 1 ? [MONO_TO_STEREO] : [];
  if (after !== null) parts.push(after);
  return parts.length > 0 ? parts.join(',') : null;
}

const format = (value: number) => String(Number(value.toFixed(6)));

const NORMALIZED = `aresample=${MIX_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;

/**
 * Pegel abhängig von der Stelle als Entscheidungsbaum: FFmpeg rechnet pro Abtastwert nur wenige Vergleiche,
 * egal wie viele Ausschnitte es gibt (siehe cutFades.ts).
 * Verglichen wird die Nummer des Abtastwerts n und nicht die Zeit t. FFmpeg rechnet t als n mal 1/48000, und das liegt
 * durch die Rundung manchmal knapp unter dem glatten Wert: Gemessen begann die neue Lautstärke bei 1,5 s einen Abtastwert zu spät.
 */
function levelExpression(steps: {startSample: number; level: number}[]): string {
  if (steps.length === 1) return format(steps[0].level);
  const half = Math.ceil(steps.length / 2);
  const right = steps.slice(half);
  return `if(lt(n,${right[0].startSample}),${levelExpression(steps.slice(0, half))},${levelExpression(right)})`;
}

/** Filter für die Lautstärke des Originaltons oder null, wenn er überall unverändert bleibt. */
function clipGainFilter(clipGains: SoundMixRequest['clipGains']): string | null {
  const steps: {startSample: number; level: number}[] = [];
  for (const entry of [...clipGains].sort((a, b) => a.startSec - b.startSec)) {
    const level = Number(dbToLinear(entry.gainDb).toFixed(6));
    // Benachbarte Ausschnitte mit derselben Lautstärke brauchen keine eigene Stufe.
    if (steps.length > 0 && steps[steps.length - 1].level === level) continue;
    steps.push({startSample: Math.round(entry.startSec * MIX_SAMPLE_RATE), level});
  }
  if (steps.length === 0 || (steps.length === 1 && steps[0].level === 1)) return null;
  return `aeval='val(ch)*${levelExpression(steps)}':c=same`;
}

function trackChain(track: SoundMixTrack, input: number): string {
  const parts = [`atrim=start=${format(track.fromSec)}:duration=${format(track.durationSec)}`, 'asetpts=PTS-STARTPTS'];
  // Eine Mono-Datei kommt in voller Lautstärke auf beide Kanäle, so wie dieselbe Aufnahme als Stereo-Datei.
  // Die übliche Umrechnung von FFmpeg nähme ihr 3 dB (gemessen: -6,0 dB werden zu -9,0 dB je Kanal).
  if (track.channels === 1) parts.push(MONO_TO_STEREO);
  parts.push(NORMALIZED);
  if (track.fadeInSec > 0) parts.push(`afade=t=in:st=0:d=${format(track.fadeInSec)}`);
  if (track.fadeOutSec > 0) parts.push(`afade=t=out:st=${format(track.durationSec - track.fadeOutSec)}:d=${format(track.fadeOutSec)}`);
  if (track.gainDb !== 0) parts.push(`volume=${format(track.gainDb)}dB`);
  // Verzögert wird in Abtastwerten, nicht in Millisekunden: So liegt die Spur genau an ihrer Stelle.
  const delay = Math.round(track.startSec * MIX_SAMPLE_RATE);
  if (delay > 0) parts.push(`adelay=${delay}S:all=1`);
  return `[${input}:a]${parts.join(',')}[t${input}]`;
}

/**
 * Der Filtergraph der Mischung. Eingang 0 ist der Originalton (oder Stille), die Eingänge 1 bis n sind die Tonspuren
 * in ihrer Reihenfolge. `normalize=0` lässt die Pegel, wie sie sind: Sonst würde jede weitere Spur alle anderen leiser machen.
 * Das Ergebnis ist so lang wie der Originalton, also wie das Video.
 */
export function soundMixGraph(request: Pick<SoundMixRequest, 'clipGains' | 'tracks' | 'draft'>): string {
  const gain = clipGainFilter(request.clipGains);
  const chains = [`[0:a]${NORMALIZED}${gain === null ? '' : `,${gain}`}[base]`];
  request.tracks.forEach((track, index) => chains.push(trackChain(track, index + 1)));
  const mixed =
    request.tracks.length === 0
      ? '[base]anull'
      : `[base]${request.tracks.map((_, index) => `[t${index + 1}]`).join('')}amix=inputs=${request.tracks.length + 1}:duration=first:dropout_transition=0:normalize=0`;
  const limiter = request.draft ? `,alimiter=limit=${DRAFT_LIMIT}:level=false:latency=true` : '';
  chains.push(`${mixed}${limiter}[out]`);
  return chains.join(';');
}

/** Aufruf von FFmpeg. `script` ist der Inhalt, der vorher in die Filterdatei gehört, oder null. */
export function buildSoundMixArgs(request: SoundMixRequest, scriptFile: string): {args: string[]; script: string | null} {
  const graph = soundMixGraph(request);
  const inline = graph.length <= MAX_INLINE_FILTER_CHARS;
  return {
    args: [
      '-hide_banner', '-nostdin', '-nostats', '-y',
      ...(request.base !== null
        ? ['-i', request.base]
        : ['-f', 'lavfi', '-t', format(request.durationSec), '-i', `anullsrc=r=${MIX_SAMPLE_RATE}:cl=stereo`]),
      ...request.tracks.flatMap((track) => ['-i', track.file]),
      ...(inline ? ['-filter_complex', graph] : ['-/filter_complex', scriptFile]),
      '-map', '[out]',
      '-c:a', 'pcm_f32le',
      '-ar', String(MIX_SAMPLE_RATE),
      request.output,
    ],
    script: inline ? null : graph,
  };
}

/** Schreibt die Mischung. Bei einem Fehler bleibt keine halbe Datei liegen. */
export async function mixSound(ffmpeg: string, request: SoundMixRequest): Promise<void> {
  const scriptFile = `${request.output}.filter.txt`;
  const {args, script} = buildSoundMixArgs(request, scriptFile);
  try {
    if (script !== null) await fs.writeFile(scriptFile, script, 'utf8');
    await run(ffmpeg, args);
  } catch (error) {
    await fs.rm(request.output, {force: true});
    throw error;
  } finally {
    if (script !== null) await fs.rm(scriptFile, {force: true});
  }
}
