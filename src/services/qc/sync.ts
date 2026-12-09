import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {QC_LABELS, type QcCheck} from '../../shared/qc';
import type {TalkingHeadProps} from '../../shared/renderProps';
import {clock, decimal} from '../../shared/text';
import {transcriptSchema} from '../../shared/transcript';
import {run} from '../exec';
import {extractAudio16k} from '../ffmpeg/audio';
import {pythonExecutable} from '../transcribe/transcribeProject';
import {buildTranscribeArgs, parseWorkerEvent} from '../transcribe/worker';

/**
 * Gleichlauf von Untertiteln und Sprache: Das fertige Video wird mit einem kleinen Modell erneut transkribiert,
 * die erkannten Wortanfänge werden mit den Zeiten verglichen, zu denen die Untertitel die Wörter zeigen.
 * Die Messung ist grob (beide Seiten sind Schätzungen der Spracherkennung), findet aber, worauf es ankommt:
 * einen festen Versatz und Untertitel, die nach einem Schnitt nicht mehr zur Sprache passen.
 */

export interface TimedWord {
  text: string;
  startSec: number;
}

/** Wörter werden ohne Großschreibung und Satzzeichen verglichen. */
export const normalizeWord = (text: string) => text.toLocaleLowerCase('de-DE').replace(/[^\p{L}\p{N}]+/gu, '');

/** Die Wörter der eingeblendeten Untertitel mit den Zeiten des fertigen Videos. */
export function captionWords(pages: TalkingHeadProps['captionPages']): TimedWord[] {
  return pages.flatMap((page) => page.lines.flatMap((line) => line.map((word) => ({text: word.text, startSec: word.startSec}))));
}

export interface WordPair {
  /** Position in der Liste der erwarteten Wörter. */
  expected: number;
  /** Position in der Liste der erkannten Wörter. */
  heard: number;
  /** Erkannter Wortanfang minus Wortanfang im Untertitel. Positiv: Der Untertitel erscheint vor der Sprache. */
  offsetSec: number;
}

/** Mehr Wörter vergleicht die Zuordnung nicht, damit ihr Speicherbedarf klein bleibt. Reicht für rund 40 Minuten Sprache. */
const MAX_WORDS = 6000;

/**
 * Ordnet die Wörter beider Seiten einander zu: die längste gemeinsame Folge gleicher Wörter in gleicher Reihenfolge.
 * Was nur eine Seite kennt (verhört, ausgelassen, Füllwort), bleibt ohne Partner.
 */
