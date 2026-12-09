import type {CutDraft, CutRuleSettings} from './cutplan';
import type {TimeRange} from './timeline';
import type {Sentence, Transcript, Word} from './transcript';

/**
 * Lokale Regeln für Schnittvorschläge. Sie laufen ohne Internet und brauchen nur das Transkript
 * und die gemessenen stillen Stellen im Ton.
 *
 * Grundsätze:
 * - Vorgeschlagen werden nur stille Pausen, ganze Sätze und Füllwörter am Satzrand. Nie wird mitten in ein Wort geschnitten.
 * - Eine Sprechpause wird nur gekürzt, wo der Ton wirklich still ist. Lachen oder Handlung ohne Worte bleiben stehen.
 * - Schnittgrenzen liegen in Pausen, mit Abstand zu den Wörtern, die stehen bleiben.
 * Die Regeln schlagen nur vor. Entschieden und freigegeben wird im Schnittplan.
 */

/** Abstand, den ein Schnitt vom Rand einer gemessenen Stille hält. Leise Anlaute liegen oft knapp unter der Messschwelle. */
const QUIET_INSET_SEC = 0.05;
/**
 * Stille, die so nah an Anfang oder Ende des Videos heranreicht, gilt als bis zum Rand reichend.
 * Bild- und Tonspur sind selten auf die Millisekunde gleich lang, und ein Zehntel Rest hinter einem Schnitt wäre nur ein Flackern.
 */
const FILE_EDGE_SEC = 0.1;
/** So weit darf gemessene Stille von einer Wortgrenze entfernt enden, um noch als angrenzend zu gelten. Wortzeiten sind ungenau. */
const SNAP_TOLERANCE_SEC = 0.25;
/** Ohne angrenzende Stille wird höchstens so weit über die entfernten Wörter hinaus geschnitten. */
const WORD_GUARD_SEC = 0.05;
/** Liegt weniger Abstand zum Nachbarwort, kann ein Schnitt hörbar sein. */
const TIGHT_GAP_SEC = 0.08;
/** Ein Füllwort am Satzrand wird nur vorgeschlagen, wenn es durch mindestens so viel Pause vom Satz getrennt ist. */
const FILLER_GAP_SEC = 0.1;
/** Ab dieser Ähnlichkeit (1 = wortgleich) gilt ein Satz als Wiederholung des nächsten. */
const REPEAT_SIMILARITY = 0.8;
/** Toleranz beim Vergleich von Zeiten, damit eine Grenze genau am Wortrand nicht als "im Wort" gilt. */
const EDGE_TOLERANCE_SEC = 0.01;

const FILLERS = new Set(['äh', 'ähm', 'ähem', 'öh', 'öhm', 'hm', 'hmm', 'mhm', 'eh', 'ehm', 'em', 'uh', 'uhm']);

const round3 = (value: number) => Math.round(value * 1000) / 1000;
const seconds = (value: number) => `${value.toFixed(1).replace('.', ',')} s`;
const quote = (text: string) => `„${text}“`;

/** Ein Wort ohne Satzzeichen und in Kleinbuchstaben, zum Vergleichen. */
const normalize = (text: string) => text.toLocaleLowerCase('de-DE').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

const tokensOf = (words: Word[], sentence: Sentence) =>
  words
    .slice(sentence.firstWord, sentence.lastWord + 1)
    .map((word) => normalize(word.text))
    .filter((token) => token !== '');

const isFiller = (word: Word) => FILLERS.has(normalize(word.text));

/**
 * Kürzt stille Stellen in Sprechpausen, vor dem ersten und nach dem letzten Wort.
 * Zu jedem Nachbarwort bleibt die halbe Restpause stehen.
 */
