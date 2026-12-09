import {describe, expect, it} from 'vitest';
import {alignWords, captionWords, normalizeWord, syncCheck, syncStatistics, type TimedWord} from '../../src/services/qc/sync';

const words = (text: string, startSec: number, stepSec = 0.4): TimedWord[] =>
  text.split(' ').map((word, index) => ({text: word, startSec: Math.round((startSec + index * stepSec) * 1000) / 1000}));
const shifted = (list: TimedWord[], bySec: number, fromSec = 0): TimedWord[] =>
  list.map((word) => (word.startSec >= fromSec ? {...word, startSec: word.startSec + bySec} : word));

const SENTENCE = 'Die Brücke steht seit über hundert Jahren und trägt jeden Tag viele tausend Menschen sicher über den Fluss';

describe('normalizeWord', () => {
  it('vergleicht ohne Großschreibung und Satzzeichen', () => {
    expect(normalizeWord('BRÜCKE,')).toBe('brücke');
    expect(normalizeWord('„Hallo!“')).toBe('hallo');
    expect(normalizeWord('–')).toBe('');
  });
});

describe('captionWords', () => {
  it('liest die Wörter der Untertitel in ihrer Reihenfolge', () => {
    const pages = [
      {index: 0, startSec: 0.2, endSec: 1.4, scale: 1, lines: [[{text: 'HALLO', startSec: 0.2, endSec: 0.6}], [{text: 'WELT', startSec: 0.7, endSec: 1.1}]]},
      {index: 1, startSec: 1.5, endSec: 2, scale: 1, lines: [[{text: 'Ende.', startSec: 1.5, endSec: 1.9}]]},
    ];
    expect(captionWords(pages)).toEqual([
      {text: 'HALLO', startSec: 0.2},
      {text: 'WELT', startSec: 0.7},
      {text: 'Ende.', startSec: 1.5},
    ]);
  });
});

