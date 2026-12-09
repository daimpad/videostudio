import type {Sentence, Word} from './transcript';

/**
 * Rechnet Schnitte in eine Zeitleiste um: welche Abschnitte der Arbeitskopie stehen bleiben
 * und wo sie im fertigen Video liegen. Alles, was nach einem Schnitt kommt (Untertitel, Bauchbinden, Zooms),
 * wird über diese eine Rechnung verschoben, damit Bild, Ton und Einblendungen zusammenbleiben.
 * Die Arbeitskopie selbst wird nicht verändert.
 */

export interface TimeRange {
  startSec: number;
  endSec: number;
}

/** Ein Abschnitt, der stehen bleibt. */
export interface TimelineSegment {
  /** Erstes Bild des Abschnitts im fertigen Video. */
  fromFrame: number;
  /** Erstes Bild des Abschnitts in der Arbeitskopie. */
  sourceFromFrame: number;
  durationInFrames: number;
}

/** Ein tatsächlich entfernter Bereich. Überlappende Vorschläge sind hier zu einem Schnitt zusammengefasst. */
export interface TimelineCut {
  /** Bild im fertigen Video, an dem der Schnitt liegt. */
  atFrame: number;
  /** Erstes entferntes Bild in der Arbeitskopie. */
  sourceFromFrame: number;
  durationInFrames: number;
  /** Nummern der Vorschläge, aus denen der Schnitt entstand. */
  ids: string[];
}

export interface Timeline {
  fps: number;
  sourceDurationInFrames: number;
  /** Länge des fertigen Videos. */
  durationInFrames: number;
  segments: TimelineSegment[];
  cuts: TimelineCut[];
}

/** Gleicht Rundungsfehler aus, wenn eine Zeit genau auf einer Bildgrenze liegt. */
const EPSILON = 1e-6;

/**
 * Baut die Zeitleiste. Schnittgrenzen werden auf ganze Bilder nach innen gerundet:
 * Es fällt nie mehr weg, als der Vorschlag nennt.
 */
export function buildTimeline(sourceDurationInFrames: number, fps: number, cuts: (TimeRange & {id: string})[]): Timeline {
  const ranges = cuts
    .map((cut) => ({
      from: Math.max(0, Math.ceil(cut.startSec * fps - EPSILON)),
      to: Math.min(sourceDurationInFrames, Math.floor(cut.endSec * fps + EPSILON)),
      ids: [cut.id],
    }))
    .filter((range) => range.to > range.from)
    .sort((a, b) => a.from - b.from || a.to - b.to);

  const merged: typeof ranges = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.from <= last.to) {
      last.to = Math.max(last.to, range.to);
      last.ids.push(...range.ids);
    } else {
      merged.push({...range, ids: [...range.ids]});
    }
  }

  const segments: TimelineSegment[] = [];
  const timelineCuts: TimelineCut[] = [];
  let sourceFrame = 0;
  let outputFrame = 0;
  for (const range of merged) {
    if (range.from > sourceFrame) {
      segments.push({fromFrame: outputFrame, sourceFromFrame: sourceFrame, durationInFrames: range.from - sourceFrame});
      outputFrame += range.from - sourceFrame;
    }
    timelineCuts.push({atFrame: outputFrame, sourceFromFrame: range.from, durationInFrames: range.to - range.from, ids: [...range.ids].sort()});
    sourceFrame = range.to;
  }
  if (sourceDurationInFrames > sourceFrame) {
    segments.push({fromFrame: outputFrame, sourceFromFrame: sourceFrame, durationInFrames: sourceDurationInFrames - sourceFrame});
    outputFrame += sourceDurationInFrames - sourceFrame;
  }
  if (segments.length === 0) {
    throw new Error('Die Schnitte würden das ganze Video entfernen. Bitte mindestens einen Vorschlag behalten.');
  }
  return {fps, sourceDurationInFrames, durationInFrames: outputFrame, segments, cuts: timelineCuts};
}

function segmentAt(timeline: Timeline, sourceSec: number): TimelineSegment | null {
  const frame = sourceSec * timeline.fps;
  for (const segment of timeline.segments) {
    if (frame >= segment.sourceFromFrame - EPSILON && frame < segment.sourceFromFrame + segment.durationInFrames - EPSILON) {
      return segment;
    }
  }
  return null;
}

