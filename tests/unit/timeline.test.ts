import {describe, expect, it} from 'vitest';
import {buildTimeline, cutPointsSec, mapTime, mapTimeClamped, remapTranscript, sourceSecAtFrame} from '../../src/shared/timeline';
import type {Sentence, Word} from '../../src/shared/transcript';

const FPS = 30;
/** Zehn Sekunden Arbeitskopie. */
const SOURCE_FRAMES = 300;

describe('buildTimeline', () => {
  it('lässt ohne Schnitte alles in einem Abschnitt stehen', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, []);
    expect(timeline.segments).toEqual([{fromFrame: 0, sourceFromFrame: 0, durationInFrames: 300}]);
    expect(timeline.durationInFrames).toBe(300);
    expect(timeline.cuts).toEqual([]);
  });

  it('entfernt einen Bereich in der Mitte und schließt die Lücke', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 2, endSec: 4}]);
    expect(timeline.segments).toEqual([
      {fromFrame: 0, sourceFromFrame: 0, durationInFrames: 60},
      {fromFrame: 60, sourceFromFrame: 120, durationInFrames: 180},
    ]);
    expect(timeline.durationInFrames).toBe(240);
    expect(timeline.cuts).toEqual([{atFrame: 60, sourceFromFrame: 60, durationInFrames: 60, ids: ['s01']}]);
  });

  it('rundet Schnittgrenzen auf ganze Bilder nach innen, damit nie mehr wegfällt als freigegeben', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 2.01, endSec: 3.99}]);
    expect(timeline.cuts).toEqual([{atFrame: 61, sourceFromFrame: 61, durationInFrames: 58, ids: ['s01']}]);
    expect(timeline.durationInFrames).toBe(242);
  });

  it('fasst überlappende und ungeordnete Schnitte zusammen', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [
      {id: 's02', startSec: 3, endSec: 5},
      {id: 's01', startSec: 2, endSec: 4},
    ]);
    expect(timeline.cuts).toEqual([{atFrame: 60, sourceFromFrame: 60, durationInFrames: 90, ids: ['s01', 's02']}]);
    expect(timeline.segments).toHaveLength(2);
    expect(timeline.durationInFrames).toBe(210);
  });

  it('fasst Schnitte zusammen, die sich berühren', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [
      {id: 's01', startSec: 2, endSec: 3},
      {id: 's02', startSec: 3, endSec: 4},
    ]);
    expect(timeline.cuts).toHaveLength(1);
    expect(timeline.segments).toHaveLength(2);
  });

  it('schneidet am Anfang und am Ende', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [
      {id: 's01', startSec: 0, endSec: 1},
      {id: 's02', startSec: 9, endSec: 12},
    ]);
    expect(timeline.segments).toEqual([{fromFrame: 0, sourceFromFrame: 30, durationInFrames: 240}]);
    expect(timeline.cuts.map((cut) => cut.atFrame)).toEqual([0, 240]);
    expect(timeline.cuts[1].durationInFrames).toBe(30);
  });

  it('übergeht einen Schnitt, der kürzer als ein Bild ist', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 2.001, endSec: 2.03}]);
    expect(timeline.segments).toHaveLength(1);
    expect(timeline.cuts).toEqual([]);
  });

  it('weigert sich, das ganze Video zu entfernen', () => {
    expect(() => buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 0, endSec: 10}])).toThrow(/ganze Video/);
  });
});

describe('mapTime', () => {
  const timeline = buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 2, endSec: 4}]);

  it('lässt Zeiten vor dem Schnitt unverändert', () => {
    expect(mapTime(timeline, 1.5)).toBeCloseTo(1.5, 6);
  });

  it('zieht Zeiten nach dem Schnitt um die entfernte Dauer vor', () => {
    expect(mapTime(timeline, 4)).toBeCloseTo(2, 6);
    expect(mapTime(timeline, 7.25)).toBeCloseTo(5.25, 6);
  });

  it('kennt für entfernte Zeiten keine Stelle im fertigen Video', () => {
    expect(mapTime(timeline, 3)).toBeNull();
    expect(mapTime(timeline, 2)).toBeNull();
  });

  it('legt entfernte Zeiten auf Wunsch an die Schnittstelle', () => {
    expect(mapTimeClamped(timeline, 3)).toBeCloseTo(2, 6);
    expect(mapTimeClamped(timeline, 1)).toBeCloseTo(1, 6);
    expect(mapTimeClamped(timeline, 99)).toBeCloseTo(8, 6);
  });
});