describe('alignWords', () => {
  it('ordnet gleiche Wörter einander zu und misst den Versatz', () => {
    const expected = words('Hallo Welt, wie geht es', 1);
    const heard = shifted(words('hallo welt wie geht es', 1), 0.1);
    const pairs = alignWords(expected, heard);
    expect(pairs).toHaveLength(5);
    for (const pair of pairs) expect(pair.offsetSec).toBeCloseTo(0.1, 5);
  });

  it('überspringt Wörter, die nur eine Seite kennt', () => {
    const expected = words('Die Brücke steht seit hundert Jahren', 0);
    const heard = words('Die Brüche steht äh seit hundert Jahren', 0);
    const pairs = alignWords(expected, heard);
    expect(pairs.map((pair) => expected[pair.expected].text)).toEqual(['Die', 'steht', 'seit', 'hundert', 'Jahren']);
  });

  it('hält die Reihenfolge ein, auch wenn ein Wort mehrfach vorkommt', () => {
    const expected = words('und dann und wann und immer', 0);
    const heard = words('und dann und wann und immer', 0);
    expect(alignWords(expected, heard).map((pair) => [pair.expected, pair.heard])).toEqual([[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]);
  });

  it('findet ohne gemeinsame Wörter nichts', () => {
    expect(alignWords(words('eins zwei', 0), words('drei vier', 0))).toEqual([]);
  });
});

describe('syncStatistics', () => {
  it('misst den mittleren Versatz über das ganze Video', () => {
    const expected = words(SENTENCE, 1);
    const stats = syncStatistics(expected, shifted(expected, 0.08), [], 10);
    expect(stats.expectedWords).toBe(18);
    expect(stats.heardWords).toBe(18);
    expect(stats.matchedWords).toBe(18);
    expect(stats.medianOffsetSec).toBeCloseTo(0.08, 5);
    expect(stats.sections).toHaveLength(1);
  });

  it('misst jeden Abschnitt zwischen zwei Schnitten für sich', () => {
    const expected = words(SENTENCE, 0, 0.5);
    // Ab 4 s läuft die Sprache 1,5 s später als die Untertitel: so sähe ein falsch umgerechneter Schnitt aus.
    const stats = syncStatistics(expected, shifted(expected, 1.5, 4), [4], 12);
    expect(stats.sections.map((section) => [section.fromSec, section.toSec])).toEqual([[0, 4], [4, 12]]);
    expect(stats.sections[0].medianOffsetSec).toBeCloseTo(0, 5);
    expect(stats.sections[1].medianOffsetSec).toBeCloseTo(1.5, 5);
  });

  it('nennt Zeiten auf die Millisekunde, nicht mit den Resten der Rechnung', () => {
    const expected = words(SENTENCE, 0, 0.5);
    const stats = syncStatistics(expected, shifted(expected, 0.1 / 3), [10 / 3], 37 / 3);
    expect(stats.medianOffsetSec).toBe(0.033);
    expect(stats.sections.map((section) => [section.fromSec, section.toSec, section.medianOffsetSec])).toEqual([
      [0, 3.333, 0.033],
      [3.333, 12.333, 0.033],
    ]);
  });

  it('kommt mit einem Video ohne erkannte Sprache zurecht', () => {
    const stats = syncStatistics(words('Hallo Welt', 0), [], [], 3);
    expect(stats.matchedWords).toBe(0);
    expect(stats.medianOffsetSec).toBeNull();
  });
});

describe('syncCheck', () => {
  const expected = words(SENTENCE, 0, 0.5);
  const settings = {toleranceSec: 0.25};

  it('besteht bei kleinem Versatz', () => {
    const check = syncCheck(syncStatistics(expected, shifted(expected, 0.06), [], 12), settings);
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('18 von 18 Wörtern wiedererkannt. Die Untertitel erscheinen im Mittel 0,06 s vor der Sprache (erlaubt sind 0,25 s).');
  });

  it('meldet Untertitel, die der Sprache hinterherlaufen, als Fehler', () => {
    const check = syncCheck(syncStatistics(expected, shifted(expected, -0.6), [], 12), settings);
    expect(check.status).toBe('fehler');
    expect(check.findings).toEqual(['Die Untertitel erscheinen im Mittel 0,60 s nach der Sprache.']);
  });

  it('meldet einen Abschnitt, der aus dem Takt ist, auch wenn der Durchschnitt stimmt', () => {
    const check = syncCheck(syncStatistics(expected, shifted(expected, 1.5, 7), [7], 12), settings);
    expect(check.status).toBe('fehler');
    expect(check.findings).toEqual(['Zwischen 0:07,0 und 0:12,0 erscheinen die Untertitel 1,50 s vor der Sprache.']);
  });

  it('wertet einen Abschnitt mit zu wenigen Wörtern nicht', () => {
    // Nur die letzten zwei Wörter liegen hinter dem Schnitt.
    const check = syncCheck(syncStatistics(expected, shifted(expected, 1.5, 8), [8], 12), settings);
    expect(check.status).toBe('ok');
  });

  it('weist darauf hin, wenn zu wenig wiedererkannt wurde', () => {
    const heard = words('Die Brücke steht', 0, 0.5);
    const check = syncCheck(syncStatistics(expected, heard, [], 12), settings);
    expect(check.status).toBe('warnung');
    expect(check.summary).toBe('Nur 3 von 18 Wörtern wiedererkannt. Der Vergleich ist damit nicht belastbar.');
  });

  it('weist darauf hin, wenn keine Sprache erkannt wurde', () => {
    const check = syncCheck(syncStatistics(expected, [], [], 12), settings);
    expect(check.status).toBe('warnung');
    expect(check.summary).toMatch(/keine Sprache erkannt/);
  });

  it('überspringt ein Video ohne Untertitel', () => {
    const check = syncCheck(syncStatistics([], words('Hallo', 0), [], 12), settings);
    expect(check.status).toBe('uebersprungen');
    expect(check.summary).toBe('Das Video zeigt keine Untertitel.');
  });

  it('nennt den Grund, wenn die Prüfung nicht laufen konnte', () => {
    const check = syncCheck(null, settings, 'Das Prüfmodell „base“ fehlt.');
    expect(check.status).toBe('uebersprungen');
    expect(check.summary).toBe('Das Prüfmodell „base“ fehlt.');
  });
});
