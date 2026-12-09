import {clipGainDb, type Montage} from './montage';
import type {MontageCheck} from './montageCheck';

/**
 * Der Ton einer Montage als Rechnung: Originalton der Ausschnitte mit eigener Lautstärke, dazu Musik und Geräusche.
 * Wo eine Tonspur liegt und wie lange sie zu hören ist, rechnet die Prüfung aus (montageCheck.ts).
 * Hier entsteht daraus, was das Mischen wissen muss, und die Lautstärke über die Zeit für die Vorschau.
 */

/** Rechnet Dezibel in einen Faktor um: 0 dB bleibt 1, -6 dB halbiert, +6 dB verdoppelt den Pegel. */
export const dbToLinear = (db: number): number => 10 ** (db / 20);

/** Eine Tonspur, so wie sie gespielt wird: Zeiten im fertigen Video, Länge und Blenden schon auf Datei und Video begrenzt. */
export interface MontageSoundTrack {
  id: string;
  /** Dateiname im Materialordner der Montage. */
  file: string;
  /** Beginn im fertigen Video. */
  startSec: number;
  /** Ab dieser Stelle der Datei wird gespielt. */
  fromSec: number;
  durationSec: number;
  gainDb: number;
  fadeInSec: number;
  fadeOutSec: number;
}

/** Die Tongestaltung einer Montage. */
export interface MontageSound {
  /** Lautstärke des Originaltons je Ausschnitt, in der Reihenfolge des Videos. Jeder Eintrag gilt ab `startSec` bis zum nächsten. */
  clipGains: {clip: string; startSec: number; gainDb: number}[];
  /** Musik und Geräusche, die sich spielen lassen. */
  tracks: MontageSoundTrack[];
}

/**
 * Was beim Mischen zum Originalton dazukommt oder an ihm geändert wird. null, wenn nur der unveränderte Originalton zu hören ist:
 * Dann entsteht das Video auf demselben Weg wie ohne Tongestaltung.
 * Eine Tonspur, die sich nicht spielen lässt (Datei fehlt, Beginn hinter dem Ende), fehlt hier. Die Prüfung meldet sie als Fehler,
 * ein Entwurf entsteht ohne sie.
 */
export function montageSound(montage: Pick<Montage, 'clips'>, check: Pick<MontageCheck, 'timeline' | 'audio'>): MontageSound | null {
  const {timeline} = check;
  if (timeline === null) return null;
  const clipGains = timeline.segments.map((segment, position) => ({
    clip: segment.clipId,
    startSec: segment.fromFrame / timeline.fps,
    gainDb: montage.clips[position] === undefined ? 0 : clipGainDb(montage.clips[position]),
  }));
  const tracks: MontageSoundTrack[] = [];
  for (const track of check.audio) {
    if (track.startSec === null || track.durationSec === null || !(track.durationSec > 0)) continue;
    tracks.push({
      id: track.id,
      file: track.file,
      startSec: track.startSec,
      fromSec: track.fromSec,
      durationSec: track.durationSec,
      gainDb: track.gainDb,
      fadeInSec: track.fadeInSec,
      fadeOutSec: track.fadeOutSec,
    });
  }
  if (tracks.length === 0 && clipGains.every((entry) => entry.gainDb === 0)) return null;
  return {clipGains, tracks};
}

/**
 * Lautstärke einer Tonspur zu einem Zeitpunkt, gezählt ab ihrem Beginn: ihr Pegel mal Ein- und Ausblenden.
 * So spielt die Vorschau die Spur. Im gerenderten Video rechnet FFmpeg dieselbe Blende auf den Abtastwert genau.
 */
export function trackVolume(track: {volume: number; durationSec: number; fadeInSec: number; fadeOutSec: number}, tSec: number): number {
  if (tSec < 0 || tSec > track.durationSec) return 0;
  const fadeIn = track.fadeInSec > 0 ? Math.min(1, tSec / track.fadeInSec) : 1;
  const fadeOut = track.fadeOutSec > 0 ? Math.min(1, (track.durationSec - tSec) / track.fadeOutSec) : 1;
  return track.volume * fadeIn * fadeOut;
}
