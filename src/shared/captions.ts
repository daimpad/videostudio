import type {Sentence, Word} from './transcript';

/**
 * Bildet aus den Wörtern des Transkripts die eingeblendeten Untertitel.
 * Reine Rechenlogik ohne Remotion, damit Vorschau, Export und Tests dasselbe Ergebnis bekommen.
 * Alle Zeiten sind Sekunden in der Arbeitskopie.
 */

export interface CaptionOptions {
  maxCharsPerLine: number;
  maxLines: number;
  /** Eine längere Sprechpause beginnt immer einen neuen Untertitel. */
  maxPauseSec: number;
  /** So lange bleibt ein Untertitel nach seinem letzten Wort stehen, falls nicht vorher der nächste beginnt. */
  lingerSec: number;
  uppercase: boolean;
}

export interface CaptionWord {
  text: string;
  startSec: number;
  endSec: number;
}

export interface CaptionPage {
  index: number;
  startSec: number;
  endSec: number;
  lines: CaptionWord[][];
  /** Kleiner als 1, wenn ein einzelnes Wort länger als eine Zeile ist. Der Untertitel wird dann entsprechend verkleinert. */
  scale: number;
  /** Eigene Farbe des ganzen Untertitels (Schlagzeilen-Stil einer Montage). Ohne Angabe gelten Textfarbe und Hervorhebung der Gestaltung. */
  color?: string;
}

interface Group {
  words: CaptionWord[];
  /** Beginnt nach einer langen Sprechpause. Über diese Grenze werden keine Wörter verschoben. */
  afterPause: boolean;
}

/** Kürzeste Anzeigedauer in Sekunden, damit auch bei fehlerhaften Zeitmarken kein leerer Untertitel entsteht. */
const MIN_DURATION_SEC = 0.001;

const textLength = (words: CaptionWord[]) =>
  words.reduce((sum, word) => sum + word.text.length, 0) + Math.max(0, words.length - 1);

