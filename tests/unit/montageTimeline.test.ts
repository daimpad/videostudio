import {describe, expect, it} from 'vitest';
import {
  buildMontageTimeline,
  clipStartSec,
  clipTimeline,
  montageCutPoints,
  montageTranscript,
  sourceFrameAt,
  type MontageSpokenSource,
} from '../../src/shared/montageTimeline';
import {mapTime, mapTimeClamped} from '../../src/shared/timeline';
import {sampleTranscript} from '../sampleTranscript';

// Zeitleiste über mehrere Clips: welcher Ausschnitt wo im fertigen Video liegt, und wo dort gesprochen wird.

const FPS = 30;
const frames = new Map([
  ['a', 300],
  ['b', 180],
]);

const clips = [
  {id: 'c01', project: 'a', startSec: 2, endSec: 4},
  {id: 'c02', project: 'b', startSec: 0.5, endSec: 1.5},
  {id: 'c03', project: 'a', startSec: 0, endSec: 1},
];

describe('buildMontageTimeline', () => {
  it('setzt die Ausschnitte in ihrer Reihenfolge lückenlos hintereinander', () => {
    const timeline = buildMontageTimeline(clips, FPS, frames);
    expect(timeline.durationInFrames).toBe(120);
    expect(timeline.segments).toEqual([
      {clipId: 'c01', project: 'a', fromFrame: 0, sourceFromFrame: 60, durationInFrames: 60},
      {clipId: 'c02', project: 'b', fromFrame: 60, sourceFromFrame: 15, durationInFrames: 30},
      {clipId: 'c03', project: 'a', fromFrame: 90, sourceFromFrame: 0, durationInFrames: 30},
    ]);
  });

  it('rundet Grenzen auf das nächste ganze Bild', () => {
    const timeline = buildMontageTimeline([{id: 'c01', project: 'a', startSec: 4.15, endSec: 8.11}], FPS, frames);
    // 4,15 s liegt genau zwischen zwei Bildern und geht auf das spätere, 8,11 s liegt näher an Bild 243 als an 244.
    expect(timeline.segments[0]).toMatchObject({sourceFromFrame: 125, durationInFrames: 243 - 125});
  });

  it('lässt einen Ausschnitt am letzten Bild der Arbeitskopie enden, wenn er etwas darüber hinausreicht', () => {
    const timeline = buildMontageTimeline([{id: 'c01', project: 'b', startSec: 5, endSec: 6.02}], FPS, frames);
    expect(timeline.segments[0]).toMatchObject({sourceFromFrame: 150, durationInFrames: 30});
  });

  it('nennt die Schnittstellen zwischen den Ausschnitten in Sekunden', () => {
    const timeline = buildMontageTimeline(clips, FPS, frames);
    expect(montageCutPoints(timeline)).toEqual([2, 3]);
    expect(clipStartSec(timeline, 'c02')).toBe(2);
    expect(clipStartSec(timeline, 'c09')).toBeNull();
  });

  it('scheitert verständlich, wenn nichts zu zeigen ist', () => {
    expect(() => buildMontageTimeline([], FPS, frames)).toThrow(/keinen Ausschnitt/);
    expect(() => buildMontageTimeline([{id: 'c01', project: 'x', startSec: 0, endSec: 1}], FPS, frames)).toThrow(/c01.*"x"/s);
    expect(() => buildMontageTimeline([{id: 'c01', project: 'b', startSec: 6, endSec: 7}], FPS, frames)).toThrow(/c01.*kein einziges Bild/s);
  });
});

