import {describe, expect, it} from 'vitest';
import {montageSchema, createMontage, type MontageEffect, type MontageImage} from '../../src/shared/montage';
import {
  clipLook,
  cssFilter,
  imageBox,
  imageState,
  isPlainLook,
  NEUTRAL_LOOK,
  placeEffect,
  placeImage,
  vignetteBackground,
  type PlacedEffect,
} from '../../src/shared/montageEffects';

// Effekte und Bilder einer Montage: wann sie gelten und wie das Bild an einem Zeitpunkt aussieht.

const FRAME = {width: 1080, height: 1920};
const FPS = 30;

const parsed = (rest: Record<string, unknown>) =>
  montageSchema.parse({
    ...createMontage({id: 'probe', name: 'Probe', now: '2026-12-08T12:00:00.000Z'}),
    clips: [{id: 'c01', project: 'a', startSec: 0, endSec: 4}],
    ...rest,
  });
const effect = (fields: Record<string, unknown>): MontageEffect => parsed({effects: [{id: 'e1', clip: 'c01', ...fields}]}).effects[0];
const image = (fields: Record<string, unknown> = {}): MontageImage => parsed({images: [{id: 'b1', clip: 'c01', file: 'bild.png', width: 400, ...fields}]}).images[0];
const placed = (fields: Record<string, unknown>, clipSec = 4): PlacedEffect => placeEffect(effect(fields), clipSec, FPS)!;
const look = (effects: PlacedEffect[], tSec: number) => clipLook(effects, tSec, FRAME);

describe('placeEffect', () => {
  it('lässt einen Effekt ohne Dauer bis zum Ende seines Ausschnitts gelten', () => {
    expect(placed({kind: 'schwarzweiss', offsetSec: 1})).toMatchObject({kind: 'schwarzweiss', startSec: 1, durationSec: 3});
    expect(placed({kind: 'zoomfahrt', toScale: 1.2})).toMatchObject({startSec: 0, durationSec: 4, fromScale: 1, toScale: 1.2, ease: 'linear'});
  });

  it('kürzt einen Effekt, der über das Ende seines Ausschnitts hinausreicht', () => {
    expect(placed({kind: 'farbversatz', offsetSec: 3.9, durationSec: 0.5})).toMatchObject({shiftPx: 12});
    expect(placed({kind: 'farbversatz', offsetSec: 3.9, durationSec: 0.5}).startSec).toBeCloseTo(3.9, 9);
    expect(placed({kind: 'farbversatz', offsetSec: 3.9, durationSec: 0.5}).durationSec).toBeCloseTo(0.1, 9);
  });

  it('legt Beginn und Ende auf das nächste ganze Bild, wie Schnitte und Untertitel', () => {
    // 0,07 s sind bei 30 Bildern pro Sekunde 2,1 Bilder: Der Blitz steht auf zwei Bildern, nicht auf drei.
    const flash = placed({kind: 'blitz'});
    expect(flash.startSec).toBe(0);
    expect(flash.durationSec).toBeCloseTo(2 / 30, 9);
    expect([0, 1, 2, 3].map((frame) => look([flash], frame / 30).flash > 0)).toEqual([true, true, false, false]);
    // Beginn bei 0,96 s (28,8 Bilder) wird Bild 29, Ende bei 1,36 s (40,8 Bilder) wird Bild 41.
    const shift = placed({kind: 'farbversatz', offsetSec: 0.96, durationSec: 0.4});
    expect(shift.startSec).toBeCloseTo(29 / 30, 9);
    expect(shift.durationSec).toBeCloseTo(12 / 30, 9);
    expect([28, 29, 40, 41].map((frame) => look([shift], frame / 30).shiftPx > 0)).toEqual([false, true, true, false]);
  });

  it('zeigt auch den kürzesten Effekt auf einem Bild', () => {
    const flash = placed({kind: 'blitz', offsetSec: 1, durationSec: 0.01});
    expect(flash.durationSec).toBeCloseTo(1 / 30, 9);
    expect([29, 30, 31].map((frame) => look([flash], frame / 30).flash > 0)).toEqual([false, true, false]);
  });

  it('lässt einen Effekt entfallen, der erst nach dem Ende seines Ausschnitts beginnt', () => {
    expect(placeEffect(effect({kind: 'blitz', offsetSec: 4}), 4, FPS)).toBeNull();
    expect(placeEffect(effect({kind: 'blitz', offsetSec: 3.99}), 4, FPS)).toBeNull();
    expect(placeEffect(effect({kind: 'blitz', offsetSec: 3.96}), 4, FPS)).not.toBeNull();
  });
});

