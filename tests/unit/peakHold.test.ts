import {describe, expect, it} from 'vitest';
import type {LoudnessMeasurement} from '../../src/services/render/loudness';
import {
  HOLD_MARGIN_DB,
  LINEAR_SAFETY_DB,
  firstPeakHold,
  linearBlockedBy,
  nextPeakHold,
  peakHoldFilter,
  peakHoldWarning,
} from '../../src/services/render/peakHold';

const target = {targetLufs: -14, truePeakDb: -1, rangeLu: 11};

/** Messwerte wie aus dem ersten Durchgang von loudnorm. Die Beispiele stammen aus Läufen mit FFmpeg 8.1.1. */
const measured = (inputI: number, inputTp: number, inputLra: number): LoudnessMeasurement => ({
  inputI,
  inputTp,
  inputLra,
  inputThresh: inputI - 10,
  outputI: -14,
  outputTp: -1,
  outputLra: inputLra,
  targetOffset: 0,
  normalizationType: 'dynamic',
});

describe('linearBlockedBy', () => {
  it('meldet nichts, wenn die Spitzen nach dem gleichmäßigen Anpassen unter der Grenze bleiben', () => {
    // 1,61 - 3,20 = -1,59 dBTP: loudnorm hat gleichmäßig angepasst.
    expect(linearBlockedBy(measured(-10.8, 1.61, 6.2), target)).toBeNull();
  });

  it('nennt die Spitzen, wenn eine laute Mischung nicht weit genug leiser werden kann', () => {
    // 1,08 - 1,99 = -0,91 dBTP, also über -1: loudnorm hat gleitend angepasst.
    expect(linearBlockedBy(measured(-12.01, 1.08, 8), target)).toBe('spitzen');
    // Der Nachbau des Brückenvideos: 2,97 - 2,91 = +0,06 dBTP.
    expect(linearBlockedBy(measured(-11.09, 2.97, 4.4), target)).toBe('spitzen');
  });

  it('nennt die Spitzen, wenn eine leise Mischung nicht weit genug lauter werden kann', () => {
    expect(linearBlockedBy(measured(-32, -17.92, 8), target)).toBe('spitzen');
  });

  it('lässt genau an der Grenze noch gleichmäßig zu, mit Sicherheitsabstand nicht', () => {
    expect(linearBlockedBy(measured(-14, -1, 8.1), target)).toBeNull();
    expect(linearBlockedBy(measured(-14, -1, 8.1), target, LINEAR_SAFETY_DB)).toBe('spitzen');
    expect(linearBlockedBy(measured(-14, -1.05, 8.1), target, LINEAR_SAFETY_DB)).toBeNull();
  });

  it('nennt die Lautheitsspanne, wenn sie über der zulässigen liegt: Daran ändert ein Begrenzer nichts', () => {
    expect(linearBlockedBy(measured(-14.03, -1.5, 12), target)).toBe('spanne');
    expect(linearBlockedBy(measured(-12.86, 1.08, 12), target)).toBe('spanne');
    expect(linearBlockedBy(measured(-12.86, -5, 11), target)).toBeNull();
  });

  it('nennt die Messwerte, wenn der Ton überall gleich laut ist: loudnorm hält die Spanne 0 für nicht gemessen', () => {
    // Ein gleichbleibender Ton mit 13 dB Abstand zur Grenze wurde trotzdem gleitend angepasst.
    expect(linearBlockedBy(measured(-33.75, -33.07, 0), target)).toBe('messwerte');
  });
});

describe('peakHoldFilter', () => {
  it('passt erst gleichmäßig an und begrenzt dann mit vierfacher Abtastrate, damit auch Spitzen zwischen den Abtastwerten gehalten werden', () => {
    expect(peakHoldFilter({gainDb: -2.91, limitDb: -1.3})).toBe(
      'volume=-2.91dB,aresample=192000,alimiter=limit=0.860994:level=false:latency=true,aresample=48000',
    );
  });

  it('hebt eine leise Mischung an', () => {
    expect(peakHoldFilter({gainDb: 18, limitDb: -1.3})).toMatch(/^volume=18dB,/);
  });
});

describe('firstPeakHold', () => {
  it('bringt die Mischung auf die Ziellautheit und setzt die Grenze knapp unter den zulässigen Spitzenpegel', () => {
    expect(HOLD_MARGIN_DB).toBe(0.3);
    expect(firstPeakHold(measured(-11.09, 2.97, 4.4), target)).toEqual({gainDb: -2.91, limitDb: -1.3});
    expect(firstPeakHold(measured(-32, -17.92, 8), target)).toEqual({gainDb: 18, limitDb: -1.3});
  });

  it('folgt einer Grenze, die wegen der AAC-Kodierung gesenkt wurde', () => {
    expect(firstPeakHold(measured(-11.09, 2.97, 4.4), {...target, truePeakDb: -1.25})).toEqual({gainDb: -2.91, limitDb: -1.55});
  });

  it('gibt nichts zurück, wenn die Grenze außerhalb dessen liegt, was der Begrenzer annimmt', () => {
    expect(firstPeakHold(measured(-11.09, 2.97, 4.4), {...target, truePeakDb: 1})).toBeNull();
    expect(firstPeakHold(measured(-11.09, 2.97, 4.4), {...target, truePeakDb: -24})).toBeNull();
  });
});

describe('nextPeakHold', () => {
  it('gleicht aus, was der Begrenzer an Lautheit genommen hat', () => {
    // Nach dem ersten Versuch fehlen 0,67 LU zur Ziellautheit, die Spitze liegt genau an der Grenze.
    expect(nextPeakHold({gainDb: -4.24, limitDb: -1.3}, measured(-14.67, -1.3, 4.8), target)).toEqual({gainDb: -3.57, limitDb: -1.3});
  });

  it('senkt die Grenze um das, was die wahre Spitze über ihr liegt', () => {
    expect(nextPeakHold({gainDb: -1.99, limitDb: -1.3}, measured(-14.06, -1.25, 8), target)).toEqual({gainDb: -1.93, limitDb: -1.35});
  });

  it('hebt die Grenze nie wieder an', () => {
    expect(nextPeakHold({gainDb: -1.99, limitDb: -1.35}, measured(-14.06, -1.4, 8), target)).toEqual({gainDb: -1.93, limitDb: -1.35});
  });

  it('gibt auf, wenn die Grenze unter das fiele, was der Begrenzer annimmt', () => {
    expect(nextPeakHold({gainDb: 0, limitDb: -23.9}, measured(-14.5, -23, 8), {...target, truePeakDb: -23.6})).toBeNull();
  });
});

describe('peakHoldWarning', () => {
  it('sagt bei zu großer Lautheitsspanne, was passiert ist und wo sich das ändern lässt', () => {
    const text = peakHoldWarning('spanne', measured(-12.86, 1.08, 12), target);
    expect(text).toContain('gleitend statt gleichmäßig');
    expect(text).toContain('12 LU');
    expect(text).toContain('11 LU');
    expect(text).toContain('export.loudness.rangeLu');
  });

  it('sagt, wenn sich die Spitzen nicht halten ließen', () => {
    expect(peakHoldWarning('spitzen', measured(-11.09, 2.97, 4.4), target)).toMatch(/gleitend statt gleichmäßig.*Spitzen/);
  });

  it('sagt, wenn FFmpeg keine Lautheitsspanne messen konnte', () => {
    expect(peakHoldWarning('messwerte', measured(-33.75, -33.07, 0), target)).toMatch(/gleitend statt gleichmäßig.*überall gleich laut/);
  });
});
