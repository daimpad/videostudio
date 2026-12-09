import {describe, expect, it} from 'vitest';
import {buildTimeline} from '../../src/shared/timeline';
import {createPlayhead, frameOfSourceSec} from '../../src/ui/playhead';

describe('createPlayhead', () => {
  it('steht am Anfang auf dem ersten Bild', () => {
    expect(createPlayhead().frame()).toBe(0);
  });

  it('meldet eine neue Position an alle, die zuhören', () => {
    const playhead = createPlayhead();
    const seen: number[] = [];
    playhead.subscribe(() => seen.push(playhead.frame()));
    playhead.set(5);
    playhead.set(9);
    expect(seen).toEqual([5, 9]);
  });

  it('meldet nichts, wenn sich die Position nicht ändert', () => {
    const playhead = createPlayhead();
    let calls = 0;
    playhead.subscribe(() => calls++);
    playhead.set(5);
    playhead.set(5);
    expect(calls).toBe(1);
  });

  it('meldet nach dem Abmelden nichts mehr', () => {
    const playhead = createPlayhead();
    let calls = 0;
    const unsubscribe = playhead.subscribe(() => calls++);
    unsubscribe();
    playhead.set(5);
    expect(calls).toBe(0);
  });
});

describe('frameOfSourceSec', () => {
  // 10 Sekunden, die Sekunden 2 bis 4 sind entfernt: Das fertige Video hat 240 Bilder.
  const timeline = buildTimeline(300, 30, [{id: 's01', startSec: 2, endSec: 4}]);

  it('findet das Bild zu einer Zeit vor dem Schnitt', () => {
    expect(frameOfSourceSec(timeline, 1)).toBe(30);
  });

  it('verschiebt Zeiten hinter dem Schnitt', () => {
    expect(frameOfSourceSec(timeline, 5)).toBe(90);
  });

  it('landet bei einer entfernten Zeit an der Schnittstelle', () => {
    expect(frameOfSourceSec(timeline, 3)).toBe(60);
  });

  it('bleibt innerhalb des Videos', () => {
    expect(frameOfSourceSec(timeline, 100)).toBe(239);
    expect(frameOfSourceSec(timeline, -5)).toBe(0);
  });
});