export function proposePauseCuts(words: Word[], quiet: TimeRange[], durationSec: number, settings: CutRuleSettings): CutDraft[] {
  if (words.length === 0) return [];
  const margin = settings.keepPauseSec / 2;
  const cuts: CutDraft[] = [];

  /** Eine Lücke zwischen zwei Wörtern oder am Rand des Videos. null heißt: kein Wort auf dieser Seite. */
  const gaps: {before: Word | null; after: Word | null}[] = [{before: null, after: words[0]}];
  for (let index = 0; index + 1 < words.length; index++) gaps.push({before: words[index], after: words[index + 1]});
  gaps.push({before: words[words.length - 1], after: null});

  for (const {before, after} of gaps) {
    const gapStart = before ? before.end : 0;
    const gapEnd = after ? after.start : durationSec;
    if (gapEnd - gapStart < settings.minCutSec) continue;
    const lowest = before ? gapStart + margin : 0;
    const highest = after ? gapEnd - margin : durationSec;
    for (const range of quiet) {
      if (range.endSec <= gapStart || range.startSec >= gapEnd) continue;
      // Am Rand des Videos gibt es keinen Anlaut zu schützen, dort entfällt der Abstand zur Stillegrenze.
      const quietStart = range.startSec <= FILE_EDGE_SEC ? 0 : range.startSec + QUIET_INSET_SEC;
      const quietEnd = range.endSec >= durationSec - FILE_EDGE_SEC ? durationSec : range.endSec - QUIET_INSET_SEC;
      const startSec = round3(Math.max(quietStart, lowest));
      const endSec = round3(Math.min(quietEnd, highest));
      if (endSec - startSec < settings.minCutSec) continue;
      const removed = seconds(endSec - startSec);
      const reason = !before
        ? `Stille vor dem ersten Wort: ${removed} werden entfernt.`
        : !after
          ? `Stille nach dem letzten Wort: ${removed} werden entfernt.`
          : `Stille Sprechpause nach ${quote(before.text)}: von ${seconds(gapEnd - gapStart)} Pause werden ${removed} entfernt.`;
      cuts.push({kind: 'pause', source: 'regel', startSec, endSec, reason, text: '', sentenceIds: []});
    }
  }
  return cuts;
}

export interface WordCutRange extends TimeRange {
  /** Kaum Abstand zu einem Nachbarwort: Der Schnitt kann hörbar sein. */
  tight: boolean;
}

/**
 * Der Bereich, der wegfällt, wenn die Wörter `first` bis `last` entfernt werden.
 * Angrenzende Stille fällt mit weg, bis auf die Restpause zum Nachbarwort. Geräusche ohne Worte bleiben stehen.
 */
export function cutRangeForWords(
  words: Word[],
  first: number,
  last: number,
  quiet: TimeRange[],
  durationSec: number,
  settings: CutRuleSettings,
): WordCutRange {
  const margin = settings.keepPauseSec / 2;
  const wordsStart = words[first].start;
  const wordsEnd = words[last].end;
  const previous = first > 0 ? words[first - 1] : null;
  const next = last + 1 < words.length ? words[last + 1] : null;
  const previousEnd = previous ? previous.end : 0;
  const nextStart = next ? next.start : durationSec;

  let startSec: number;
  const quietBefore = quiet
    .filter((range) => range.startSec < wordsStart && range.endSec >= wordsStart - SNAP_TOLERANCE_SEC && range.endSec > previousEnd)
    .sort((a, b) => b.endSec - a.endSec)[0];
  if (quietBefore) {
    const quietStart = quietBefore.startSec <= FILE_EDGE_SEC ? 0 : quietBefore.startSec + QUIET_INSET_SEC;
    startSec = Math.max(quietStart, previous ? previousEnd + margin : 0);
    // Reicht die Pause nicht für den Abstand, ist ihre Mitte der sicherste Ort.
    if (startSec > Math.min(quietBefore.endSec, wordsStart)) startSec = (previousEnd + wordsStart) / 2;
  } else {
    startSec = Math.max(wordsStart - WORD_GUARD_SEC, (previousEnd + wordsStart) / 2, 0);
  }

  let endSec: number;
  const quietAfter = quiet
    .filter((range) => range.endSec > wordsEnd && range.startSec <= wordsEnd + SNAP_TOLERANCE_SEC && range.startSec < nextStart)
    .sort((a, b) => a.startSec - b.startSec)[0];
  if (quietAfter) {
    const quietEnd = quietAfter.endSec >= durationSec - FILE_EDGE_SEC ? durationSec : quietAfter.endSec - QUIET_INSET_SEC;
    endSec = Math.min(quietEnd, next ? nextStart - margin : durationSec);
    if (endSec < Math.max(quietAfter.startSec, wordsEnd)) endSec = (wordsEnd + nextStart) / 2;
  } else {
    endSec = Math.min(wordsEnd + WORD_GUARD_SEC, (wordsEnd + nextStart) / 2, durationSec);
  }

  const tight = (previous !== null && wordsStart - previousEnd < TIGHT_GAP_SEC) || (next !== null && nextStart - wordsEnd < TIGHT_GAP_SEC);
  return {startSec: round3(startSec), endSec: round3(endSec), tight};
}

