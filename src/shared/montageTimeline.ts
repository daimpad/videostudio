import {remapTranscript, type Timeline} from './timeline';
import type {Sentence, Word} from './transcript';

/**
 * Die Zeitleiste einer Montage: welcher Ausschnitt welches Clips wo im fertigen Video liegt.
 * Die Zeitleiste eines einzelnen Videos (timeline.ts) beschreibt, was wegfällt. Diese hier beschreibt, was in welcher
 * Reihenfolge bleibt, und kennt deshalb zu jedem Abschnitt seinen Clip. Für die Umrechnung der Zeiten innerhalb
 * eines Ausschnitts wird die vorhandene Rechnung wiederverwendet (clipTimeline).
 */

export interface MontageSegment {
  /** Kennung des Ausschnitts in der Schnittliste. */
  clipId: string;
  /** Kennung des Clip-Projekts. */
  project: string;
  /** Erstes Bild des Ausschnitts im fertigen Video. */
  fromFrame: number;
  /** Erstes Bild des Ausschnitts in der Arbeitskopie des Clips. Bei einem Standbild das Bild, das stehen bleibt. */
  sourceFromFrame: number;
  durationInFrames: number;
  /** Tempo einer Zeitlupe, kleiner als 1. Fehlt bei normalem Tempo. */
  speed?: number;
  /** So viele Bilder der Arbeitskopie zeigt eine Zeitlupe. Fehlt bei normalem Tempo: Dort sind es `durationInFrames`. */
  sourceDurationInFrames?: number;
  /** Standbild: Das Bild `sourceFromFrame` bleibt stehen, Ton gibt es keinen. */
  still?: true;
}

export interface MontageTimeline {
  fps: number;
  /** Länge des fertigen Videos. */
  durationInFrames: number;
  segments: MontageSegment[];
}

/** Gesprochenes mit Zeiten: aus einem Transkript oder umgerechnet auf das fertige Video. */
export interface SpokenText {
  words: Word[];
  sentences: Sentence[];
}

/** Gleicht Rundungsfehler aus, wenn eine Zeit genau zwischen zwei Bildern liegt. */
const EPSILON = 1e-6;

/** Das Bild, das einer Zeit am nächsten liegt. Genau zwischen zwei Bildern zählt das spätere. */
export function nearestFrame(sec: number, fps: number): number {
  return Math.floor(sec * fps + 0.5 + EPSILON);
}

/** Was die Zeitleiste von einem Eintrag der Schnittliste braucht: ein laufender Ausschnitt oder ein Standbild. */
type ClipRange = {id: string; project: string} & ({startSec: number; endSec: number; speed?: number} | {freezeAtSec: number; durationSec: number});

/**
 * Das Bild der Arbeitskopie, das an einem Bild des fertigen Videos zu sehen ist. In der Zeitlupe bleibt jedes Bild länger stehen:
 * Gemessen mit @remotion/media zeigt das Video bei zwei Dritteln des Tempos die Bilder 0, 0, 1, 2, 2, 3, 4, 4.
 */
export function sourceFrameAt(segment: Pick<MontageSegment, 'fromFrame' | 'sourceFromFrame' | 'speed'> & {still?: boolean}, outputFrame: number): number {
  if (segment.still) return segment.sourceFromFrame;
  const within = outputFrame - segment.fromFrame;
  return segment.sourceFromFrame + (segment.speed === undefined ? within : Math.floor(within * segment.speed + EPSILON));
}

/** So viele Bilder der Arbeitskopie zeigt ein Abschnitt. */
export function sourceSpan(segment: MontageSegment): number {
  return segment.still ? 1 : (segment.sourceDurationInFrames ?? segment.durationInFrames);
}

/**
 * Baut die Zeitleiste. Grenzen werden auf das nächste ganze Bild gerundet, die Abweichung ist höchstens ein halbes Bild.
 * `sourceFrames` nennt je Clip-Projekt die Länge der Arbeitskopie in Bildern.
 * Ob die Grenzen zwischen Wörtern liegen, prüft checkMontage. Hier scheitert nur, was sich gar nicht zeigen lässt.
 */
export function buildMontageTimeline(clips: readonly ClipRange[], fps: number, sourceFrames: ReadonlyMap<string, number>): MontageTimeline {
  if (clips.length === 0) {
    throw new Error('Die Schnittliste enthält noch keinen Ausschnitt.');
  }
  const segments: MontageSegment[] = [];
  let outputFrame = 0;
  for (const clip of clips) {
    const available = sourceFrames.get(clip.project);
    if (available === undefined) {
      throw new Error(`Der Ausschnitt ${clip.id} verweist auf das Projekt "${clip.project}", dessen Arbeitskopie nicht gelesen werden konnte.`);
    }
    if ('freezeAtSec' in clip) {
      // Ein Standbild knapp hinter dem Ende zeigt das letzte Bild. Ob es zu weit dahinter liegt, meldet checkMontage.
      const frame = Math.min(Math.max(0, available - 1), Math.max(0, nearestFrame(clip.freezeAtSec, fps)));
      const duration = Math.max(1, nearestFrame(clip.durationSec, fps));
      segments.push({clipId: clip.id, project: clip.project, fromFrame: outputFrame, sourceFromFrame: frame, durationInFrames: duration, still: true});
      outputFrame += duration;
      continue;
    }
    const from = Math.max(0, nearestFrame(clip.startSec, fps));
    const to = Math.min(available, nearestFrame(clip.endSec, fps));
    if (to <= from) {
      throw new Error(
        `Der Ausschnitt ${clip.id} zeigt kein einziges Bild: Er reicht von ${clip.startSec} s bis ${clip.endSec} s, ` +
          `die Arbeitskopie von "${clip.project}" ist ${(available / fps).toFixed(2)} s lang.`,
      );
    }
    const slow = clip.speed !== undefined && clip.speed < 1;
    // In der Zeitlupe dauert das Stück entsprechend länger. Gerundet wird auf ganze Bilder, das letzte Bild bleibt im Ausschnitt.
    const duration = slow ? Math.max(1, Math.floor((to - from) / clip.speed! + 0.5 + EPSILON)) : to - from;
    segments.push({
      clipId: clip.id,
      project: clip.project,
      fromFrame: outputFrame,
      sourceFromFrame: from,
      durationInFrames: duration,
      ...(slow ? {speed: clip.speed, sourceDurationInFrames: to - from} : {}),
    });
    outputFrame += duration;
  }
  return {fps, durationInFrames: outputFrame, segments};
}