describe('Zeitlupe und Standbild in der Zeitleiste', () => {
  it('streckt einen Ausschnitt in Zeitlupe: halbes Tempo, doppelte Länge', () => {
    const timeline = buildMontageTimeline(
      [
        {id: 'c01', project: 'a', startSec: 2, endSec: 3, speed: 0.5},
        {id: 'c02', project: 'b', startSec: 0, endSec: 1},
      ],
      FPS,
      frames,
    );
    expect(timeline.segments).toEqual([
      {clipId: 'c01', project: 'a', fromFrame: 0, sourceFromFrame: 60, durationInFrames: 60, speed: 0.5, sourceDurationInFrames: 30},
      {clipId: 'c02', project: 'b', fromFrame: 60, sourceFromFrame: 0, durationInFrames: 30},
    ]);
    expect(timeline.durationInFrames).toBe(90);
    expect(montageCutPoints(timeline)).toEqual([2]);
  });

  it('behandelt Tempo 1 wie einen gewöhnlichen Ausschnitt', () => {
    const timeline = buildMontageTimeline([{id: 'c01', project: 'a', startSec: 2, endSec: 3, speed: 1}], FPS, frames);
    expect(timeline.segments).toEqual([{clipId: 'c01', project: 'a', fromFrame: 0, sourceFromFrame: 60, durationInFrames: 30}]);
  });

  it('rundet die Länge der Zeitlupe auf ganze Bilder und bleibt dabei im Ausschnitt', () => {
    // 39 Bilder bei zwei Dritteln des Tempos sind 58,5 Bilder: aufgerundet 59.
    const timeline = buildMontageTimeline([{id: 'c01', project: 'a', startSec: 4.8, endSec: 6.1, speed: 2 / 3}], FPS, frames);
    const [segment] = timeline.segments;
    expect(segment).toMatchObject({sourceFromFrame: 144, durationInFrames: 59, sourceDurationInFrames: 39});
    expect(sourceFrameAt(segment, 58)).toBe(144 + 38);
  });

  it('nennt zu jedem Bild des fertigen Videos das Bild der Arbeitskopie', () => {
    const timeline = buildMontageTimeline(
      [
        {id: 'c01', project: 'b', startSec: 0, endSec: 1},
        {id: 'c02', project: 'a', startSec: 2, endSec: 4, speed: 2 / 3},
        {id: 's1', project: 'a', freezeAtSec: 6.2, durationSec: 4},
      ],
      FPS,
      frames,
    );
    const [normal, slow, still] = timeline.segments;
    expect([0, 1, 29].map((frame) => sourceFrameAt(normal, frame))).toEqual([0, 1, 29]);
    // Gemessen am 8. Dezember 2026 mit @remotion/media: Bei zwei Dritteln des Tempos zeigt das Video die Bilder 0, 0, 1, 2, 2, 3, 4, 4.
    expect([30, 31, 32, 33, 34, 35, 36, 37].map((frame) => sourceFrameAt(slow, frame))).toEqual([60, 60, 61, 62, 62, 63, 64, 64]);
    expect([120, 150, 239].map((frame) => sourceFrameAt(still, frame))).toEqual([186, 186, 186]);
  });

  it('zeigt bei einem Standbild ein einziges Bild für die ganze Länge', () => {
    const timeline = buildMontageTimeline([{id: 's1', project: 'a', freezeAtSec: 6.2, durationSec: 4}], FPS, frames);
    expect(timeline.segments).toEqual([{clipId: 's1', project: 'a', fromFrame: 0, sourceFromFrame: 186, durationInFrames: 120, still: true}]);
  });

  it('nimmt für ein Standbild am Ende der Arbeitskopie deren letztes Bild', () => {
    const timeline = buildMontageTimeline([{id: 's1', project: 'b', freezeAtSec: 6, durationSec: 0.5}], FPS, frames);
    expect(timeline.segments[0]).toMatchObject({sourceFromFrame: 179, durationInFrames: 15, still: true});
  });
});

describe('clipTimeline', () => {
  const [first, second] = buildMontageTimeline(clips, FPS, frames).segments;

  it('rechnet Zeiten der Arbeitskopie in die Zeit des fertigen Videos um', () => {
    const timeline = clipTimeline(second, 180, FPS);
    expect(mapTime(timeline, 0.5)).toBeCloseTo(2, 9);
    expect(mapTime(timeline, 1.2)).toBeCloseTo(2.7, 9);
    expect(mapTime(timeline, 0.2)).toBeNull();
    expect(mapTime(timeline, 1.5)).toBeNull();
  });

  it('legt Zeiten außerhalb des Ausschnitts an dessen Rand', () => {
    const timeline = clipTimeline(second, 180, FPS);
    expect(mapTimeClamped(timeline, 0.2)).toBe(2);
    expect(mapTimeClamped(timeline, 1.9)).toBe(3);
    expect(mapTimeClamped(timeline, 99)).toBe(3);
    expect(mapTimeClamped(clipTimeline(first, 300, FPS), 1)).toBe(0);
  });
});

