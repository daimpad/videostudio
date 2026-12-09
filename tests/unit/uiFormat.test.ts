import {describe, expect, it} from 'vitest';
import {clamp, clock, counted, duration, fileSize, nextId, parseSeconds, percent, round2, seconds} from '../../src/ui/format';

describe('Schreibweisen der Oberfläche', () => {
  it('schreibt Sekunden mit Dezimalkomma', () => {
    expect(seconds(4.26)).toBe('4,3 s');
    expect(seconds(4.2, 2)).toBe('4,20 s');
  });

  it('schreibt Zeitmarken als Minuten und Sekunden mit Zehnteln', () => {
    expect(clock(0)).toBe('0:00,0');
    expect(clock(4.2)).toBe('0:04,2');
    expect(clock(72)).toBe('1:12,0');
    expect(clock(59.96)).toBe('1:00,0');
    expect(clock(-1)).toBe('0:00,0');
  });

  it('nennt Dauern so, wie man sie sagt', () => {
    expect(duration(42.5)).toBe('42,5 s');
    expect(duration(72.4)).toBe('1 min 12 s');
    expect(duration(120)).toBe('2 min');
    expect(duration(59.97)).toBe('1 min');
  });

  it('wählt für Dateigrößen die passende Einheit', () => {
    expect(fileSize(900)).toBe('1 kB');
    expect(fileSize(48_000)).toBe('48 kB');
    expect(fileSize(5_300_000)).toBe('5,3 MB');
    expect(fileSize(153_400_000)).toBe('153 MB');
    expect(fileSize(1_450_000_000)).toBe('1,45 GB');
  });

  it('schreibt Anteile als ganze Prozent', () => {
    expect(percent(0.4234)).toBe('42 %');
    expect(percent(0)).toBe('0 %');
  });

  it('rundet und begrenzt', () => {
    expect(round2(1.006)).toBe(1.01);
    expect(round2(72.5)).toBe(72.5);
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });
});

describe('parseSeconds', () => {
  it('liest Sekunden mit Komma oder Punkt', () => {
    expect(parseSeconds('4,2')).toBe(4.2);
    expect(parseSeconds('4.25')).toBe(4.25);
    expect(parseSeconds(' 12 ')).toBe(12);
    expect(parseSeconds('4,2 s')).toBe(4.2);
  });

  it('liest Zeitmarken mit Minuten', () => {
    expect(parseSeconds('1:12,5')).toBe(72.5);
    expect(parseSeconds('0:04')).toBe(4);
  });

  it('lehnt alles andere ab', () => {
    expect(parseSeconds('')).toBeNull();
    expect(parseSeconds('abc')).toBeNull();
    expect(parseSeconds('-3')).toBeNull();
    expect(parseSeconds('1:75')).toBeNull();
    expect(parseSeconds('1:2:3')).toBeNull();
  });
});

describe('counted', () => {
  it('nimmt bei genau einem die Einzahl', () => {
    expect(counted(1, 'Satz', 'Sätze')).toBe('1 Satz');
    expect(counted(1, 'Wort', 'Wörter')).toBe('1 Wort');
  });

  it('nimmt sonst die Mehrzahl, auch bei null', () => {
    expect(counted(0, 'Satz', 'Sätze')).toBe('0 Sätze');
    expect(counted(15, 'Satz', 'Sätze')).toBe('15 Sätze');
  });
});

describe('nextId', () => {
  it('vergibt die nächste freie Nummer', () => {
    expect(nextId('text', [])).toBe('text-1');
    expect(nextId('text', [{id: 'text-1'}])).toBe('text-2');
  });

  it('überspringt Kennungen, die es schon gibt', () => {
    expect(nextId('text', [{id: 'text-2'}])).toBe('text-3');
    expect(nextId('zoom', [{id: 'zoom-2'}, {id: 'zoom-3'}])).toBe('zoom-4');
  });
});
