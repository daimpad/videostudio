import {z} from 'zod';
import type {Transcript, Word} from './transcript';

/**
 * Textkorrekturen am Transkript, getrennt vom Ergebnis der Spracherkennung.
 *
 * Gespeichert wird nur, welcher Satz welchen Wortlaut bekommen soll. Das wirksame Transkript entsteht jedes Mal neu
 * aus dem Rohtranskript und diesen Korrekturen. So bleibt das Erkannte erhalten, und jede Korrektur lässt sich zurücknehmen.
 *
 * Korrigiert wird nur der Text. Der Ton ist derselbe geblieben, deshalb bleiben Anfang und Ende jedes Satzes stehen,
 * und unveränderte Wörter behalten ihre Zeiten. Nur wo sich Wörter ändern, wird deren Zeit neu aufgeteilt.
 */

export const correctionsSchema = z.strictObject({
  version: z.literal(1),
  /** Das Rohtranskript, zu dem die Korrekturen gehören. Nach einer neuen Transkription gelten sie nicht mehr. */
  basis: z.strictObject({createdAt: z.string(), wordCount: z.number().int().nonnegative()}),
  sentences: z.array(
    z.strictObject({
      sentenceId: z.number().int().positive(),
      /** Der korrigierte Wortlaut des ganzen Satzes. */
      text: z.string().min(1),
      correctedAt: z.string(),
    }),
  ),
});

export type TranscriptCorrections = z.infer<typeof correctionsSchema>;

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Einfache Leerzeichen zwischen den Wörtern, keine Zeilenumbrüche, nichts am Rand. */
export function normalizeSentenceText(text: string): string {
  return text.trim().split(/\s+/).filter(Boolean).join(' ');
}

interface Piece {
  old: Word[];
  fresh: string[];
}

