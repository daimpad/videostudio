import {describe, expect, it} from 'vitest';
import {croppedFraction, focusForCenter, framingAt, videoPlacement, visibleRect, type FramingState, type ZoomSpec} from '../../src/shared/framing';

const output = {width: 1080, height: 1920};
const portrait = {width: 1080, height: 1920};
const landscape = {width: 1920, height: 1080};
const centered: FramingState = {scale: 1, focusX: 0.5, focusY: 0.5};

describe('videoPlacement', () => {
  it('legt ein Hochkantvideo im Zielformat deckungsgleich ins Bild', () => {
    expect(videoPlacement(portrait, output, centered)).toEqual({
      coverWidth: 1080,
      coverHeight: 1920,
      scale: 1,
      left: 0,
      top: 0,
    });
  });

  it('füllt das Bild bei einem Querformatvideo in der Höhe und schneidet die Seiten mittig ab', () => {
    const placement = videoPlacement(landscape, output, centered);
    expect(placement.coverHeight).toBe(1920);
    expect(placement.coverWidth).toBeCloseTo((1920 * 1920) / 1080, 5);
    expect(placement.left).toBeCloseTo((1080 - placement.coverWidth) / 2, 5);
    expect(placement.top).toBe(0);
  });

  it('rückt beim Zoom den gewählten Punkt in die Bildmitte', () => {
    const placement = videoPlacement(portrait, output, {scale: 2, focusX: 0.5, focusY: 0.25});
    // Der Punkt liegt im vergrößerten Bild bei x = 1080, y = 960 und soll auf (540, 960) landen.
    expect(placement.left).toBeCloseTo(540 - 0.5 * 1080 * 2, 5);
    expect(placement.top).toBeCloseTo(960 - 0.25 * 1920 * 2, 5);
  });

  it('lässt nie einen schwarzen Rand entstehen, auch wenn der Punkt am Bildrand liegt', () => {
    for (const state of [
      {scale: 1.5, focusX: 0, focusY: 0},
      {scale: 1.5, focusX: 1, focusY: 1},
      {scale: 1, focusX: 0, focusY: 1},
      {scale: 3, focusX: 0.9, focusY: 0.05},
    ]) {
      for (const source of [portrait, landscape]) {
        const placement = videoPlacement(source, output, state);
        const width = placement.coverWidth * placement.scale;
        const height = placement.coverHeight * placement.scale;
        expect(placement.left).toBeLessThanOrEqual(0);
        expect(placement.top).toBeLessThanOrEqual(0);
        expect(placement.left + width).toBeGreaterThanOrEqual(output.width - 1e-6);
        expect(placement.top + height).toBeGreaterThanOrEqual(output.height - 1e-6);
      }
    }
  });
});

describe('croppedFraction', () => {
  it('ist 0, wenn das ganze Quellbild zu sehen ist', () => {
    expect(croppedFraction(portrait, output, 1)).toBe(0);
  });

  it('weist bei doppeltem Zoom drei Viertel als abgeschnitten aus', () => {
    expect(croppedFraction(portrait, output, 2)).toBeCloseTo(0.75, 5);
  });

  it('weist bei einem Querformatvideo den Verlust durch das Hochformat aus', () => {
    // Sichtbar bleibt ein 9:16-Streifen von 607,5 x 1080 aus 1920 x 1080.
    expect(croppedFraction(landscape, output, 1)).toBeCloseTo(1 - 607.5 / 1920, 5);
  });
});