const TIGHT_NOTE = ' Achtung: Zum Nachbarwort ist kaum Abstand, der Schnitt kann hörbar sein.';

/**
 * Ein Schnitt, der die Sätze an den Positionen `first` bis `last` (in transcript.sentences) ganz entfernt.
 * Die Zeiten berechnet das Programm: Der Schnitt liegt in den Pausen davor und danach.
 */
export function draftForSentences(
  transcript: Transcript,
  first: number,
  last: number,
  quiet: TimeRange[],
  settings: CutRuleSettings,
  meta: Pick<CutDraft, 'kind' | 'source' | 'reason'>,
): CutDraft {
  const sentences = transcript.sentences.slice(first, last + 1);
  const range = cutRangeForWords(transcript.words, sentences[0].firstWord, sentences[sentences.length - 1].lastWord, quiet, transcript.durationSec, settings);
  return {
    kind: meta.kind,
    source: meta.source,
    startSec: range.startSec,
    endSec: range.endSec,
    reason: meta.reason + (range.tight ? TIGHT_NOTE : ''),
    text: sentences.map((sentence) => sentence.text).join(' '),
    sentenceIds: sentences.map((sentence) => sentence.id),
  };
}

/** Zahl der Änderungen, die aus der einen Wortfolge die andere machen. */
function editDistance(a: string[], b: string[]): number {
  let previous = Array.from({length: b.length + 1}, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/** Grund, warum ein Satz als früherer Anlauf des nächsten gilt, oder null. */
function repetitionReason(tokens: string[], nextTokens: string[], nextId: number): string | null {
  const isPrefix = tokens.length >= 2 && tokens.length <= nextTokens.length && tokens.every((token, index) => token === nextTokens[index]);
  if (isPrefix) {
    return tokens.length === nextTokens.length
      ? `Wiederholung: Satz ${nextId} sagt wortgleich dasselbe.`
      : `Erster Anlauf: Satz ${nextId} beginnt genauso und führt den Gedanken zu Ende.`;
  }
  if (tokens.length >= 3) {
    const similarity = 1 - editDistance(tokens, nextTokens) / Math.max(tokens.length, nextTokens.length);
    if (similarity >= REPEAT_SIMILARITY) return `Wiederholung: Satz ${nextId} sagt fast wortgleich dasselbe.`;
  }
  return null;
}

/**
 * Vorschläge zu ganzen Sätzen und zu Füllwörtern am Satzrand:
 * erster Anlauf oder Wiederholung des nächsten Satzes, abgebrochener Satz, Füllwort.
 * Zu jedem Satz gibt es höchstens einen Vorschlag.
 */
export function proposeSentenceCuts(transcript: Transcript, quiet: TimeRange[], settings: CutRuleSettings): CutDraft[] {
  const {words, sentences, durationSec} = transcript;
  const cuts: CutDraft[] = [];

  sentences.forEach((sentence, position) => {
    const wholeSentence = (kind: CutDraft['kind'], reason: string) =>
      draftForSentences(transcript, position, position, quiet, settings, {kind, source: 'regel', reason});

    const sentenceWords = words.slice(sentence.firstWord, sentence.lastWord + 1);
    const next = sentences[position + 1];

    if (next) {
      const reason = repetitionReason(tokensOf(words, sentence), tokensOf(words, next), next.id);
      if (reason !== null) {
        cuts.push(wholeSentence('wiederholung', reason));
        return;
      }
    }
    if (/(\.\.\.|…|-|–|—)$/.test(sentence.text.trim())) {
      cuts.push(wholeSentence('abbruch', 'Abgebrochener Satz: Er endet offen und wird nicht zu Ende geführt.'));
      return;
    }
    if (sentenceWords.every(isFiller)) {
      cuts.push(wholeSentence('fuellwort', 'Füllwort ohne Aussage.'));
      return;
    }

    // Füllwörter am Satzanfang oder Satzende, wenn eine kleine Pause sie vom Satz trennt.
    let leading = 0;
    while (leading < sentenceWords.length && isFiller(sentenceWords[leading])) leading++;
    let trailing = 0;
    while (trailing < sentenceWords.length - leading && isFiller(sentenceWords[sentenceWords.length - 1 - trailing])) trailing++;

    const edgeFiller = (first: number, last: number, where: string) => {
      const range = cutRangeForWords(words, first, last, quiet, durationSec, settings);
      cuts.push({
        kind: 'fuellwort',
        source: 'regel',
        startSec: range.startSec,
        endSec: range.endSec,
        reason: `Füllwort am ${where} von Satz ${sentence.id}.`,
        text: words.slice(first, last + 1).map((word) => word.text).join(' '),
        sentenceIds: [],
      });
    };
    if (leading > 0) {
      const last = sentence.firstWord + leading - 1;
      if (words[last + 1].start - words[last].end >= FILLER_GAP_SEC) edgeFiller(sentence.firstWord, last, 'Anfang');
    }
    if (trailing > 0) {
      const first = sentence.lastWord - trailing + 1;
      if (words[first].start - words[first - 1].end >= FILLER_GAP_SEC) edgeFiller(first, sentence.lastWord, 'Ende');
    }
  });
  return cuts;
}

/** Alle Vorschläge der lokalen Regeln in zeitlicher Reihenfolge. */
export function proposeRuleCuts(transcript: Transcript, quiet: TimeRange[], settings: CutRuleSettings): CutDraft[] {
  return [
    ...proposePauseCuts(transcript.words, quiet, transcript.durationSec, settings),
    ...proposeSentenceCuts(transcript, quiet, settings),
  ].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
}

/**
 * Was ein von Hand gesetzter Bereich entfernt: der Wortlaut und die Sätze, die ganz wegfallen.
 * Ein Wort zählt wie beim Rendern als entfernt, wenn seine Mitte im Bereich liegt.
 */
export function rangeContent(range: TimeRange, transcript: Transcript): Pick<CutDraft, 'text' | 'sentenceIds'> {
  const removed = (word: Word) => {
    const middle = (word.start + word.end) / 2;
    return middle >= range.startSec && middle < range.endSec;
  };
  const sentenceIds = transcript.sentences
    .filter((sentence) => transcript.words.slice(sentence.firstWord, sentence.lastWord + 1).every(removed))
    .map((sentence) => sentence.id);
  return {text: transcript.words.filter(removed).map((word) => word.text).join(' '), sentenceIds};
}

export interface CutRangeCheck {
  /** Gründe, warum der Schnitt so nicht geht. */
  errors: string[];
  /** Hinweise, über die der Nutzer selbst entscheidet. */
  warnings: string[];
}

/**
 * Prüft von Hand gesetzte Schnittgrenzen: Sie dürfen nicht mitten in einem Wort und nicht außerhalb des Videos liegen.
 * Fällt nur ein Teil eines Satzes weg, gibt es einen Hinweis.
 */
export function checkCutRange(range: TimeRange, transcript: Transcript): CutRangeCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const time = (value: number) => `${value.toFixed(2).replace('.', ',')} s`;

  if (range.startSec < 0 || range.endSec > transcript.durationSec + EDGE_TOLERANCE_SEC) {
    errors.push(`Der Schnitt (${time(range.startSec)} bis ${time(range.endSec)}) liegt nicht ganz im Video (0 bis ${time(transcript.durationSec)}).`);
  }
  for (const [label, boundary] of [['Der Anfang', range.startSec], ['Das Ende', range.endSec]] as const) {
    const word = transcript.words.find((entry) => boundary > entry.start + EDGE_TOLERANCE_SEC && boundary < entry.end - EDGE_TOLERANCE_SEC);
    if (word) {
      errors.push(`${label} des Schnitts (${time(boundary)}) liegt mitten im Wort ${quote(word.text)} (${time(word.start)} bis ${time(word.end)}).`);
    }
  }
  const removed = (word: Word) => {
    const middle = (word.start + word.end) / 2;
    return middle >= range.startSec && middle < range.endSec;
  };
  for (const sentence of transcript.sentences) {
    const sentenceWords = transcript.words.slice(sentence.firstWord, sentence.lastWord + 1);
    const count = sentenceWords.filter(removed).length;
    if (count > 0 && count < sentenceWords.length) {
      warnings.push(`Der Schnitt entfernt nur einen Teil von Satz ${sentence.id} (${quote(sentence.text)}). Die Aussage kann sich dadurch ändern.`);
    }
  }
  return {errors, warnings};
}
