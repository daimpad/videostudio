import {describe, expect, it} from 'vitest';
import type {ErklaerfilmProps} from '../../src/shared/erklaerfilm';
import {baueUntertitel, formatVttZeit, toVtt} from '../../src/shared/vtt';

/** Zwei Szenen mit Text, eine ohne, alles in Bildern bei 30 Bildern pro Sekunde. */
function props(): ErklaerfilmProps {
  const szene = (id: string, startFrame: number, durationInFrames: number, text: string, sprechDauerSek: number, tonStartFrame = 0) => ({
    id,
    abschnitt: 'Begriff',
    bild: 'Ein Bild.',
    animation: 'Eine Bewegung.',
    inhalt: 'Ein Inhalt.',
    text,
    startFrame,
    durationInFrames,
    tonSrc: null,
    tonStartFrame,
    sprechDauerSek,
  });
  return {
    serie: 'Beispielreihe',
    teil: 1,
    teileGesamt: 3,
    titel: 'Ein Titel',
    width: 1920,
    height: 1080,
    fps: 30,
    durationInFrames: 900,
    logo: null,
    farben: {grund: '#FFFEE5', flaeche: '#FFFFFF', linie: '#000000', markierung: '#00FF9C'},
    szenen: [
      szene('E', 0, 240, '', 0),
      szene('1a', 240, 300, 'Das ist ein kurzer Satz. Und hier folgt ein zweiter, deutlich längerer Satz, der über mehrere Zeilen laufen muss, weil er so lang ist.', 8, 15),
      szene('1b', 540, 360, 'Noch ein Satz.', 1.5),
    ],
  };
}

describe('formatVttZeit', () => {
  it('schreibt Stunden, Minuten, Sekunden und Millisekunden', () => {
    expect(formatVttZeit(0)).toBe('00:00:00.000');
    expect(formatVttZeit(61.5)).toBe('00:01:01.500');
    expect(formatVttZeit(3723.004)).toBe('01:02:03.004');
  });
});

describe('baueUntertitel', () => {
  const cues = baueUntertitel(props());

  it('erzeugt nur für Szenen mit Text Untertitel', () => {
    expect(cues.length).toBeGreaterThan(2);
    expect(cues.every((cue) => cue.startSek >= 8)).toBe(true);
  });

  it('beginnt mit dem Ton der Szene und endet mit der Sprechdauer', () => {
    expect(cues[0].startSek).toBeCloseTo(8.5, 5);
    const letzteDerSzene = cues.filter((cue) => cue.endSek <= 18).at(-1)!;
    expect(letzteDerSzene.endSek).toBeCloseTo(8.5 + 8, 5);
  });

  it('hält höchstens zwei Zeilen zu je 42 Zeichen', () => {
    for (const cue of cues) {
      const zeilen = cue.text.split('\n');
      expect(zeilen.length).toBeLessThanOrEqual(2);
      for (const zeile of zeilen) expect(zeile.length).toBeLessThanOrEqual(42);
    }
  });

  it('verliert kein Wort und ändert keines', () => {
    const woerter = cues.map((cue) => cue.text.replace(/\n/g, ' ')).join(' ').split(' ');
    const erwartet = props().szenen.flatMap((szene) => szene.text.split(' ').filter(Boolean));
    expect(woerter).toEqual(erwartet);
  });

  it('legt die Untertitel ohne Überschneidung hintereinander', () => {
    for (let i = 1; i < cues.length; i++) {
      expect(cues[i].startSek).toBeGreaterThanOrEqual(cues[i - 1].endSek - 1e-9);
      expect(cues[i].endSek).toBeGreaterThan(cues[i].startSek);
    }
  });
});

describe('toVtt', () => {
  it('schreibt eine gültige WebVTT-Datei mit nummerierten Einträgen', () => {
    const text = toVtt([{startSek: 1, endSek: 2.5, text: 'Erste Zeile\nzweite Zeile'}]);
    expect(text).toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nErste Zeile\nzweite Zeile\n');
  });
});
