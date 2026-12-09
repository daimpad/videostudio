import {describe, expect, it} from 'vitest';
import {parseProgressSeconds, progressPercent} from '../../src/services/ffmpeg/progress';

describe('parseProgressSeconds', () => {
  it('liest die bearbeitete Zeit aus einer Fortschrittszeile', () => {
    expect(parseProgressSeconds('out_time_us=1500000')).toBe(1.5);
  });

  it('ignoriert Zeilen ohne Zeitangabe', () => {
    expect(parseProgressSeconds('frame=42')).toBeNull();
    expect(parseProgressSeconds('progress=continue')).toBeNull();
  });

  it('ignoriert noch unbekannte Zeiten', () => {
    expect(parseProgressSeconds('out_time_us=N/A')).toBeNull();
  });
});

describe('progressPercent', () => {
  it('rechnet in Prozent der Gesamtdauer um', () => {
    expect(progressPercent(15, 60)).toBe(25);
  });

  it('bleibt zwischen 0 und 100', () => {
    expect(progressPercent(70, 60)).toBe(100);
    expect(progressPercent(-1, 60)).toBe(0);
  });

  it('liefert 0, wenn die Gesamtdauer unbekannt ist', () => {
    expect(progressPercent(5, 0)).toBe(0);
  });
});