describe('cutPointsSec', () => {
  it('nennt die Schnittstellen im fertigen Video, aber nicht Anfang und Ende', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [
      {id: 's01', startSec: 0, endSec: 1},
      {id: 's02', startSec: 3, endSec: 4},
      {id: 's03', startSec: 6, endSec: 7},
      {id: 's04', startSec: 9, endSec: 10},
    ]);
    expect(cutPointsSec(timeline)).toEqual([2, 4]);
  });
});

describe('remapTranscript', () => {
  const words: Word[] = [
    {index: 0, start: 0.5, end: 1, text: 'Eins.', probability: 1},
    {index: 1, start: 2.2, end: 2.8, text: 'Zwei', probability: 1},
    {index: 2, start: 3, end: 3.6, text: 'weg.', probability: 1},
    {index: 3, start: 5, end: 5.5, text: 'Drei', probability: 1},
    {index: 4, start: 5.5, end: 6, text: 'bleibt.', probability: 1},
  ];
  const sentences: Sentence[] = [
    {id: 1, start: 0.5, end: 1, text: 'Eins.', firstWord: 0, lastWord: 0},
    {id: 2, start: 2.2, end: 3.6, text: 'Zwei weg.', firstWord: 1, lastWord: 2},
    {id: 3, start: 5, end: 6, text: 'Drei bleibt.', firstWord: 3, lastWord: 4},
  ];

  it('lässt ohne Schnitte alles, wie es ist', () => {
    const result = remapTranscript(words, sentences, buildTimeline(SOURCE_FRAMES, FPS, []));
    expect(result).toEqual({words, sentences});
  });

  it('lässt entfernte Sätze weg und verschiebt die folgenden', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 2, endSec: 4}]);
    const result = remapTranscript(words, sentences, timeline);
    expect(result.words.map((word) => [word.index, word.text, word.start, word.end])).toEqual([
      [0, 'Eins.', 0.5, 1],
      [1, 'Drei', 3, 3.5],
      [2, 'bleibt.', 3.5, 4],
    ]);
    expect(result.sentences).toEqual([
      {id: 1, start: 0.5, end: 1, text: 'Eins.', firstWord: 0, lastWord: 0},
      {id: 3, start: 3, end: 4, text: 'Drei bleibt.', firstWord: 1, lastWord: 2},
    ]);
  });

  it('behält von einem teilweise entfernten Satz die übrigen Wörter', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 2.9, endSec: 4}]);
    const result = remapTranscript(words, sentences, timeline);
    expect(result.sentences[1]).toEqual({id: 2, start: 2.2, end: 2.8, text: 'Zwei', firstWord: 1, lastWord: 1});
    expect(result.words).toHaveLength(4);
  });

  it('kürzt ein Wort, in das ein Schnitt hineinragt, statt es über die Schnittstelle hinaus zu zeigen', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 2.7, endSec: 4}]);
    const result = remapTranscript(words, sentences, timeline);
    expect(result.words[1]).toMatchObject({text: 'Zwei', start: 2.2});
    expect(result.words[1].end).toBeCloseTo(2.7, 6);
  });
});

describe('sourceSecAtFrame', () => {
  it('liefert ohne Schnitt die Zeit des Bildes', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, []);
    expect(sourceSecAtFrame(timeline, 0)).toBe(0);
    expect(sourceSecAtFrame(timeline, 45)).toBe(1.5);
  });

  it('überspringt entfernte Abschnitte', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 4.5, endSec: 6.5}]);
    expect(sourceSecAtFrame(timeline, 134)).toBeCloseTo(134 / 30, 9);
    expect(sourceSecAtFrame(timeline, 135)).toBe(6.5);
    expect(sourceSecAtFrame(timeline, 165)).toBe(7.5);
  });

  it('ist die Umkehrung von mapTime', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [
      {id: 's01', startSec: 1, endSec: 2},
      {id: 's02', startSec: 4.5, endSec: 6.5},
    ]);
    for (const frame of [0, 29, 30, 104, 105, 200]) {
      expect(mapTime(timeline, sourceSecAtFrame(timeline, frame))! * FPS).toBeCloseTo(frame, 6);
    }
  });

  it('bleibt vor dem Anfang und hinter dem Ende im Video', () => {
    const timeline = buildTimeline(SOURCE_FRAMES, FPS, [{id: 's01', startSec: 8, endSec: 10}]);
    expect(sourceSecAtFrame(timeline, -5)).toBe(0);
    expect(sourceSecAtFrame(timeline, 999)).toBeCloseTo(239 / 30, 9);
  });
});
