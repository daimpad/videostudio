import path from 'node:path';
import {run} from '../exec';
import {fingerprintFile} from '../files';
import {mixSound, type SoundMixTrack} from './soundMix';

/**
 * Getrennte Tonspuren neben dem fertigen Erklärfilm: Stimme, Klänge und Musik je für sich, verlustfrei und genau so lang wie
 * der Film. Wird später eine davon ersetzt (eine andere Sprache, eine neue Musik), muss das Bild nicht neu gerendert werden.
 * Gemischt wird mit denselben Spuren und Pegeln wie im Film, aber vor der Lautheit: Die Summe der Spuren ist die Mischung,
 * aus der der Film entstanden ist.
 */

export const STEM_NAMES = ['stimme', 'klaenge', 'musik'] as const;
export type StemName = (typeof STEM_NAMES)[number];

/** Abstand zur Vollaussteuerung, den die lauteste Spur behält. FLAC speichert ganze Zahlen und schnitte darüber ab. */
export const STEM_HEADROOM_DB = 0.1;

export interface StemFile {
  name: StemName;
  /** Fertige FLAC-Datei im Zwischenordner. */
  file: string;
  sizeBytes: number;
  sha256: string;
}

export interface Stems {
  /** Um so viel sind alle Spuren gemeinsam leiser als in der Mischung (0 oder negativ). Ihr Verhältnis bleibt gleich. */
  gainDb: number;
  files: StemFile[];
}

/**
 * Gemeinsame Absenkung aller Spuren in ganzen dB, damit keine über die Vollaussteuerung reicht. Gemeinsam, weil sonst ihr
 * Verhältnis verloren ginge. Stille (−∞) braucht nichts.
 */
export function stemGainDb(peaksDb: readonly number[]): number {
  const over = Math.max(-Infinity, ...peaksDb) + STEM_HEADROOM_DB;
  return over > 0 ? -Math.ceil(over) : 0;
}

/** Spitze einer Tondatei in dBFS, auch über 0 (32 Bit Gleitkomma). Stille ergibt −∞. */
export function parsePeakDb(stderr: string): number {
  const match = /Peak level dB:\s*(-?inf|-?[\d.]+)/i.exec(stderr);
  if (!match) throw new Error('Die Spitze einer Tonspur konnte nicht gemessen werden: FFmpeg hat keinen Messwert geliefert.');
  return /inf/i.test(match[1]) ? -Infinity : Number(match[1]);
}

export interface StemsRequest {
  ffmpeg: string;
  durationSec: number;
  /** Tonspuren je Gruppe. Eine leere Gruppe bekommt keine Datei. */
  groups: Record<StemName, SoundMixTrack[]>;
  /** Zwischenordner, in dem gemischt und kodiert wird. */
  dir: string;
}

export async function writeStems({ffmpeg, durationSec, groups, dir}: StemsRequest): Promise<Stems> {
  const mixes: {name: StemName; wav: string; peakDb: number}[] = [];
  for (const name of STEM_NAMES) {
    if (groups[name].length === 0) continue;
    const wav = path.join(dir, `spur-${name}.wav`);
    await mixSound(ffmpeg, {base: null, durationSec, clipGains: [], tracks: groups[name], output: wav, draft: false});
    const {stderr} = await run(ffmpeg, ['-hide_banner', '-nostdin', '-nostats', '-i', wav, '-af', 'astats=measure_overall=Peak_level:measure_perchannel=none', '-f', 'null', '-']);
    mixes.push({name, wav, peakDb: parsePeakDb(stderr)});
  }
  const gainDb = stemGainDb(mixes.map((mix) => mix.peakDb));
  const files: StemFile[] = [];
  for (const {name, wav} of mixes) {
    const file = path.join(dir, `spur-${name}.flac`);
    await run(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-i', wav,
      ...(gainDb === 0 ? [] : ['-af', `volume=${gainDb}dB:precision=double`]),
      // s32 ist bei FLAC in FFmpeg die Kennung für 24 Bit.
      '-c:a', 'flac', '-sample_fmt', 's32',
      file,
    ]);
    const {sizeBytes, sha256} = await fingerprintFile(file);
    files.push({name, file, sizeBytes, sha256});
  }
  return {gainDb, files};
}