/** Die Stelle im fertigen Video, an der eine Zeit der Arbeitskopie landet. null, wenn sie entfernt wurde. */
export function mapTime(timeline: Timeline, sourceSec: number): number | null {
  const segment = segmentAt(timeline, sourceSec);
  if (segment === null) return null;
  // Als Verschiebung in Sekunden gerechnet, damit Zeiten ohne Schnitt exakt gleich bleiben.
  return sourceSec - (segment.sourceFromFrame - segment.fromFrame) / timeline.fps;
}

/** Wie mapTime, aber entfernte Zeiten landen an ihrer Schnittstelle und Zeiten hinter dem Ende am Ende. */
export function mapTimeClamped(timeline: Timeline, sourceSec: number): number {
  const mapped = mapTime(timeline, sourceSec);
  if (mapped !== null) return mapped;
  const frame = sourceSec * timeline.fps;
  for (const cut of timeline.cuts) {
    if (frame >= cut.sourceFromFrame - EPSILON && frame < cut.sourceFromFrame + cut.durationInFrames - EPSILON) {
      return cut.atFrame / timeline.fps;
    }
  }
  return frame < 0 ? 0 : timeline.durationInFrames / timeline.fps;
}

/**
 * Die Zeit in der Arbeitskopie, die an einem Bild des fertigen Videos zu sehen ist. Umkehrung von mapTime.
 * Die Oberfläche braucht sie, um die Stelle des Abspielkopfs in die Zeiten von Schnittplan und edit.json zu übersetzen.
 */
export function sourceSecAtFrame(timeline: Timeline, frame: number): number {
  const clamped = Math.min(Math.max(0, frame), timeline.durationInFrames - 1);
  let segment = timeline.segments[0];
  for (const candidate of timeline.segments) {
    if (candidate.fromFrame <= clamped) segment = candidate;
  }
  return (segment.sourceFromFrame + (clamped - segment.fromFrame)) / timeline.fps;
}

/** Schnittstellen im fertigen Video in Sekunden. Anfang und Ende zählen nicht, dort stößt nichts aneinander. */
export function cutPointsSec(timeline: Timeline): number[] {
  return timeline.segments.slice(1).map((segment) => segment.fromFrame / timeline.fps);
}

/** Tatsächlich entfernte Dauer in Sekunden. */
export function removedSec(timeline: Timeline): number {
  return (timeline.sourceDurationInFrames - timeline.durationInFrames) / timeline.fps;
}

/**
 * Das Transkript, wie es im geschnittenen Video gilt: Entfernte Wörter fehlen, die übrigen sind verschoben.
 * Ein Wort gilt als entfernt, wenn seine Mitte in einem Schnitt liegt.
 * Satznummern bleiben erhalten, damit sie zum Schnittplan passen.
 */
export function remapTranscript(words: Word[], sentences: Sentence[], timeline: Timeline): {words: Word[]; sentences: Sentence[]} {
  const newIndex = new Map<number, number>();
  const mappedWords: Word[] = [];
  words.forEach((word, position) => {
    if (mapTime(timeline, (word.start + word.end) / 2) === null) return;
    newIndex.set(position, mappedWords.length);
    const start = mapTimeClamped(timeline, word.start);
    mappedWords.push({...word, index: mappedWords.length, start, end: Math.max(start, mapTimeClamped(timeline, word.end))});
  });

  const mappedSentences: Sentence[] = [];
  for (const sentence of sentences) {
    const kept: number[] = [];
    for (let position = sentence.firstWord; position <= sentence.lastWord; position++) {
      const index = newIndex.get(position);
      if (index !== undefined) kept.push(index);
    }
    if (kept.length === 0) continue;
    const complete = kept.length === sentence.lastWord - sentence.firstWord + 1;
    const first = mappedWords[kept[0]];
    const last = mappedWords[kept[kept.length - 1]];
    mappedSentences.push({
      id: sentence.id,
      start: first.start,
      end: last.end,
      text: complete ? sentence.text : kept.map((index) => mappedWords[index].text).join(' '),
      firstWord: kept[0],
      lastWord: kept[kept.length - 1],
    });
  }
  return {words: mappedWords, sentences: mappedSentences};
}
