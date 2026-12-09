import {describe, expect, it} from 'vitest';
import {
  compareFrames,
  darkEdges,
  effectAt,
  effectShare,
  frameSourceFor,
  imageAreas,
  overlaps,
  sampleRect,
  sourceCrop,
  sourceFrameFor,
  type FrameSource,
} from '../../src/services/qc/frames';
import type {PlacedEffect, PlacedImage} from '../../src/shared/montageEffects';

const SIZE = {width: 8, height: 6};

/** Ein einfarbiges Bild als RGB-Abtastwerte. */
function solid(value: number, size = SIZE): Buffer {
  return Buffer.alloc(size.width * size.height * 3, value);
}

/** Färbt ein Rechteck eines Bildes um. */
function paint(image: Buffer, rect: {x: number; y: number; width: number; height: number}, value: number, size = SIZE): Buffer {
  const copy = Buffer.from(image);
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) copy.fill(value, (y * size.width + x) * 3, (y * size.width + x) * 3 + 3);
  }
  return copy;
}

const whole = {x: 0, y: 0, ...SIZE};

describe('compareFrames', () => {
  it('findet zwischen gleichen Bildern keinen Unterschied', () => {
    expect(compareFrames(solid(100), solid(100), SIZE, whole)).toEqual({meanDifference: 0, changedShare: 0, pixels: 48});
  });

  it('misst, wie viele Bildpunkte sich deutlich unterscheiden', () => {
    const changed = paint(solid(100), {x: 0, y: 0, width: 4, height: 3}, 250);
    const result = compareFrames(changed, solid(100), SIZE, whole);
    expect(result.changedShare).toBeCloseTo(0.25, 5);
    expect(result.meanDifference).toBeCloseTo(150 / 4, 5);
  });

  it('zählt leichtes Rauschen nicht als Veränderung', () => {
    const result = compareFrames(solid(108), solid(100), SIZE, whole);
    expect(result.changedShare).toBe(0);
    expect(result.meanDifference).toBe(8);
  });

  it('vergleicht nur das gewünschte Feld', () => {
    const changed = paint(solid(100), {x: 0, y: 0, width: 4, height: 3}, 250);
    expect(compareFrames(changed, solid(100), SIZE, {x: 4, y: 3, width: 4, height: 3}).changedShare).toBe(0);
    expect(compareFrames(changed, solid(100), SIZE, {x: 0, y: 0, width: 4, height: 3}).changedShare).toBe(1);
  });

  it('lässt ausgesparte Flächen weg', () => {
    const changed = paint(solid(100), {x: 0, y: 0, width: 4, height: 3}, 250);
    const result = compareFrames(changed, solid(100), SIZE, whole, [{x: 0, y: 0, width: 4, height: 3}]);
    expect(result).toEqual({meanDifference: 0, changedShare: 0, pixels: 36});
  });

  it('liefert für ein leeres Feld keine Messung statt einer Division durch null', () => {
    expect(compareFrames(solid(1), solid(2), SIZE, whole, [whole])).toEqual({meanDifference: 0, changedShare: 0, pixels: 0});
  });
});

describe('darkEdges', () => {
  it('meldet einen schwarzen Rand, den das Quellbild nicht hat', () => {
    const size = {width: 20, height: 20};
    const bordered = paint(solid(120, size), {x: 0, y: 0, width: 2, height: 20}, 0, size);
    expect(darkEdges(bordered, solid(120, size), size)).toEqual(['links']);
  });

  it('lässt einen dunklen Rand gelten, der auch im Quellbild dunkel ist', () => {
    const size = {width: 20, height: 20};
    const bordered = paint(solid(120, size), {x: 0, y: 18, width: 20, height: 2}, 3, size);
    expect(darkEdges(bordered, bordered, size)).toEqual([]);
  });
});

describe('sampleRect', () => {
  it('rechnet eine Fläche des Videos in das verkleinerte Messbild um', () => {
    expect(sampleRect({x: 100, y: 200, width: 400, height: 80}, 0.25, 'inner', {width: 270, height: 480})).toEqual({x: 25, y: 50, width: 100, height: 20});
  });

  it('rundet Messfelder nach innen und Aussparungen nach außen', () => {
    const rect = {x: 101, y: 203, width: 398, height: 75};
    expect(sampleRect(rect, 0.25, 'inner', {width: 270, height: 480})).toEqual({x: 26, y: 51, width: 98, height: 18});
    expect(sampleRect(rect, 0.25, 'outer', {width: 270, height: 480})).toEqual({x: 25, y: 50, width: 100, height: 20});
  });

  it('schneidet am Bildrand ab', () => {
    expect(sampleRect({x: -40, y: 1800, width: 2000, height: 400}, 0.25, 'outer', {width: 270, height: 480})).toEqual({x: 0, y: 450, width: 270, height: 30});
  });
});