export function alignWords(expected: readonly TimedWord[], heard: readonly TimedWord[]): WordPair[] {
  const left = expected.slice(0, MAX_WORDS).map((word) => normalizeWord(word.text));
  const right = heard.slice(0, MAX_WORDS).map((word) => normalizeWord(word.text));
  const rows = left.length + 1;
  const columns = right.length + 1;
  // lengths[i][j]: Länge der längsten gemeinsamen Folge ab Wort i links und Wort j rechts.
  const lengths = Array.from({length: rows}, () => new Uint16Array(columns));
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      lengths[i][j] = left[i] !== '' && left[i] === right[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const pairs: WordPair[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] !== '' && left[i] === right[j]) {
      pairs.push({expected: i, heard: j, offsetSec: heard[j].startSec - expected[i].startSec});
      i++;
      j++;
    } else if (lengths[i + 1][j] >= lengths[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Der Bericht nennt Zeiten auf die Millisekunde. Genauer ist die Messung ohnehin nicht. */
const millis = (seconds: number) => Math.round(seconds * 1000) / 1000;
const millisOrNull = (seconds: number | null) => (seconds === null ? null : millis(seconds));

export interface SyncSection {
  fromSec: number;
  toSec: number;
  matchedWords: number;
  medianOffsetSec: number | null;
}

export interface SyncStatistics {
  expectedWords: number;
  heardWords: number;
  matchedWords: number;
  /** Mittlerer Versatz über das ganze Video. Positiv: Die Untertitel erscheinen vor der Sprache. */
  medianOffsetSec: number | null;
  /** Dasselbe für jeden Abschnitt zwischen zwei Schnitten. Ohne Schnitt ist es ein Abschnitt. */
  sections: SyncSection[];
}

/** Vergleicht erwartete und erkannte Wörter, insgesamt und je Abschnitt zwischen den Schnittstellen des fertigen Videos. */
export function syncStatistics(expected: readonly TimedWord[], heard: readonly TimedWord[], cutPointsSec: readonly number[], durationSec: number): SyncStatistics {
  const spoken = expected.filter((word) => normalizeWord(word.text) !== '');
  const pairs = alignWords(spoken, heard);
  const bounds = [0, ...cutPointsSec.filter((point) => point > 0 && point < durationSec), durationSec];
  const sections: SyncSection[] = [];
  for (let index = 0; index + 1 < bounds.length; index++) {
    const fromSec = bounds[index];
    const toSec = bounds[index + 1];
    const last = index + 2 === bounds.length;
    const inside = pairs.filter((pair) => {
      const at = spoken[pair.expected].startSec;
      return at >= fromSec && (at < toSec || last);
    });
    sections.push({
      fromSec: millis(fromSec),
      toSec: millis(toSec),
      matchedWords: inside.length,
      medianOffsetSec: millisOrNull(median(inside.map((pair) => pair.offsetSec))),
    });
  }
  return {
    expectedWords: spoken.length,
    heardWords: heard.length,
    matchedWords: pairs.length,
    medianOffsetSec: millisOrNull(median(pairs.map((pair) => pair.offsetSec))),
    sections,
  };
}

export interface SyncSettings {
  /** So weit dürfen Untertitel und Sprache im Mittel auseinanderliegen. */
  toleranceSec: number;
}

/** Mit weniger zugeordneten Wörtern wird ein Abschnitt nicht für sich gewertet. */
const MIN_SECTION_WORDS = 4;
/** Unter diesem Anteil wiedererkannter Wörter ist der Vergleich nicht belastbar. */
const MIN_MATCHED_SHARE = 0.3;

const side = (offsetSec: number) => (offsetSec >= 0 ? 'vor' : 'nach');

/** Bewertet die Messung. Ohne Messung (stats = null) steht in `skipped`, warum sie nicht möglich war. */
export function syncCheck(stats: SyncStatistics | null, settings: SyncSettings, skipped = 'Die Prüfung ist abgeschaltet.'): QcCheck {
  const result = (status: QcCheck['status'], summary: string, findings: string[] = []): QcCheck => ({
    id: 'untertitel',
    label: QC_LABELS.untertitel,
    status,
    summary,
    findings,
    values: stats === null ? {} : {...stats, toleranceSec: settings.toleranceSec},
  });
  if (stats === null) return result('uebersprungen', skipped);
  if (stats.expectedWords === 0) return result('uebersprungen', 'Das Video zeigt keine Untertitel.');
  if (stats.heardWords === 0 || stats.medianOffsetSec === null) {
    return result('warnung', 'Im fertigen Video wurde keine Sprache erkannt. Der Gleichlauf der Untertitel ließ sich deshalb nicht prüfen.');
  }
  const recognised = `${stats.matchedWords} von ${stats.expectedWords} Wörtern wiedererkannt`;
  if (stats.matchedWords / stats.expectedWords < MIN_MATCHED_SHARE) {
    return result('warnung', `Nur ${recognised}. Der Vergleich ist damit nicht belastbar.`);
  }
  const findings: string[] = [];
  if (Math.abs(stats.medianOffsetSec) > settings.toleranceSec) {
    findings.push(`Die Untertitel erscheinen im Mittel ${decimal(Math.abs(stats.medianOffsetSec), 2)} s ${side(stats.medianOffsetSec)} der Sprache.`);
  } else {
    for (const section of stats.sections) {
      if (section.matchedWords < MIN_SECTION_WORDS || section.medianOffsetSec === null) continue;
      if (Math.abs(section.medianOffsetSec) <= settings.toleranceSec) continue;
      findings.push(
        `Zwischen ${clock(section.fromSec)} und ${clock(section.toSec)} erscheinen die Untertitel ${decimal(Math.abs(section.medianOffsetSec), 2)} s ${side(section.medianOffsetSec)} der Sprache.`,
      );
    }
  }
  const summary = `${recognised}. Die Untertitel erscheinen im Mittel ${decimal(Math.abs(stats.medianOffsetSec), 2)} s ${side(stats.medianOffsetSec)} der Sprache (erlaubt sind ${decimal(settings.toleranceSec, 2)} s).`;
  return result(findings.length > 0 ? 'fehler' : 'ok', summary, findings);
}

export interface HearOptions {
  ffmpeg: string;
  /** Ordner mit dem Python-Paket und der Umgebung `.venv`. */
  pythonDir: string;
  whisper: StudioConfig['whisper'];
  /** Das kleine Modell für die Kontrolle. */
  model: string;
  /** Ordner für Zwischendateien, der Aufrufer räumt ihn weg. */
  tempDir: string;
}

/** Fehler, nach dem die Prüfung übersprungen wird. Die Meldung sagt dem Nutzer, was zu tun ist. */
export class SyncUnavailableError extends Error {}

/**
 * Transkribiert den Ton eines fertigen Videos und liefert die erkannten Wörter mit ihren Anfangszeiten.
 * Das Modell muss schon auf dem Rechner liegen: Die Prüfung lädt nichts aus dem Netz nach.
 */
export async function hearWords(video: string, options: HearOptions): Promise<TimedWord[]> {
  const python = pythonExecutable(options.pythonDir);
  if (!(await fs.access(python).then(() => true, () => false))) {
    throw new SyncUnavailableError(`Die Python-Umgebung fehlt (${python}). Bitte zuerst scripts\\setup.ps1 ausführen.`);
  }
  const audio = path.join(options.tempDir, 'qc-ton.wav');
  const json = path.join(options.tempDir, 'qc-transkript.json');
  await extractAudio16k(options.ffmpeg, video, audio);

  let workerError: string | null = null;
  try {
    await run(python, buildTranscribeArgs({...options.whisper, model: options.model}, {audio, json, srt: path.join(options.tempDir, 'qc-transkript.srt')}), {
      cwd: options.pythonDir,
      env: {...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', HF_HUB_OFFLINE: '1'},
      onStdoutLine: (line) => {
        const event = parseWorkerEvent(line);
        if (event?.event === 'error' && typeof event.message === 'string') workerError = event.message;
      },
    });
  } catch (error) {
    const reason: string = workerError ?? (error as Error).message;
    if (/LocalEntryNotFound|offline|snapshot|cached/i.test(reason)) {
      throw new SyncUnavailableError(`Das Prüfmodell „${options.model}“ liegt noch nicht auf diesem Rechner. Bitte einmal scripts\\setup.ps1 ausführen.`);
    }
    throw new SyncUnavailableError(`Die erneute Transkription ist fehlgeschlagen: ${reason}`);
  }
  const parsed = transcriptSchema.safeParse(JSON.parse(await fs.readFile(json, 'utf8')));
  if (!parsed.success) throw new SyncUnavailableError('Die erneute Transkription hat kein lesbares Ergebnis geliefert.');
  return parsed.data.words.map((word) => ({text: word.text, startSec: word.start}));
}