/** Schnittstellen im fertigen Video in Sekunden: überall, wo zwei Ausschnitte aneinanderstoßen. */
export function montageCutPoints(timeline: MontageTimeline): number[] {
  return timeline.segments.slice(1).map((segment) => segment.fromFrame / timeline.fps);
}

/** Wann ein Ausschnitt im fertigen Video beginnt. null, wenn es ihn nicht gibt. */
export function clipStartSec(timeline: MontageTimeline, clipId: string): number | null {
  const segment = timeline.segments.find((candidate) => candidate.clipId === clipId);
  return segment === undefined ? null : segment.fromFrame / timeline.fps;
}

/**
 * Ein einzelner Ausschnitt als Zeitleiste im Sinn von timeline.ts: Alles vor und nach ihm gilt als entfernt.
 * Damit rechnen mapTime, mapTimeClamped und remapTranscript Zeiten der Arbeitskopie in die Zeit des fertigen Videos um.
 */
export function clipTimeline(segment: MontageSegment, sourceDurationInFrames: number, fps: number): Timeline {
  const end = segment.sourceFromFrame + segment.durationInFrames;
  const cuts: Timeline['cuts'] = [];
  if (segment.sourceFromFrame > 0) {
    cuts.push({atFrame: segment.fromFrame, sourceFromFrame: 0, durationInFrames: segment.sourceFromFrame, ids: []});
  }
  if (sourceDurationInFrames > end) {
    cuts.push({atFrame: segment.fromFrame + segment.durationInFrames, sourceFromFrame: end, durationInFrames: sourceDurationInFrames - end, ids: []});
  }
  return {
    fps,
    sourceDurationInFrames: Math.max(sourceDurationInFrames, end),
    // Zeiten hinter dem Ende der Arbeitskopie landen so am Ende des Ausschnitts.
    durationInFrames: segment.fromFrame + segment.durationInFrames,
    segments: [{fromFrame: segment.fromFrame, sourceFromFrame: segment.sourceFromFrame, durationInFrames: segment.durationInFrames}],
    cuts,
  };
}

/**
 * Das Gesprochene eines Ausschnitts in Zeitlupe: zuerst wie bei normalem Tempo auf den Ausschnitt umgerechnet,
 * dann vom Beginn des Ausschnitts aus gestreckt.
 */
function slowTranscript(transcript: SpokenText, segment: MontageSegment, sourceFrames: number, fps: number): SpokenText {
  const speed = segment.speed ?? 1;
  const startSec = segment.fromFrame / fps;
  const endSec = (segment.fromFrame + segment.durationInFrames) / fps;
  const plain = remapTranscript(
    transcript.words,
    transcript.sentences,
    clipTimeline({...segment, fromFrame: 0, durationInFrames: sourceSpan(segment)}, sourceFrames, fps),
  );
  const stretched = (sec: number) => Math.min(endSec, startSec + sec / speed);
  return {
    words: plain.words.map((word) => ({...word, start: stretched(word.start), end: stretched(word.end)})),
    sentences: plain.sentences.map((sentence) => ({...sentence, start: stretched(sentence.start), end: stretched(sentence.end)})),
  };
}

export interface MontageSpokenSource {
  /** Länge der Arbeitskopie in Bildern. */
  sourceFrames: number;
  /** null, wenn der Clip nicht transkribiert ist. */
  transcript: SpokenText | null;
}

/**
 * Das Gesprochene der ganzen Montage mit den Zeiten des fertigen Videos. Ein Wort gehört zu einem Ausschnitt,
 * wenn seine Mitte darin liegt. Sätze werden je Ausschnitt gebildet: Ein Untertitel reicht so nie über einen Schnitt.
 * Satznummern werden neu vergeben, weil dieselbe Nummer in mehreren Clips vorkommt.
 * null, wenn kein einziger Clip transkribiert ist.
 */
export function montageTranscript(timeline: MontageTimeline, sources: ReadonlyMap<string, MontageSpokenSource>): SpokenText | null {
  const words: Word[] = [];
  const sentences: Sentence[] = [];
  let any = false;
  for (const segment of timeline.segments) {
    const source = sources.get(segment.project);
    if (!source || source.transcript === null) continue;
    any = true;
    // In einem Standbild wird nichts gesprochen.
    if (segment.still) continue;
    const spoken =
      segment.speed === undefined
        ? remapTranscript(source.transcript.words, source.transcript.sentences, clipTimeline(segment, source.sourceFrames, timeline.fps))
        : slowTranscript(source.transcript, segment, source.sourceFrames, timeline.fps);
    const offset = words.length;
    for (const word of spoken.words) words.push({...word, index: offset + word.index});
    for (const sentence of spoken.sentences) {
      sentences.push({...sentence, id: sentences.length + 1, firstWord: offset + sentence.firstWord, lastWord: offset + sentence.lastWord});
    }
  }
  return any ? {words, sentences} : null;
}