describe('vignetteBackground', () => {
  // Alle Deckkräfte des Verlaufs, von der Bildmitte zur Ecke.
  const stops = (strength: number) => [...vignetteBackground(strength).matchAll(/rgba\(0, ?0, ?0, ?([\d.]+)\) (\d+)%/g)].map((match) => [Number(match[2]), Number(match[1])]);

  it('lässt die Bildmitte, wie sie ist, und nimmt den Ecken den Anteil Licht, den die Stärke nennt', () => {
    const half = stops(0.5);
    expect(half[0]).toEqual([0, 0]);
    expect(half.at(-1)).toEqual([100, 0.5]);
    expect(stops(0.85).at(-1)).toEqual([100, 0.85]);
    expect(vignetteBackground(0.5)).toMatch(/^radial-gradient\(circle farthest-corner at center, /);
  });

  it('wird nach außen gleichmäßig dunkler, wie bei einem Objektiv schon vor dem Rand', () => {
    const strong = stops(0.85);
    expect(strong.length).toBeGreaterThanOrEqual(9);
    for (let index = 1; index < strong.length; index++) expect(strong[index][1]).toBeGreaterThan(strong[index - 1][1]);
    // Auf halbem Weg zur Ecke fehlt bei Stärke 0,85 schon ein gutes Drittel des Lichts (FFmpeg vignette=PI/3.5: 34 %).
    const halfway = strong.find(([percent]) => percent === 50)!;
    expect(halfway[1]).toBeCloseTo(0.34, 2);
  });

  it('zeichnet bei voller Stärke schwarze Ecken', () => {
    expect(stops(1).at(-1)).toEqual([100, 1]);
  });
});

describe('clipLook', () => {
  it('lässt das Bild ohne Effekte, wie es ist', () => {
    expect(look([], 1)).toEqual(NEUTRAL_LOOK);
    expect(isPlainLook(look([], 1))).toBe(true);
    expect(cssFilter(look([], 1))).toBeNull();
  });

  it('zoomt bei der Zoomfahrt gleichmäßig heran und bleibt davor und danach stehen', () => {
    const drive = [placed({kind: 'zoomfahrt', offsetSec: 1, durationSec: 2, fromScale: 1, toScale: 1.2})];
    expect(look(drive, 0).scale).toBe(1);
    expect(look(drive, 1).scale).toBe(1);
    expect(look(drive, 2).scale).toBeCloseTo(1.1, 9);
    expect(look(drive, 3).scale).toBeCloseTo(1.2, 9);
    expect(look(drive, 3.9).scale).toBeCloseTo(1.2, 9);
  });

  it('beginnt die beschleunigte Zoomfahrt langsam', () => {
    const drive = [placed({kind: 'zoomfahrt', durationSec: 2, fromScale: 1, toScale: 2, ease: 'beschleunigt'})];
    expect(look(drive, 1).scale).toBeCloseTo(1.25, 9);
    expect(look(drive, 2).scale).toBeCloseTo(2, 9);
  });

  it('hält beim Zoomen den gewählten Punkt an seiner Stelle und füllt immer das ganze Bild', () => {
    const drive = [placed({kind: 'zoomfahrt', durationSec: 2, toScale: 1.5, originX: 0.5, originY: 0.25})];
    const at = look(drive, 2);
    // Der Punkt (540, 480) bleibt, wo er ist: 480 * 1,5 + translateY = 480.
    expect(at.scale).toBeCloseTo(1.5, 9);
    expect(540 * at.scale + at.translateX).toBeCloseTo(540, 6);
    expect(480 * at.scale + at.translateY).toBeCloseTo(480, 6);
    // Die Ecken des vergrößerten Bildes liegen außerhalb des Rahmens.
    expect(at.translateX).toBeLessThanOrEqual(0);
    expect(at.translateY).toBeLessThanOrEqual(0);
    expect(1080 * at.scale + at.translateX).toBeGreaterThanOrEqual(1080);
    expect(1920 * at.scale + at.translateY).toBeGreaterThanOrEqual(1920);
  });

  it('springt beim Zoom-Schlag näher und fällt innerhalb seiner Dauer zurück', () => {
    const hit = [placed({kind: 'zoom-schlag', offsetSec: 1, durationSec: 0.4, strength: 0.2})];
    expect(look(hit, 0.99).scale).toBe(1);
    expect(look(hit, 1).scale).toBeCloseTo(1.2, 9);
    expect(look(hit, 1.2).scale).toBeGreaterThan(1);
    expect(look(hit, 1.2).scale).toBeLessThan(1.05);
    expect(look(hit, 1.4).scale).toBe(1);
    // Nie kleiner als 1: Das Bild füllt immer den Rahmen.
    for (let t = 0.9; t < 1.5; t += 1 / 30) expect(look(hit, t).scale).toBeGreaterThanOrEqual(1);
  });

  it('verbindet Zoomfahrt und Zoom-Schlag', () => {
    const both = [placed({kind: 'zoomfahrt', durationSec: 2, toScale: 1.1}), placed({id: 'e2', kind: 'zoom-schlag', offsetSec: 2, strength: 0.1})];
    expect(look(both, 2).scale).toBeCloseTo(1.1 * 1.1, 9);
  });

  it('zeigt den Blitz nur für seine Dauer', () => {
    const flash = [placed({kind: 'blitz', offsetSec: 1, durationSec: 0.07, opacity: 0.9})];
    expect(look(flash, 1 - 1 / FPS).flash).toBe(0);
    // 70 ms sind bei 30 Bildern je Sekunde 2,1 Bilder, der Blitz steht auf zwei.
    expect([0, 1, 2, 3].map((frames) => look(flash, 1 + frames / FPS).flash)).toEqual([0.9, 0.9, 0, 0]);
  });

  it('rechnet Schwarzweiß, Farbkraft, Vignette und Farbversatz zusammen', () => {
    const mix = [
      placed({kind: 'schwarzweiss'}),
      placed({id: 'e2', kind: 'farbkraft', saturation: 1.3, contrast: 1.2}),
      placed({id: 'e3', kind: 'farbkraft', contrast: 1.1, brightness: 1.05}),
      placed({id: 'e4', kind: 'vignette', strength: 0.6}),
      placed({id: 'e5', kind: 'farbversatz', offsetSec: 0.5, durationSec: 0.3, shiftPx: 18}),
    ];
    const at = look(mix, 0.6);
    expect(at).toMatchObject({grayscale: true, saturation: 1.3, brightness: 1.05, vignette: 0.6, shiftPx: 18, flash: 0});
    expect(at.contrast).toBeCloseTo(1.32, 9);
    expect(isPlainLook(at)).toBe(false);
    expect(look(mix, 1).shiftPx).toBe(0);
    expect(cssFilter(at)).toBe('grayscale(1) contrast(1.32) brightness(1.05)');
    expect(cssFilter(look([placed({kind: 'farbkraft', saturation: 1.3})], 0))).toBe('saturate(1.3)');
  });

  it('gilt mit einem reinen Zoom nicht als unverändertes Bild', () => {
    expect(isPlainLook(look([placed({kind: 'zoomfahrt', toScale: 1.2})], 2))).toBe(false);
    expect(isPlainLook(look([placed({kind: 'zoomfahrt', offsetSec: 1, durationSec: 1, toScale: 1.2})], 0.5))).toBe(true);
  });
});

describe('placeImage', () => {
  const picture = {width: 800, height: 600};

  it('rechnet die Höhe aus dem Seitenverhältnis der Datei und lässt das Bild bis zum Ende des Ausschnitts stehen', () => {
    expect(placeImage(image({offsetSec: 1}), 4, FPS, picture)).toEqual({
      id: 'b1',
      file: 'bild.png',
      startSec: 1,
      durationSec: 3,
      width: 400,
      height: 300,
      centerX: 540,
      centerY: 960,
      motion: 'keine',
      motionSec: 0,
      borderPx: 0,
      withZoom: false,
    });
  });

  it('nimmt für die Bewegung die Vorgabe, wenn keine Dauer genannt ist', () => {
    expect(placeImage(image({motion: 'erscheinen'}), 4, FPS, picture)?.motionSec).toBe(0.3);
    expect(placeImage(image({motion: 'fallen'}), 4, FPS, picture)?.motionSec).toBe(0.5);
    expect(placeImage(image({motion: 'von-links'}), 4, FPS, picture)?.motionSec).toBe(0.75);
    expect(placeImage(image({motion: 'von-rechts', motionSec: 1.2}), 4, FPS, picture)?.motionSec).toBe(1.2);
  });

  it('kürzt die Dauer am Ende des Ausschnitts und lässt ein zu spätes Bild entfallen', () => {
    expect(placeImage(image({offsetSec: 3, durationSec: 5}), 4, FPS, picture)?.durationSec).toBe(1);
    expect(placeImage(image({offsetSec: 4}), 4, FPS, picture)).toBeNull();
  });
});

describe('imageState', () => {
  const picture = {width: 800, height: 600};
  const state = (fields: Record<string, unknown>, tSec: number) => imageState(placeImage(image(fields), 4, FPS, picture)!, tSec, FRAME);

  it('zeigt das Bild nur in seiner Zeit', () => {
    expect(state({offsetSec: 1, durationSec: 1}, 0.9)).toBeNull();
    expect(state({offsetSec: 1, durationSec: 1}, 1)).toEqual({centerX: 540, centerY: 960, scale: 1, opacity: 1});
    expect(state({offsetSec: 1, durationSec: 1}, 2)).toBeNull();
  });

  it('lässt das Bild beim Erscheinen aufspringen: erst klein, kurz etwas zu groß, dann in seiner Größe', () => {
    const fields = {motion: 'erscheinen', motionSec: 0.3};
    expect(state(fields, 0)).toMatchObject({scale: 0.6, opacity: 0});
    expect(state(fields, 0.15)!.scale).toBeCloseTo(1.08, 9);
    expect(state(fields, 0.15)!.opacity).toBe(1);
    expect(state(fields, 0.3)).toEqual({centerX: 540, centerY: 960, scale: 1, opacity: 1});
    expect(state(fields, 2)).toEqual({centerX: 540, centerY: 960, scale: 1, opacity: 1});
  });

  it('lässt das Bild von oben fallen und dabei schneller werden', () => {
    const fields = {motion: 'fallen', motionSec: 0.5, centerY: 1000};
    // Am Anfang liegt das Bild gerade über dem Rahmen: Seine Unterkante berührt den oberen Rand.
    expect(state(fields, 0)!.centerY).toBeCloseTo(-150, 9);
    expect(state(fields, 0.25)!.centerY).toBeCloseTo(-150 + 1150 * 0.25, 9);
    expect(state(fields, 0.5)!.centerY).toBe(1000);
    expect(state(fields, 0.25)!.centerX).toBe(540);
  });

  it('fährt das Bild von links oder rechts gleichmäßig an seinen Platz', () => {
    const left = {motion: 'von-links', motionSec: 1, centerX: 600};
    expect(state(left, 0)!.centerX).toBeCloseTo(-200, 9);
    expect(state(left, 0.5)!.centerX).toBeCloseTo(200, 9);
    expect(state(left, 1)!.centerX).toBe(600);
    const right = {motion: 'von-rechts', motionSec: 1, centerX: 600};
    expect(state(right, 0)!.centerX).toBeCloseTo(1280, 9);
    expect(state(right, 1)!.centerX).toBe(600);
  });

  it('rechnet den Rand zum Bild: Es beginnt ganz außerhalb des Rahmens', () => {
    expect(state({motion: 'von-links', motionSec: 1, borderPx: 12}, 0)!.centerX).toBeCloseTo(-212, 9);
  });
});

describe('imageBox', () => {
  it('nennt das Rechteck, das das Bild mit Rand im fertigen Bild belegt', () => {
    const at = placeImage(image({borderPx: 10}), 4, FPS, {width: 800, height: 600})!;
    expect(imageBox(at, {centerX: 540, centerY: 960, scale: 1, opacity: 1})).toEqual({x: 330, y: 800, width: 420, height: 320});
    expect(imageBox(at, {centerX: 540, centerY: 960, scale: 2, opacity: 1})).toEqual({x: 120, y: 640, width: 840, height: 640});
  });
});