describe('framingAt', () => {
  const zoom: ZoomSpec = {startSec: 10, endSec: 14, scale: 2, focusX: 0.3, focusY: 0.2, easeSec: 1};

  it('zeigt ohne Zoom den Grundausschnitt', () => {
    expect(framingAt(5, centered, [])).toEqual(centered);
  });

  it('zeigt vor und nach einem Zoom den Grundausschnitt', () => {
    expect(framingAt(9.99, centered, [zoom])).toEqual(centered);
    expect(framingAt(14, centered, [zoom])).toEqual(centered);
    expect(framingAt(20, centered, [zoom])).toEqual(centered);
  });

  it('erreicht nach der Übergangszeit den vollen Zoom und hält ihn', () => {
    for (const time of [11, 12, 13]) {
      const state = framingAt(time, centered, [zoom]);
      expect(state.scale).toBeCloseTo(2, 5);
      expect(state.focusX).toBeCloseTo(0.3, 5);
      expect(state.focusY).toBeCloseTo(0.2, 5);
    }
  });

  it('fährt weich hinein: nach halber Übergangszeit ist der halbe Weg geschafft', () => {
    const state = framingAt(10.5, centered, [zoom]);
    // Vergrößerung wird multiplikativ überblendet, damit die Fahrt gleichmäßig wirkt.
    expect(state.scale).toBeCloseTo(Math.SQRT2, 5);
    expect(state.focusX).toBeCloseTo(0.4, 5);
  });

  it('beginnt und endet die Fahrt sanft statt ruckartig', () => {
    const early = framingAt(10.1, centered, [zoom]).focusX;
    // Nach 10 % der Zeit ist bei sanftem Anfahren deutlich weniger als 10 % des Wegs zurückgelegt.
    expect(0.5 - early).toBeLessThan(0.2 * 0.1 * 0.5);
    expect(0.5 - early).toBeGreaterThan(0);
  });

  it('fährt am Ende spiegelbildlich wieder heraus', () => {
    expect(framingAt(13.5, centered, [zoom]).scale).toBeCloseTo(Math.SQRT2, 5);
  });

  it('wechselt bei Übergangszeit 0 hart', () => {
    const hard = {...zoom, easeSec: 0};
    expect(framingAt(9.999, centered, [hard]).scale).toBe(1);
    expect(framingAt(10, centered, [hard]).scale).toBeCloseTo(2, 5);
    expect(framingAt(13.999, centered, [hard]).scale).toBeCloseTo(2, 5);
    expect(framingAt(14, centered, [hard]).scale).toBe(1);
  });

  it('kürzt die Übergangszeit, wenn der Zoom dafür zu kurz ist', () => {
    const short: ZoomSpec = {...zoom, startSec: 10, endSec: 11, easeSec: 5};
    expect(framingAt(10.5, centered, [short]).scale).toBeCloseTo(2, 5);
    expect(framingAt(10.25, centered, [short]).scale).toBeCloseTo(Math.SQRT2, 5);
  });

  it('geht vom Grundausschnitt des Projekts aus, nicht vom vollen Bild', () => {
    const base: FramingState = {scale: 1.2, focusX: 0.6, focusY: 0.4};
    expect(framingAt(5, base, [zoom])).toEqual(base);
    expect(framingAt(10.5, base, [zoom]).scale).toBeCloseTo(Math.sqrt(1.2 * 2), 5);
  });

  it('nimmt bei mehreren Zooms den, der gerade wirkt', () => {
    const second: ZoomSpec = {startSec: 20, endSec: 24, scale: 1.5, focusX: 0.8, focusY: 0.8, easeSec: 0};
    expect(framingAt(12, centered, [zoom, second]).scale).toBeCloseTo(2, 5);
    expect(framingAt(22, centered, [zoom, second]).scale).toBeCloseTo(1.5, 5);
  });
});

describe('visibleRect', () => {
  it('zeigt bei passendem Format und ohne Zoom das ganze Quellbild', () => {
    expect(visibleRect(portrait, output, centered)).toEqual({x: 0, y: 0, width: 1, height: 1});
  });

  it('zeigt bei doppelter Vergrößerung die mittlere Hälfte', () => {
    const rect = visibleRect(portrait, output, {scale: 2, focusX: 0.5, focusY: 0.5});
    expect(rect.x).toBeCloseTo(0.25, 6);
    expect(rect.y).toBeCloseTo(0.25, 6);
    expect(rect.width).toBeCloseTo(0.5, 6);
    expect(rect.height).toBeCloseTo(0.5, 6);
  });

  it('schneidet ein Querformatvideo an den Seiten ab', () => {
    const rect = visibleRect(landscape, output, centered);
    expect(rect.height).toBeCloseTo(1, 6);
    expect(rect.y).toBeCloseTo(0, 6);
    expect(rect.width).toBeCloseTo((1080 * 1080) / (1920 * 1920), 6);
    expect(rect.x).toBeCloseTo((1 - rect.width) / 2, 6);
  });

  it('bleibt am Rand stehen, wenn der Fokuspunkt weiter außen liegt', () => {
    const rect = visibleRect(portrait, output, {scale: 2, focusX: 0, focusY: 1});
    expect(rect.x).toBeCloseTo(0, 6);
    expect(rect.y).toBeCloseTo(0.5, 6);
  });
});

describe('focusForCenter', () => {
  it('übernimmt die gewünschte Mitte, solange der Ausschnitt im Bild bleibt', () => {
    expect(focusForCenter(portrait, output, 2, {x: 0.4, y: 0.6})).toEqual({focusX: 0.4, focusY: 0.6});
  });

  it('hält den Ausschnitt im Bild', () => {
    const focus = focusForCenter(portrait, output, 2, {x: 0.1, y: 0.95});
    expect(focus.focusX).toBeCloseTo(0.25, 6);
    expect(focus.focusY).toBeCloseTo(0.75, 6);
  });

  it('lässt in einer Richtung ohne Spielraum die Mitte stehen', () => {
    const focus = focusForCenter(landscape, output, 1, {x: 0.2, y: 0.9});
    expect(focus.focusX).toBeCloseTo(0.2, 6);
    expect(focus.focusY).toBeCloseTo(0.5, 6);
  });

  it('passt zu visibleRect: Der Ausschnitt liegt um die gewählte Mitte', () => {
    const focus = focusForCenter(landscape, output, 1.5, {x: 0.3, y: 0.4});
    const rect = visibleRect(landscape, output, {scale: 1.5, ...focus});
    expect(rect.x + rect.width / 2).toBeCloseTo(0.3, 6);
    expect(rect.y + rect.height / 2).toBeCloseTo(0.4, 6);
  });
});
