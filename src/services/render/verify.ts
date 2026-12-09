import type {MediaInfo} from '../../shared/media';
import {measured} from '../../shared/text';

export interface ExportExpectation {
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  /** Ob das Video eine Tonspur haben muss. */
  audio: boolean;
}

/**
 * Prüft eine fertig geschriebene Datei gegen das Zielformat.
 * Grundlage sind die Angaben, die ffprobe aus der Datei selbst liest, nicht die Einstellungen des Exports.
 * frameDurations sind die in der Bildspur vorkommenden Bilddauern (siehe probeFrameDurations).
 * Rückgabe: Liste der Abweichungen, leer wenn alles stimmt.
 */
export function verifyExport(info: MediaInfo, expected: ExportExpectation, frameDurations: readonly number[]): string[] {
  const problems: string[] = [];
  if (!info.container.split(',').includes('mp4')) {
    problems.push(`Die Datei ist kein MP4 (Container: ${info.container}).`);
  }

  const video = info.video;
  if (!video) {
    problems.push('Die Datei hat keine Bildspur.');
  } else {
    if (video.codec !== 'h264') problems.push(`Der Bildcodec ist ${video.codec} statt h264.`);
    if (video.displayWidth !== expected.width || video.displayHeight !== expected.height) {
      problems.push(
        `Die Bildgröße ist ${video.displayWidth} × ${video.displayHeight} statt ${expected.width} × ${expected.height}.`,
      );
    }
    if (video.pixelFormat !== 'yuv420p') {
      problems.push(`Das Pixelformat ist ${video.pixelFormat ?? 'unbekannt'} statt yuv420p und damit nicht überall abspielbar.`);
    }
    if (frameDurations.length > 1) {
      problems.push(`Die Bildrate ist nicht konstant: Die Bilder sind unterschiedlich lang (${frameDurations.length} verschiedene Bildabstände).`);
    } else if (video.variableFrameRateSuspected) {
      problems.push(`Die Bildrate ist nicht konstant (Nennwert ${video.nominalFps}, Durchschnitt ${video.averageFps.toFixed(4)}).`);
    } else if (Math.abs(video.nominalFps - expected.fps) > 0.001) {
      problems.push(`Die Bildrate ist ${video.nominalFps} statt ${expected.fps} Bilder pro Sekunde.`);
    }
    const expectedSec = expected.durationInFrames / expected.fps;
    const actualSec = video.durationSec ?? info.durationSec;
    const toleranceSec = 1 / expected.fps + 0.001;
    if (Math.abs(actualSec - expectedSec) > toleranceSec) {
      problems.push(`Die Länge ist ${actualSec.toFixed(3)} s statt ${expectedSec.toFixed(3)} s.`);
    }
  }

  const audio = info.audio;
  if (expected.audio) {
    if (!audio) {
      problems.push('Die Datei hat keine Tonspur.');
    } else {
      if (audio.codec !== 'aac') problems.push(`Der Toncodec ist ${audio.codec} statt aac.`);
      if (audio.sampleRate !== 48000) problems.push(`Die Abtastrate des Tons ist ${audio.sampleRate} Hz statt 48000 Hz.`);
    }
  }
  return problems;
}

/** Pegel, an der fertigen Datei gemessen. null, wenn der Ton still ist oder fehlt. */
export interface MeasuredLevels {
  integratedLufs: number | null;
  truePeakDb: number | null;
}

export interface LevelExpectation {
  /** Höchster zulässiger Spitzenpegel in dBTP oder null, wenn die Lautheit nicht angepasst wurde. */
  truePeakLimitDb: number | null;
}

/** Messungenauigkeit: Zwei Messungen derselben Datei unterscheiden sich um wenige Hundertstel Dezibel. */
export const PEAK_TOLERANCE_DB = 0.05;

/**
 * Prüft den Ton der fertigen Datei gegen die Spitzengrenze. Gemessen wird nach der AAC-Kodierung,
 * denn sie hebt einzelne Spitzen um einige Zehntel Dezibel an.
 */
export function verifyLevels(levels: MeasuredLevels, expected: LevelExpectation): string[] {
  if (expected.truePeakLimitDb === null || levels.truePeakDb === null) return [];
  if (levels.truePeakDb <= expected.truePeakLimitDb + PEAK_TOLERANCE_DB) return [];
  return [`Der Spitzenpegel liegt mit ${measured(levels.truePeakDb, 2)} dBTP über der Grenze von ${measured(expected.truePeakLimitDb, 2)} dBTP.`];
}