describe('sourceFrameFor', () => {
  const segments = [
    {fromFrame: 0, sourceFromFrame: 0, durationInFrames: 60},
    {fromFrame: 60, sourceFromFrame: 150, durationInFrames: 90},
  ];

  it('nennt das Bild der Arbeitskopie, das ein Bild des fertigen Videos zeigt', () => {
    expect(sourceFrameFor(segments, 0)).toBe(0);
    expect(sourceFrameFor(segments, 59)).toBe(59);
    expect(sourceFrameFor(segments, 60)).toBe(150);
    expect(sourceFrameFor(segments, 149)).toBe(239);
  });

  it('kennt kein Bild hinter dem Ende', () => {
    expect(sourceFrameFor(segments, 150)).toBeNull();
  });
});

describe('frameSourceFor', () => {
  const full = {scale: 1, focusX: 0.5, focusY: 0.5};
  const clips: FrameSource[] = [
    {fromFrame: 0, sourceFromFrame: 120, durationInFrames: 60, working: 'a.mp4', source: {width: 1080, height: 1920}, framing: full},
    {fromFrame: 60, sourceFromFrame: 30, durationInFrames: 30, working: 'b.mp4', source: {width: 1920, height: 1080}, framing: {...full, scale: 2}},
  ];

  it('nennt zu einem Bild der Montage die Arbeitskopie seines Clips und das Bild darin', () => {
    expect(frameSourceFor(clips, 0)).toEqual({source: clips[0], sourceFrame: 120});
    expect(frameSourceFor(clips, 59)).toEqual({source: clips[0], sourceFrame: 179});
    expect(frameSourceFor(clips, 60)).toEqual({source: clips[1], sourceFrame: 30});
    expect(frameSourceFor(clips, 89)).toEqual({source: clips[1], sourceFrame: 59});
  });

  it('kennt kein Bild hinter dem Ende', () => {
    expect(frameSourceFor(clips, 90)).toBeNull();
  });

  // Zeitlupe: 1,5 bis 3,0 s der Arbeitskopie in halbem Tempo. Danach ein Standbild ihres Bildes 135.
  const slow: FrameSource = {...clips[0], fromFrame: 0, sourceFromFrame: 45, durationInFrames: 90, speed: 0.5};
  const still: FrameSource = {...clips[0], fromFrame: 90, sourceFromFrame: 135, durationInFrames: 60, still: true};

  it('zählt in der Zeitlupe die Bilder der Arbeitskopie im Tempo des Ausschnitts', () => {
    expect(frameSourceFor([slow, still], 0)?.sourceFrame).toBe(45);
    expect(frameSourceFor([slow, still], 29)?.sourceFrame).toBe(59);
    expect(frameSourceFor([slow, still], 30)?.sourceFrame).toBe(60);
    expect(frameSourceFor([slow, still], 89)?.sourceFrame).toBe(89);
  });

  it('bleibt im Standbild auf dem einen Bild der Arbeitskopie', () => {
    expect(frameSourceFor([slow, still], 90)?.sourceFrame).toBe(135);
    expect(frameSourceFor([slow, still], 149)?.sourceFrame).toBe(135);
  });
});