/** Längste gemeinsame Wortfolge: Paare aus Position im alten und im neuen Satz, die gleich geblieben sind. */
function unchangedPairs(old: string[], fresh: string[]): [number, number][] {
  const rows = old.length + 1;
  const columns = fresh.length + 1;
  const length = Array.from({length: rows}, () => new Array<number>(columns).fill(0));
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = fresh.length - 1; j >= 0; j--) {
      length[i][j] = old[i] === fresh[j] ? length[i + 1][j + 1] + 1 : Math.max(length[i + 1][j], length[i][j + 1]);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < old.length && j < fresh.length) {
    if (old[i] === fresh[j]) pairs.push([i++, j++]);
    else if (length[i + 1][j] >= length[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Zerlegt den Satz in unveränderte Wörter und in Stellen, an denen alte Wörter durch neue ersetzt werden. */
function pieces(old: Word[], fresh: string[]): Piece[] {
  const result: Piece[] = [];
  let i = 0;
  let j = 0;
  const pushChange = (toOld: number, toFresh: number) => {
    if (toOld > i || toFresh > j) result.push({old: old.slice(i, toOld), fresh: fresh.slice(j, toFresh)});
  };
  for (const [oldPosition, freshPosition] of unchangedPairs(old.map((word) => word.text), fresh)) {
    pushChange(oldPosition, freshPosition);
    result.push({old: [old[oldPosition]], fresh: [fresh[freshPosition]]});
    i = oldPosition + 1;
    j = freshPosition + 1;
  }
  pushChange(old.length, fresh.length);

  // Ein eingefügtes Wort hat keine eigene Zeit. Es teilt sich die Zeit des Worts davor, am Satzanfang die des Worts danach.
  const merged: Piece[] = [];
  for (let position = 0; position < result.length; position++) {
    const piece = result[position];
    if (piece.old.length > 0 || piece.fresh.length === 0) {
      merged.push(piece);
    } else if (merged.length > 0) {
      const previous = merged[merged.length - 1];
      merged[merged.length - 1] = {old: previous.old, fresh: [...previous.fresh, ...piece.fresh]};
    } else {
      const next = result[++position];
      merged.push({old: next.old, fresh: [...piece.fresh, ...next.fresh]});
    }
  }
  return merged;
}

/** Verteilt neue Wörter nach ihrer Länge auf die Zeit der Wörter, die sie ersetzen. */
function spread(piece: Piece): Omit<Word, 'index'>[] {
  if (piece.fresh.length === 0) return [];
  if (piece.old.length === 1 && piece.fresh.length === 1 && piece.old[0].text === piece.fresh[0]) {
    const {start, end, text, probability} = piece.old[0];
    return [{start, end, text, probability}];
  }
  const from = piece.old[0].start;
  const to = piece.old[piece.old.length - 1].end;
  const total = piece.fresh.reduce((sum, text) => sum + text.length, 0);
  let done = 0;
  return piece.fresh.map((text) => {
    const start = round3(from + ((to - from) * done) / total);
    done += text.length;
    const end = round3(from + ((to - from) * done) / total);
    // Von Hand eingetragen: Am Wortlaut gibt es keinen Zweifel mehr.
    return {start, end: Math.max(start, end), text, probability: 1};
  });
}

/** Gibt einem Satz einen neuen Wortlaut. Das übergebene Transkript bleibt unverändert. */
export function correctSentence(transcript: Transcript, sentenceId: number, text: string): Transcript {
  const position = transcript.sentences.findIndex((sentence) => sentence.id === sentenceId);
  if (position === -1) {
    throw new Error(`Den Satz ${sentenceId} gibt es im Transkript nicht.`);
  }
  const normalized = normalizeSentenceText(text);
  if (normalized === '') {
    throw new Error('Ein Satz darf nicht leer sein. Soll eine Passage wegfallen, gehört sie in den Schnittplan.');
  }
  const sentence = transcript.sentences[position];
  const old = transcript.words.slice(sentence.firstWord, sentence.lastWord + 1);
  const replaced = pieces(old, normalized.split(' ')).flatMap(spread);
  const shift = replaced.length - old.length;

  const words = [...transcript.words.slice(0, sentence.firstWord), ...replaced, ...transcript.words.slice(sentence.lastWord + 1)].map(
    (word, index) => ({...word, index}),
  );
  const sentences = transcript.sentences.map((candidate, candidatePosition) => {
    if (candidatePosition < position) return candidate;
    if (candidatePosition === position) return {...candidate, text: normalized, lastWord: candidate.lastWord + shift};
    return {...candidate, firstWord: candidate.firstWord + shift, lastWord: candidate.lastWord + shift};
  });
  return {...transcript, words, sentences};
}

const basisOf = (raw: Transcript): TranscriptCorrections['basis'] => ({createdAt: raw.createdAt, wordCount: raw.words.length});

function assertSameBasis(raw: Transcript, corrections: TranscriptCorrections): void {
  const basis = basisOf(raw);
  if (corrections.basis.createdAt !== basis.createdAt || corrections.basis.wordCount !== basis.wordCount) {
    throw new Error('Die Textkorrekturen gehören zu einem anderen Transkript und lassen sich nicht anwenden.');
  }
}

/** Das wirksame Transkript: das Rohtranskript mit allen Korrekturen. */
export function applyCorrections(raw: Transcript, corrections: TranscriptCorrections | null): Transcript {
  if (corrections === null) return raw;
  assertSameBasis(raw, corrections);
  return corrections.sentences.reduce((transcript, correction) => correctSentence(transcript, correction.sentenceId, correction.text), raw);
}

/**
 * Trägt den neuen Wortlaut eines Satzes ein oder nimmt mit `null` dessen Korrektur zurück.
 * Entspricht der Wortlaut wieder dem Erkannten, entfällt die Korrektur. Bleibt keine übrig, ist das Ergebnis null.
 */
export function withCorrection(
  raw: Transcript,
  corrections: TranscriptCorrections | null,
  sentenceId: number,
  text: string | null,
  now: string,
): TranscriptCorrections | null {
  if (corrections !== null) assertSameBasis(raw, corrections);
  const sentence = raw.sentences.find((candidate) => candidate.id === sentenceId);
  if (!sentence) {
    throw new Error(`Den Satz ${sentenceId} gibt es im Transkript nicht.`);
  }
  const others = (corrections?.sentences ?? []).filter((correction) => correction.sentenceId !== sentenceId);
  let sentences = others;
  if (text !== null) {
    // Prüft, ob sich der Wortlaut anwenden lässt, und liefert ihn bereinigt.
    const normalized = correctSentence(raw, sentenceId, text).sentences.find((candidate) => candidate.id === sentenceId)!.text;
    if (normalized !== normalizeSentenceText(sentence.text)) {
      sentences = [...others, {sentenceId, text: normalized, correctedAt: now}].sort((a, b) => a.sentenceId - b.sentenceId);
    }
  }
  return sentences.length === 0 ? null : {version: 1, basis: basisOf(raw), sentences};
}
