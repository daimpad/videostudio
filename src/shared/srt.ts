import type {Sentence, Word} from './transcript';

/**
 * Klassische SRT-Untertitel aus Wörtern und Sätzen.
 * Die Untertiteldatei eines ungeschnittenen Videos schreibt die Transkription in Python (python/studio_py/srt.py).
 * Für ein geschnittenes Video entsteht sie hier aus dem umgerechneten Transkript, nach genau denselben Regeln.
 * Wer eine der beiden Fassungen ändert, ändert die andere mit: tests/integration/srtParity.test.ts vergleicht sie.
 */

export interface SrtCue {
  start: number;
  end: number;
  lines: string[];
}

export interface SrtOptions {
  maxCharsPerLine: number;
  maxLines: number;
  /** Höchstdauer eines Untertitels in Sekunden. */
  maxDurationSec: number;
}

export const SRT_DEFAULTS: SrtOptions = {maxCharsPerLine: 42, maxLines: 2, maxDurationSec: 6};

function timestamp(seconds: number, separator: ',' | '.'): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const pad = (value: number, digits: number) => String(value).padStart(digits, '0');
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(secs, 2)}${separator}${pad(totalMs % 1000, 3)}`;
}

export function formatSrtTimestamp(seconds: number): string {
  return timestamp(seconds, ',');
}

/** Zeitmarke in WebVTT: wie SRT, aber mit Punkt vor den Millisekunden. */
export function formatVttTimestamp(seconds: number): string {
  return timestamp(seconds, '.');
}

/** Füllt Zeilen der Reihe nach. Ein einzelnes überlanges Wort bekommt eine eigene Zeile. */
function wrap(texts: string[], maxChars: number): string[] {
  const lines: string[] = [];
  for (const text of texts) {
    const last = lines.length - 1;
    if (lines.length > 0 && lines[last].length + 1 + text.length <= maxChars) {
      lines[last] = `${lines[last]} ${text}`;
    } else {
      lines.push(text);
    }
  }
  return lines;
}

/** Sucht für zwei Zeilen den Umbruch mit möglichst gleich langen Zeilen. */
function balanceTwoLines(texts: string[], maxChars: number): string[] {
  let best: [string, string] | null = null;
  for (let split = 1; split < texts.length; split++) {
    const first = texts.slice(0, split).join(' ');
    const second = texts.slice(split).join(' ');
    if (first.length > maxChars || second.length > maxChars) continue;
    if (best === null || Math.abs(first.length - second.length) < Math.abs(best[0].length - best[1].length)) {
      best = [first, second];
    }
  }
  return best ?? wrap(texts, maxChars);
}

function makeCue(words: Word[], maxChars: number): SrtCue {
  const texts = words.map((word) => word.text);
  let lines = wrap(texts, maxChars);
  if (lines.length === 2) lines = balanceTwoLines(texts, maxChars);
  return {start: words[0].start, end: words[words.length - 1].end, lines};
}

const textLength = (words: Word[]) => words.reduce((sum, word) => sum + word.text.length, 0) + Math.max(0, words.length - 1);

function fits(words: Word[], options: SrtOptions): boolean {
  const lines = wrap(words.map((word) => word.text), options.maxCharsPerLine);
  return lines.length <= options.maxLines && words[words.length - 1].end - words[0].start <= options.maxDurationSec;
}

/** Gleicht die letzten beiden Untertitel eines Satzes an, damit kein kurzes Restwort allein steht. */
function rebalanceTail(groups: Word[][], options: SrtOptions): void {
  if (groups.length < 2) return;
  const previous = groups[groups.length - 2];
  const last = groups[groups.length - 1];
  while (previous.length > 1) {
    const moved = previous[previous.length - 1];
    const grown = [moved, ...last];
    const shrunkLength = textLength(previous) - moved.text.length - 1;
    if (textLength(grown) > shrunkLength || !fits(grown, options)) break;
    previous.pop();
    last.unshift(moved);
  }
}

/** Teilt jeden Satz in Untertitel, die Zeilenlänge, Zeilenzahl und Höchstdauer einhalten. */
export function buildSrtCues(words: Word[], sentences: Sentence[], options: SrtOptions = SRT_DEFAULTS): SrtCue[] {
  const cues: SrtCue[] = [];
  for (const sentence of sentences) {
    const groups: Word[][] = [];
    let current: Word[] = [];
    for (const word of words.slice(sentence.firstWord, sentence.lastWord + 1)) {
      const candidate = [...current, word];
      if (current.length > 0 && !fits(candidate, options)) {
        groups.push(current);
        current = [word];
      } else {
        current = candidate;
      }
    }
    if (current.length > 0) groups.push(current);
    rebalanceTail(groups, options);
    cues.push(...groups.map((group) => makeCue(group, options.maxCharsPerLine)));
  }
  for (let position = 0; position + 1 < cues.length; position++) {
    cues[position].end = Math.min(cues[position].end, cues[position + 1].start);
  }
  return cues;
}

export function toSrt(cues: SrtCue[]): string {
  return cues
    .map((cue, position) => `${position + 1}\n${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}\n${cue.lines.join('\n')}\n`)
    .join('\n');
}

/** &, < und > liest WebVTT als Auszeichnung, ein Pfeil im Text als neue Zeitzeile. */
function escapeVtt(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Dieselben Untertitel als WebVTT für eine Webseite, die sie selbst einblendet (Erklärfilm, Untertitel nie im Bild).
 * Ohne Nummern: Der Abspieler braucht keine Kennung je Eintrag.
 */
export function toWebVtt(cues: SrtCue[]): string {
  const body = cues
    .map((cue) => `${formatVttTimestamp(cue.start)} --> ${formatVttTimestamp(cue.end)}\n${cue.lines.map(escapeVtt).join('\n')}\n`)
    .join('\n');
  return body ? `WEBVTT\n\n${body}` : 'WEBVTT\n';
}