describe('montageTranscript', () => {
  // Projekt a: "Lächerlich." 0–0,4 | "Wie macht ihr das den?" 1,4–3,4 | "Du musst runter zählen." 4,4–6,0
  const a = sampleTranscript();
  // Projekt b: "Hallo zusammen." 0–0,8 | "Das war's." 1,8–2,6
  const b = sampleTranscript({sentences: [['Hallo', 'zusammen.'], ['Das', "war's."]]});
  const sources = new Map<string, MontageSpokenSource>([
    ['a', {sourceFrames: 300, transcript: {words: a.words, sentences: a.sentences}}],
    ['b', {sourceFrames: 180, transcript: {words: b.words, sentences: b.sentences}}],
  ]);

  it('reiht die gesprochenen Wörter in der Reihenfolge der Ausschnitte auf, mit den Zeiten des fertigen Videos', () => {
    const timeline = buildMontageTimeline(
      [
        {id: 'c01', project: 'a', startSec: 4.2, endSec: 6.2},
        {id: 'c02', project: 'b', startSec: 0, endSec: 1},
      ],
      FPS,
      frames,
    );
    const spoken = montageTranscript(timeline, sources)!;
    expect(spoken.words.map((word) => word.text)).toEqual(['Du', 'musst', 'runter', 'zählen.', 'Hallo', 'zusammen.']);
    expect(spoken.words.map((word) => word.index)).toEqual([0, 1, 2, 3, 4, 5]);
    // "Du" beginnt in der Arbeitskopie bei 4,4 s, der Ausschnitt bei 4,2 s.
    expect(spoken.words[0].start).toBeCloseTo(0.2, 9);
    // "Hallo" beginnt bei 0 s im zweiten Ausschnitt, der im fertigen Video bei 2 s anfängt.
    expect(spoken.words[4].start).toBeCloseTo(2, 9);
    expect(spoken.sentences).toMatchObject([
      {id: 1, text: 'Du musst runter zählen.', firstWord: 0, lastWord: 3},
      {id: 2, text: 'Hallo zusammen.', firstWord: 4, lastWord: 5},
    ]);
    expect(spoken.sentences[1].start).toBeCloseTo(2, 9);
  });

  it('zeigt denselben Clip zweimal, wenn er zweimal vorkommt', () => {
    const timeline = buildMontageTimeline(
      [
        {id: 'c01', project: 'b', startSec: 1.7, endSec: 2.7},
        {id: 'c02', project: 'b', startSec: 0, endSec: 0.9},
        {id: 'c03', project: 'b', startSec: 1.7, endSec: 2.7},
      ],
      FPS,
      frames,
    );
    const spoken = montageTranscript(timeline, sources)!;
    expect(spoken.sentences.map((sentence) => sentence.text)).toEqual(["Das war's.", 'Hallo zusammen.', "Das war's."]);
    expect(spoken.sentences.map((sentence) => sentence.id)).toEqual([1, 2, 3]);
  });

  it('nimmt von einem angeschnittenen Satz nur die Wörter im Ausschnitt und hält sie im Ausschnitt', () => {
    // "Wie macht ihr das den?" 1,4–3,4: Der Ausschnitt 2,0–3,0 enthält die Mitte von "macht" (1,8–2,2), "ihr" und "das" (2,6–3,0).
    const timeline = buildMontageTimeline(
      [
        {id: 'c01', project: 'b', startSec: 0, endSec: 1},
        {id: 'c02', project: 'a', startSec: 2, endSec: 3},
      ],
      FPS,
      frames,
    );
    const spoken = montageTranscript(timeline, sources)!;
    const partial = spoken.sentences[1];
    expect(partial.text).toBe('macht ihr das');
    // "macht" beginnt vor dem Ausschnitt. Im fertigen Video beginnt es deshalb mit dem Ausschnitt, nicht im vorigen.
    expect(spoken.words[partial.firstWord].start).toBe(1);
    expect(spoken.words[partial.lastWord].end).toBeCloseTo(2, 9);
  });

  it('streckt die Zeiten der Wörter in einer Zeitlupe', () => {
    // "Du musst runter zählen." 4,4–6,0. Der Ausschnitt 4,2–6,2 dauert bei halbem Tempo 4 s und beginnt im fertigen Video bei 1 s.
    const timeline = buildMontageTimeline(
      [
        {id: 'c01', project: 'b', startSec: 0, endSec: 1},
        {id: 'c02', project: 'a', startSec: 4.2, endSec: 6.2, speed: 0.5},
      ],
      FPS,
      frames,
    );
    const spoken = montageTranscript(timeline, sources)!;
    const slow = spoken.sentences[1];
    expect(slow.text).toBe('Du musst runter zählen.');
    expect(slow.start).toBeCloseTo(1 + 0.2 / 0.5, 9);
    expect(slow.end).toBeCloseTo(1 + 1.8 / 0.5, 9);
    const du = spoken.words[slow.firstWord];
    expect(du.start).toBeCloseTo(1.4, 9);
    expect(du.end).toBeCloseTo(2.2, 9);
    expect(spoken.words[slow.lastWord].end).toBeCloseTo(4.6, 9);
  });

  it('hat in einem Standbild keine Wörter', () => {
    const timeline = buildMontageTimeline(
      [
        {id: 's1', project: 'a', freezeAtSec: 5, durationSec: 2},
        {id: 'c02', project: 'b', startSec: 0, endSec: 1},
      ],
      FPS,
      frames,
    );
    const spoken = montageTranscript(timeline, sources)!;
    expect(spoken.words.map((word) => word.text)).toEqual(['Hallo', 'zusammen.']);
    expect(spoken.words[0].start).toBeCloseTo(2, 9);
  });

  it('überspringt Clips ohne Transkript und meldet null, wenn keiner eins hat', () => {
    const mixed = new Map<string, MontageSpokenSource>([
      ['a', {sourceFrames: 300, transcript: null}],
      ['b', sources.get('b')!],
    ]);
    const timeline = buildMontageTimeline(clips, FPS, frames);
    // Der Ausschnitt aus b reicht von 0,5 bis 1,5 s: Die Mitte von "Hallo" (0–0,4) liegt davor, die von "zusammen." (0,4–0,8) darin.
    expect(montageTranscript(timeline, mixed)!.words.map((word) => word.text)).toEqual(['zusammen.']);
    const none = new Map<string, MontageSpokenSource>([
      ['a', {sourceFrames: 300, transcript: null}],
      ['b', {sourceFrames: 180, transcript: null}],
    ]);
    expect(montageTranscript(timeline, none)).toBeNull();
  });
});
