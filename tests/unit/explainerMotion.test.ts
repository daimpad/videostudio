import {describe, expect, it} from 'vitest';
import {
  cameraTransform,
  cubicBezier,
  drawStroke,
  easedProgress,
  interpolateView,
  openClip,
  riseTransform,
  secToFrame,
} from '../../src/shared/explainerMotion';
import {explainerDesignSchema} from '../../src/shared/explainerDesign';

// Hauskurve der Gestaltung: cubic-bezier(.2, 0, 0, 1).
const HOUSE: [number, number, number, number] = [0.2, 0, 0, 1];

describe('Hauskurve als kubische Bézierkurve', () => {
  it('beginnt bei 0 und endet bei 1', () => {
    const ease = cubicBezier(HOUSE);
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
  });

  it('steigt durchgehend und schwingt nie über das Ziel (kein Federn)', () => {
    const ease = cubicBezier(HOUSE);
    let previous = 0;
    for (let i = 1; i <= 200; i++) {
      const value = ease(i / 200);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
  });

  it('ist am Anfang schnell und läuft weich aus', () => {
    const ease = cubicBezier(HOUSE);
    // Nach einem Viertel der Zeit ist mehr als die Hälfte des Wegs zurückgelegt.
    expect(ease(0.25)).toBeGreaterThan(0.5);
    expect(ease(0.75)).toBeGreaterThan(0.95);
  });

  it('stimmt mit der linearen Kurve überein, wenn die Stützpunkte auf der Diagonale liegen', () => {
    const linear = cubicBezier([1 / 3, 1 / 3, 2 / 3, 2 / 3]);
    for (const t of [0.1, 0.37, 0.5, 0.82]) expect(linear(t)).toBeCloseTo(t, 6);
  });

  it('hält Werte außerhalb von 0 bis 1 an den Enden fest', () => {
    const ease = cubicBezier(HOUSE);
    expect(ease(-0.5)).toBe(0);
    expect(ease(1.7)).toBe(1);
  });
});

describe('Bewegungsregel im Schema der Gestaltung', () => {
  const base = {
    version: 1,
    fonts: [{family: 'X', file: 'x.ttf', weight: '400', style: 'normal'}],
    colors: {paper: '#FFFEE5', surface: '#FFFFFF', ink: '#000000', signal: '#00FF9C'},
    type: {
      display: 'X',
      displayWeight: 700,
      body: 'X',
      bodyWeight: 400,
      label: 'X',
      labelWeight: 700,
      labelTracking: 0.12,
    },
    form: {radius: 0, rule: 3, ruleDashed: {width: 3, dash: 10, gap: 8}, ruleFine: 2, shadowOffset: 6},
    captions: {zoneShare: 1 / 6, fontSize: 40},
  };

  it('nimmt die Hauskurve an', () => {
    expect(explainerDesignSchema.safeParse({...base, motion: {easing: HOUSE, inSec: 0.5, cameraSec: 1}}).success).toBe(true);
  });

  it('weist eine Kurve ab, die über das Ziel hinaus schwingt', () => {
    const springy = {...base, motion: {easing: [0.3, 1.6, 0.6, 1], inSec: 0.5, cameraSec: 1}};
    expect(explainerDesignSchema.safeParse(springy).success).toBe(false);
  });

  it('verlangt für einen Auftritt 400 bis 600 ms, wie jede Bewegung im Film', () => {
    const withDuration = (inSec: number) => explainerDesignSchema.safeParse({...base, motion: {easing: HOUSE, inSec, cameraSec: 1}}).success;
    expect(withDuration(0.32)).toBe(false);
    expect(withDuration(0.4)).toBe(true);
    expect(withDuration(0.6)).toBe(true);
    expect(withDuration(0.7)).toBe(false);
  });

  it('verlangt für eine Kamerafahrt 1000 ms, die einzige Ausnahme von 400 bis 600 ms', () => {
    const withCamera = (cameraSec: number) =>
      explainerDesignSchema.safeParse({...base, motion: {easing: HOUSE, inSec: 0.5, cameraSec}}).success;
    expect(withCamera(0.5)).toBe(false);
    expect(withCamera(1)).toBe(true);
    expect(withCamera(1.2)).toBe(false);
  });

  it('weist eine Kurve ab, die erst zurück und dann los läuft', () => {
    const anticipate = {...base, motion: {easing: [0.4, -0.4, 0.6, 1], inSec: 0.5, cameraSec: 1}};
    expect(explainerDesignSchema.safeParse(anticipate).success).toBe(false);
  });
});

describe('Zeiten in Bildern', () => {
  it('rundet Sekunden auf das nächste Bild', () => {
    expect(secToFrame(0.32, 30)).toBe(10);
    expect(secToFrame(1.5, 30)).toBe(45);
    expect(secToFrame(0.016, 30)).toBe(0);
  });
});

describe('Fortschritt einer Bewegung', () => {
  const at = (frame: number) => easedProgress({frame, fps: 30, atSec: 1, durSec: 0.5, easing: HOUSE});

  it('ist vor dem Beginn 0 und nach dem Ende 1', () => {
    expect(at(0)).toBe(0);
    expect(at(30)).toBe(0);
    expect(at(45)).toBe(1);
    expect(at(90)).toBe(1);
  });

  it('folgt dazwischen der Hauskurve', () => {
    const ease = cubicBezier(HOUSE);
    expect(at(36)).toBeCloseTo(ease(6 / 15), 9);
  });

  it('springt bei der Dauer 0 hart in den neuen Zustand', () => {
    const hard = (frame: number) => easedProgress({frame, fps: 30, atSec: 1, durSec: 0, easing: HOUSE});
    expect(hard(29)).toBe(0);
    expect(hard(30)).toBe(1);
  });
});

describe('Zeichenbewegung einer Linie', () => {
  it('zeigt am Anfang nichts und am Ende die ganze Linie', () => {
    expect(drawStroke(400, 0)).toEqual({strokeDasharray: '400 400', strokeDashoffset: 400});
    expect(drawStroke(400, 1)).toEqual({strokeDasharray: '400 400', strokeDashoffset: 0});
  });

  it('zeigt in der Mitte die halbe Linie', () => {
    expect(drawStroke(400, 0.5).strokeDashoffset).toBe(200);
  });

  it('legt bei einer gestrichelten Linie das Muster über die gezeichnete Länge', () => {
    // Strich 10, Lücke 8: Bis zur halben Länge (50) passen drei Striche (46), die angefangene Lücke geht in den
    // leeren Rest über.
    const half = drawStroke(100, 0.5, {dash: 10, gap: 8});
    expect(half.strokeDasharray).toBe('10 8 10 8 10 54');
    expect(drawStroke(100, 0.05, {dash: 10, gap: 8}).strokeDasharray).toBe('5 95');
    expect(half.strokeDashoffset).toBe(0);
    expect(drawStroke(100, 1, {dash: 10, gap: 8}).strokeDasharray).toBe('10 8');
    expect(drawStroke(100, 0, {dash: 10, gap: 8}).strokeDasharray).toBe('0 100');
  });
});

describe('Erscheinen ohne Deckkraft', () => {
  it('lässt eine Zeile aus ihrer Zeile steigen: am Anfang eine ganze Zeilenhöhe tiefer, am Ende an ihrem Platz', () => {
    expect(riseTransform(0)).toBe('translateY(100%)');
    expect(riseTransform(0.25)).toBe('translateY(75%)');
    expect(riseTransform(1)).toBe('translateY(0%)');
  });

  it('hält eine Zeile vor dem Beginn und nach dem Ende fest', () => {
    expect(riseTransform(-0.5)).toBe('translateY(100%)');
    expect(riseTransform(1.5)).toBe('translateY(0%)');
  });

  it('öffnet eine Fläche von oben nach unten', () => {
    expect(openClip(0)).toBe('inset(0 0 100% 0)');
    expect(openClip(0.5)).toBe('inset(0 0 50% 0)');
    expect(openClip(1)).toBe('inset(0 0 0% 0)');
  });

  it('lässt beim Öffnen Platz für den harten Schatten und zeigt ihn am Ende ganz', () => {
    expect(openClip(0, 6)).toBe('inset(0 -6px 100% 0)');
    expect(openClip(0.5, 6)).toBe('inset(0 -6px calc(50% - 3px) 0)');
    expect(openClip(1, 6)).toBe('inset(0 -6px -6px 0)');
  });
});

describe('Kamera über einer gemeinsamen Bildwelt', () => {
  it('stellt den Blickpunkt in die Bildmitte und vergrößert um den Zoom', () => {
    expect(cameraTransform({x: 960, y: 540, zoom: 1}, 1920, 1080)).toBe('translate(0px, 0px) scale(1)');
    expect(cameraTransform({x: 480, y: 270, zoom: 2}, 1920, 1080)).toBe('translate(0px, 0px) scale(2)');
    expect(cameraTransform({x: 1440, y: 540, zoom: 1}, 1920, 1080)).toBe('translate(-480px, 0px) scale(1)');
  });

  it('fährt zwischen zwei Blickpunkten und zoomt dabei gleichmäßig im Maßstab', () => {
    const from = {x: 0, y: 0, zoom: 1};
    const to = {x: 100, y: 200, zoom: 4};
    expect(interpolateView(from, to, 0)).toEqual(from);
    expect(interpolateView(from, to, 1)).toEqual(to);
    const mid = interpolateView(from, to, 0.5);
    expect(mid.x).toBeCloseTo(50, 9);
    expect(mid.y).toBeCloseTo(100, 9);
    // Zoom im logarithmischen Maßstab, damit die Fahrt nicht am Ende beschleunigt.
    expect(mid.zoom).toBeCloseTo(2, 9);
  });
});