describe('Effekte und Bilder einer Montage', () => {
  const format = {width: 1080, height: 1920};
  const full = {scale: 1, focusX: 0.5, focusY: 0.5};
  // Ein Ausschnitt von 3 s, der im fertigen Video bei 2 s beginnt.
  const clip = (effects: PlacedEffect[] = [], images: PlacedImage[] = [], fromFrame = 60): FrameSource => ({
    fromFrame,
    sourceFromFrame: 0,
    durationInFrames: 90,
    working: 'a.mp4',
    source: format,
    framing: full,
    effects,
    images,
  });
  const flash: PlacedEffect = {id: 'b', kind: 'blitz', startSec: 1, durationSec: 0.1, opacity: 0.85};

  describe('effectAt', () => {
    it('findet ohne Effekte nichts', () => {
      expect(effectAt(clip(), 75, 30, format)).toBe(false);
      expect(effectAt({fromFrame: 0}, 10, 30, format)).toBe(false);
    });

    it('gilt genau an den Bildern, an denen ein Effekt das Bild verändert', () => {
      const source = clip([flash]);
      expect(effectAt(source, 89, 30, format)).toBe(false);
      expect(effectAt(source, 90, 30, format)).toBe(true);
      expect(effectAt(source, 92, 30, format)).toBe(true);
      expect(effectAt(source, 93, 30, format)).toBe(false);
    });

    it('gilt nach einer Zoomfahrt weiter: Das Bild bleibt vergrößert', () => {
      const source = clip([{id: 'z', kind: 'zoomfahrt', startSec: 0.5, durationSec: 1, fromScale: 1, toScale: 1.2}]);
      expect(effectAt(source, 60, 30, format)).toBe(false);
      expect(effectAt(source, 75, 30, format)).toBe(false);
      expect(effectAt(source, 76, 30, format)).toBe(true);
      expect(effectAt(source, 149, 30, format)).toBe(true);
    });
  });

  describe('imageAreas', () => {
    const image: PlacedImage = {
      id: 'b1', file: 'marke.png', startSec: 1, durationSec: 1, width: 400, height: 200, centerX: 540, centerY: 300,
      motion: 'keine', motionSec: 0, borderPx: 0, withZoom: false,
    };

    it('nennt die Fläche eines Bildes mit etwas Luft, solange es zu sehen ist', () => {
      const source = clip([], [image]);
      expect(imageAreas(source, 89, 30, format)).toEqual([]);
      expect(imageAreas(source, 90, 30, format)).toEqual([{x: 332, y: 192, width: 416, height: 216}]);
      expect(imageAreas(source, 119, 30, format)).toHaveLength(1);
      expect(imageAreas(source, 120, 30, format)).toEqual([]);
    });

    it('folgt der Bewegung und rechnet den Rand mit', () => {
      // Fährt in 0,4 s von links herein. Nach der halben Zeit liegt die Bildmitte bei 210.
      const moving: PlacedImage = {...image, startSec: 1.2, durationSec: 1.8, width: 200, height: 200, centerY: 1500, motion: 'von-links', motionSec: 0.4, borderPx: 20};
      const [area] = imageAreas(clip([], [moving]), 102, 30, format);
      expect(area.x).toBeCloseTo(82, 3);
      expect(area.y).toBeCloseTo(1372, 3);
      expect(area.width).toBeCloseTo(256, 3);
      expect(area.height).toBeCloseTo(256, 3);
    });
  });

  describe('effectShare', () => {
    it('ist ohne Effekte 0', () => {
      expect(effectShare([clip([], [], 0), clip([], [], 90)], 30, format)).toBe(0);
    });

    it('nennt den Anteil der Bilder, an denen ein Effekt das Bild verändert', () => {
      // Im ersten Ausschnitt 3 Bilder Blitz, der zweite ist ganz schwarzweiß: 93 von 180 Bildern.
      const grey: PlacedEffect = {id: 's', kind: 'schwarzweiss', startSec: 0, durationSec: 3};
      expect(effectShare([clip([flash], [], 0), clip([grey], [], 90)], 30, format)).toBeCloseTo(93 / 180, 6);
    });
  });
});

describe('sourceCrop', () => {
  const output = {width: 1080, height: 1920};

  it('nimmt bei gleichem Format das ganze Quellbild', () => {
    expect(sourceCrop({width: 1080, height: 1920}, output, {scale: 1, focusX: 0.5, focusY: 0.5})).toEqual({x: 0, y: 0, width: 1080, height: 1920});
  });

  it('schneidet ein Querformat auf die Mitte zu', () => {
    // 1920 x 1080 füllt die Höhe erst bei 1920/1080-facher Vergrößerung, sichtbar bleiben 607,5 Bildpunkte Breite.
    const crop = sourceCrop({width: 1920, height: 1080}, output, {scale: 1, focusX: 0.5, focusY: 0.5});
    expect(crop).toEqual({x: 656, y: 0, width: 608, height: 1080});
  });

  it('folgt Zoom und Fokuspunkt', () => {
    const crop = sourceCrop({width: 1080, height: 1920}, output, {scale: 2, focusX: 0, focusY: 1});
    expect(crop).toEqual({x: 0, y: 960, width: 540, height: 960});
  });
});

describe('overlaps', () => {
  const area = {x: 100, y: 100, width: 50, height: 50};

  it('erkennt Flächen mit gemeinsamem Teil', () => {
    expect(overlaps(area, {x: 140, y: 140, width: 50, height: 50})).toBe(true);
    expect(overlaps(area, {x: 110, y: 110, width: 10, height: 10})).toBe(true);
  });

  it('lässt Flächen aus, die nebeneinander liegen oder sich nur berühren', () => {
    expect(overlaps(area, {x: 150, y: 100, width: 50, height: 50})).toBe(false);
    expect(overlaps(area, {x: 100, y: 200, width: 50, height: 50})).toBe(false);
  });
});