/** Füllt Zeile für Zeile auf. Ein Wort, das länger als eine Zeile ist, bekommt eine eigene. */
function wrap(words: CaptionWord[], maxChars: number): CaptionWord[][] {
  const lines: CaptionWord[][] = [];
  let current: CaptionWord[] = [];
  for (const word of words) {
    if (current.length > 0 && textLength(current) + 1 + word.text.length > maxChars) {
      lines.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

/** Wie wrap, aber zwei Zeilen werden möglichst gleich lang, weil das ruhiger wirkt und sich besser liest. */
function balancedLines(words: CaptionWord[], maxChars: number): CaptionWord[][] {
  const lines = wrap(words, maxChars);
  if (lines.length !== 2) return lines;
  let best = lines;
  let bestDifference = Math.abs(textLength(lines[0]) - textLength(lines[1]));
  for (let split = 1; split < words.length; split++) {
    const first = words.slice(0, split);
    const second = words.slice(split);
    if (textLength(first) > maxChars || textLength(second) > maxChars) continue;
    const difference = Math.abs(textLength(first) - textLength(second));
    if (difference < bestDifference) {
      best = [first, second];
      bestDifference = difference;
    }
  }
  return best;
}

/** Gleicht die letzten beiden Untertitel eines Satzes an, damit kein kurzes Restwort allein steht. */
function rebalanceTail(groups: Group[], fits: (words: CaptionWord[]) => boolean): void {
  if (groups.length < 2) return;
  const previous = groups[groups.length - 2];
  const last = groups[groups.length - 1];
  if (last.afterPause) return;
  while (previous.words.length > 1) {
    const moved = previous.words[previous.words.length - 1];
    const grown = [moved, ...last.words];
    const shrunkLength = textLength(previous.words) - moved.text.length - 1;
    if (textLength(grown) > shrunkLength || !fits(grown)) break;
    previous.words.pop();
    last.words.unshift(moved);
  }
}

export function buildCaptionPages(words: Word[], sentences: Sentence[], options: CaptionOptions): CaptionPage[] {
  const fits = (candidate: CaptionWord[]) => wrap(candidate, options.maxCharsPerLine).length <= options.maxLines;
  const groups: Group[] = [];

  for (const sentence of sentences) {
    const sentenceGroups: Group[] = [];
    let previousWord: CaptionWord | null = null;
    for (const word of words.slice(sentence.firstWord, sentence.lastWord + 1)) {
      const captionWord: CaptionWord = {
        text: options.uppercase ? word.text.toLocaleUpperCase('de-DE') : word.text,
        startSec: word.start,
        endSec: word.end,
      };
      const current = sentenceGroups[sentenceGroups.length - 1];
      const pause = previousWord !== null && captionWord.startSec - previousWord.endSec > options.maxPauseSec;
      if (current && !pause && fits([...current.words, captionWord])) {
        current.words.push(captionWord);
      } else {
        sentenceGroups.push({words: [captionWord], afterPause: pause});
      }
      previousWord = captionWord;
    }
    rebalanceTail(sentenceGroups, fits);
    groups.push(...sentenceGroups);
  }

  const pages: CaptionPage[] = [];
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index].words;
    const lines = balancedLines(group, options.maxCharsPerLine);
    const longest = Math.max(...lines.map(textLength));
    const previousEnd = index > 0 ? pages[index - 1].endSec : 0;
    const startSec = Math.max(group[0].startSec, previousEnd);
    const nextStart = index + 1 < groups.length ? groups[index + 1].words[0].startSec : Infinity;
    const endSec = Math.max(startSec + MIN_DURATION_SEC, Math.min(group[group.length - 1].endSec + options.lingerSec, nextStart));
    pages.push({
      index,
      startSec,
      endSec,
      lines,
      scale: longest > options.maxCharsPerLine ? options.maxCharsPerLine / longest : 1,
    });
  }
  return pages;
}

export interface HeadlineOptions {
  /** So viele Wörter hat ein Block höchstens. */
  maxWords: number;
  /** So viele Zeichen hat ein Block höchstens. Ein einzelnes längeres Wort steht allein. */
  maxChars: number;
  /** Breite der Zeile, geteilt durch die Schriftgröße der Gestaltung. Ein breiterer Block (textWidthEm) wird verkleinert. */
  fitEm: number;
  /** Eine längere Sprechpause beginnt immer einen neuen Block. */
  maxPauseSec: number;
  /** So lange bleibt ein Block nach seinem letzten Wort stehen, falls nicht vorher der nächste beginnt. */
  lingerSec: number;
  uppercase: boolean;
}

/**
 * Breite eines Zeichens, geteilt durch die Schriftgröße. Gemessen im Browser an Inter 900, der fettesten Schrift des Studios
 * (analysis/montage-probe-7c/schriftbreite.json), in Gruppen ähnlich breiter Zeichen. Leichtere Schnitte sind etwas schmaler.
 */
const GLYPH_EM: [RegExp, number][] = [
  [/\s/, 0.2],
  [/[.,:;!'"„“”]/, 0.38],
  [/[-–]/, 0.48],
  [/[Iijl]/, 0.3],
  [/[frt]/, 0.43],
  [/1/, 0.46],
  [/[0-9]/, 0.69],
  [/W/, 1.09],
  [/M/, 0.97],
  [/[mw]/, 0.95],
  [/[EFJL]/, 0.6],
  [/[BPRSTZ]/, 0.69],
  [/\p{Lu}/u, 0.78],
  [/\p{Ll}/u, 0.64],
];
/** Für alles andere: ein Zeichen von mittlerer Breite. */
const OTHER_GLYPH_EM = 0.65;

/**
 * Schätzt, wie breit ein Text in einer Zeile wird, geteilt durch die Schriftgröße. Damit entscheidet der Schlagzeilen-Stil,
 * ob ein Block in die Zeile passt. Die Zahl der Zeichen taugt dafür nicht: „WAS WOLLEN WIR“ ist bei gleicher Länge
 * um die Hälfte breiter als „IST DIE LILIE!“. Die Schätzung liegt bei Inter auf wenige Prozent an der gemessenen Breite
 * und eher darüber. Bei einer anderen Schrift ist sie nur ein Anhalt: Läuft dort ein Block über den Rand
 * oder bleibt er unnötig klein, hilft die Schriftgröße der Gestaltung oder maxChars der Schnittliste.
 */
export function textWidthEm(text: string): number {
  let width = 0;
  for (const char of text) {
    width += GLYPH_EM.find(([pattern]) => pattern.test(char))?.[1] ?? OTHER_GLYPH_EM;
  }
  return width;
}

/** Nach einem solchen Wort beginnt ein neuer Block: Eine Schlagzeile endet mit ihrem Satzzeichen. */
const ENDS_PHRASE = /[.!?…]["“”»«']?$/;

/**
 * Untertitel im Schlagzeilen-Stil: kurze Blöcke in einer einzigen Zeile. Ein Block endet nach `maxWords` Wörtern,
 * bevor er länger als `maxChars` Zeichen würde, nach einem Satzzeichen, am Satzende und vor einer langen Sprechpause.
 * Die Farbe eines Blocks kommt danach dazu (colorHeadlines).
 */
export function buildHeadlinePages(words: Word[], sentences: Sentence[], options: HeadlineOptions): CaptionPage[] {
  const blocks: CaptionWord[][] = [];
  for (const sentence of sentences) {
    let current: CaptionWord[] = [];
    const flush = () => {
      if (current.length > 0) blocks.push(current);
      current = [];
    };
    for (const word of words.slice(sentence.firstWord, sentence.lastWord + 1)) {
      const captionWord: CaptionWord = {
        text: options.uppercase ? word.text.toLocaleUpperCase('de-DE') : word.text,
        startSec: word.start,
        endSec: word.end,
      };
      const previous = current[current.length - 1];
      const pause = previous !== undefined && captionWord.startSec - previous.endSec > options.maxPauseSec;
      if (pause || current.length >= options.maxWords || (current.length > 0 && textLength([...current, captionWord]) > options.maxChars)) flush();
      current.push(captionWord);
      if (ENDS_PHRASE.test(captionWord.text)) flush();
    }
    flush();
  }

  const pages: CaptionPage[] = [];
  blocks.forEach((block, index) => {
    const previousEnd = index > 0 ? pages[index - 1].endSec : 0;
    const startSec = Math.max(block[0].startSec, previousEnd);
    const nextStart = index + 1 < blocks.length ? blocks[index + 1][0].startSec : Infinity;
    const endSec = Math.max(startSec + MIN_DURATION_SEC, Math.min(block[block.length - 1].endSec + options.lingerSec, nextStart));
    const widthEm = textWidthEm(block.map((word) => word.text).join(' '));
    pages.push({index, startSec, endSec, lines: [block], scale: widthEm > options.fitEm ? options.fitEm / widthEm : 1});
  });
  return pages;
}

/** Position des gerade gesprochenen Worts innerhalb des Untertitels (über alle Zeilen gezählt), -1 vor dem ersten Wort. */
export function activeWordIndex(page: CaptionPage, timeSec: number): number {
  let active = -1;
  let position = 0;
  for (const line of page.lines) {
    for (const word of line) {
      if (word.startSec <= timeSec) active = position;
      position++;
    }
  }
  return active;
}

/** Einblendzeitraum eines Untertitels in Bildern. */
export function pageFrames(page: CaptionPage, fps: number): {from: number; durationInFrames: number} {
  const from = Math.round(page.startSec * fps);
  return {from, durationInFrames: Math.max(1, Math.round(page.endSec * fps) - from)};
}

/** Der Untertitel, der in einem Bild zu sehen ist. Bei Überschneidung durch Rundung gewinnt der spätere. */
export function pageAtFrame(pages: CaptionPage[], frame: number, fps: number): {page: CaptionPage; localFrame: number} | null {
  for (let index = pages.length - 1; index >= 0; index--) {
    const {from, durationInFrames} = pageFrames(pages[index], fps);
    if (frame >= from + durationInFrames) return null;
    if (frame >= from) return {page: pages[index], localFrame: frame - from};
  }
  return null;
}
