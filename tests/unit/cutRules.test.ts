import {describe, expect, it} from 'vitest';
import {checkCutRange, cutRangeForWords, proposePauseCuts, proposeRuleCuts, proposeSentenceCuts, rangeContent} from '../../src/shared/cutRules';
import type {TimeRange} from '../../src/shared/timeline';
import type {Sentence, Transcript, Word} from '../../src/shared/transcript';

const settings = {silenceThresholdDb: -30, silenceMinSec: 0.3, keepPauseSec: 0.4, minCutSec: 0.4};

/** Wörter aus [Text, Anfang, Ende]. Ein Satz endet an jedem Wort mit Satzzeichen am Schluss. */
function speech(...entries: [string, number, number][]): {words: Word[]; sentences: Sentence[]} {
  const words = entries.map(([text, start, end], index) => ({index, start, end, text, probability: 1}));
  const sentences: Sentence[] = [];
  let first = 0;
  words.forEach((word, index) => {
    if (/[.!?…-]$/.test(word.text) || index === words.length - 1) {
      sentences.push({
        id: sentences.length + 1,
        start: words[first].start,
        end: word.end,
        text: words.slice(first, index + 1).map((entry) => entry.text).join(' '),
        firstWord: first,
        lastWord: index,
      });
      first = index + 1;
    }
  });
  return {words, sentences};
}

const transcriptOf = ({words, sentences}: {words: Word[]; sentences: Sentence[]}, durationSec: number): Transcript => ({
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-07T09:00:00.000Z',
  timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
  words,
  sentences,
  segments: [],
});

const range = (startSec: number, endSec: number): TimeRange => ({startSec, endSec});

describe('proposePauseCuts', () => {
  it('kürzt eine stille Sprechpause und lässt auf beiden Seiten die halbe Restpause stehen', () => {
    const {words} = speech(['Eins.', 0, 1], ['Zwei.', 5, 6]);
    const cuts = proposePauseCuts(words, [range(1.1, 4.9)], 6, settings);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]).toMatchObject({kind: 'pause', source: 'regel', startSec: 1.2, endSec: 4.8, text: '', sentenceIds: []});
    expect(cuts[0].reason).toMatch(/Eins\./);
  });

  it('schlägt nichts vor, wenn in der Sprechpause etwas zu hören ist', () => {
    const {words} = speech(['Eins.', 0, 1], ['Zwei.', 5, 6]);
    expect(proposePauseCuts(words, [], 6, settings)).toEqual([]);
  });

  it('entfernt nur den stillen Teil einer Sprechpause', () => {
    const {words} = speech(['Eins.', 0, 1], ['Zwei.', 10, 11]);
    const cuts = proposePauseCuts(words, [range(6, 9.5)], 11, settings);
    expect(cuts.map((cut) => [cut.startSec, cut.endSec])).toEqual([[6.05, 9.45]]);
  });

  it('macht aus zwei stillen Stellen in einer Pause zwei Vorschläge', () => {
    const {words} = speech(['Eins.', 0, 1], ['Zwei.', 10, 11]);
    const cuts = proposePauseCuts(words, [range(2, 4), range(6, 9)], 11, settings);
    expect(cuts.map((cut) => [cut.startSec, cut.endSec])).toEqual([
      [2.05, 3.95],
      [6.05, 8.95],
    ]);
  });

  it('übergeht Stille, von der zu wenig übrig bliebe', () => {
    const {words} = speech(['Eins.', 0, 1], ['Zwei.', 1.9, 3]);
    expect(proposePauseCuts(words, [range(1.1, 1.6)], 3, settings)).toEqual([]);
  });

  it('entfernt Stille vor dem ersten Wort bis kurz davor', () => {
    const {words} = speech(['Eins.', 3, 4]);
    const cuts = proposePauseCuts(words, [range(0, 2.9)], 4, settings);
    expect(cuts.map((cut) => [cut.startSec, cut.endSec])).toEqual([[0, 2.8]]);
    expect(cuts[0].reason).toMatch(/vor dem ersten Wort/);
  });

  it('entfernt Stille nach dem letzten Wort bis zum Ende', () => {
    const {words} = speech(['Eins.', 5, 6]);
    const cuts = proposePauseCuts(words, [range(6.3, 10)], 10, settings);
    expect(cuts.map((cut) => [cut.startSec, cut.endSec])).toEqual([[6.35, 10]]);
    expect(cuts[0].reason).toMatch(/nach dem letzten Wort/);
  });

  it('lässt am Ende keinen Rest stehen, wenn die Stille fast bis zum Ende reicht', () => {
    // Bild- und Tonspur sind selten auf die Millisekunde gleich lang. Ein Zehntel Rest nach einem Schnitt wäre nur ein Flackern.
    const {words} = speech(['Eins.', 5, 6]);
    const cuts = proposePauseCuts(words, [range(6.3, 9.93)], 10, settings);
    expect(cuts.map((cut) => [cut.startSec, cut.endSec])).toEqual([[6.35, 10]]);
  });

  it('lässt am Anfang keinen Rest stehen, wenn die Stille fast am Anfang beginnt', () => {
    const {words} = speech(['Eins.', 3, 4]);
    const cuts = proposePauseCuts(words, [range(0.07, 2.9)], 4, settings);
    expect(cuts.map((cut) => [cut.startSec, cut.endSec])).toEqual([[0, 2.8]]);
  });

  it('schneidet nie in ein Wort, auch wenn die Messung dort Stille meldet', () => {
    const {words} = speech(['Eins.', 0, 1], ['leise.', 2, 2.5], ['Drei.', 5, 6]);
    const cuts = proposePauseCuts(words, [range(1.1, 4.9)], 6, settings);
    expect(cuts.map((cut) => [cut.startSec, cut.endSec])).toEqual([
      [1.2, 1.8],
      [2.7, 4.8],
    ]);
  });
});

describe('cutRangeForWords', () => {
  it('nimmt die stillen Pausen um die entfernten Wörter mit und lässt die Restpause stehen', () => {
    const {words} = speech(['Eins.', 0, 1], ['Weg.', 3, 4], ['Drei.', 6, 7]);
    expect(cutRangeForWords(words, 1, 1, [range(1.1, 2.9), range(4.1, 5.9)], 7, settings)).toEqual({startSec: 1.2, endSec: 5.8, tight: false});
  });

  it('lässt Geräusche vor den entfernten Wörtern stehen', () => {
    const {words} = speech(['Eins.', 0, 1], ['Weg.', 3, 4], ['Drei.', 6, 7]);
    expect(cutRangeForWords(words, 1, 1, [range(4.1, 5.9)], 7, settings)).toEqual({startSec: 2.95, endSec: 5.8, tight: false});
  });

  it('schneidet bei durchgehendem Sprechen genau an den Wortgrenzen und sagt das dazu', () => {
    const {words} = speech(['Eins.', 0, 1], ['Weg.', 1, 2], ['Drei.', 2, 3]);
    expect(cutRangeForWords(words, 1, 1, [], 3, settings)).toEqual({startSec: 1, endSec: 2, tight: true});
  });

  it('beginnt beim ersten Satz am Anfang der Stille davor', () => {
    const {words} = speech(['Weg.', 1, 2], ['Zwei.', 4, 5]);
    expect(cutRangeForWords(words, 0, 0, [range(0, 0.9), range(2.1, 3.9)], 5, settings)).toEqual({startSec: 0, endSec: 3.8, tight: false});
  });

  it('reicht beim letzten Satz bis zum Ende der Stille danach', () => {
    const {words} = speech(['Eins.', 0, 1], ['Weg.', 3, 4]);
    expect(cutRangeForWords(words, 1, 1, [range(1.1, 2.9), range(4.1, 8)], 8, settings)).toEqual({startSec: 1.2, endSec: 8, tight: false});
  });

  it('reicht bis zum Ende, wenn die Stille nach dem letzten Satz fast bis dorthin reicht', () => {
    const {words} = speech(['Eins.', 0, 1], ['Weg.', 3, 4]);
    expect(cutRangeForWords(words, 1, 1, [range(1.1, 2.9), range(4.1, 7.94)], 8, settings)).toEqual({startSec: 1.2, endSec: 8, tight: false});
  });

  it('beginnt am Anfang, wenn die Stille vor dem ersten Satz fast dort beginnt', () => {
    const {words} = speech(['Weg.', 1, 2], ['Zwei.', 4, 5]);
    expect(cutRangeForWords(words, 0, 0, [range(0.06, 0.9), range(2.1, 3.9)], 5, settings)).toEqual({startSec: 0, endSec: 3.8, tight: false});
  });

  it('legt den Schnitt in die Mitte, wenn die Pause für den Sicherheitsabstand zu kurz ist', () => {
    const {words} = speech(['Eins.', 0, 1], ['Weg.', 1.2, 2], ['Drei.', 4, 5]);
    const cut = cutRangeForWords(words, 1, 1, [range(1.02, 1.18), range(2.1, 3.9)], 5, settings);
    expect(cut.startSec).toBeCloseTo(1.1, 6);
    expect(cut.endSec).toBe(3.8);
  });
});

describe('proposeSentenceCuts', () => {
  const noQuiet: TimeRange[] = [];

  it('erkennt einen ersten Anlauf, den der nächste Satz zu Ende führt', () => {
    const material = speech(['Ich', 0, 0.3], ['glaube,', 0.3, 0.7], ['dass-', 0.7, 1], ['Ich', 1.5, 1.8], ['glaube,', 1.8, 2.2], ['dass', 2.2, 2.4], ['es', 2.4, 2.5], ['klappt.', 2.5, 3]);
    const cuts = proposeSentenceCuts(transcriptOf(material, 3), noQuiet, settings);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]).toMatchObject({kind: 'wiederholung', source: 'regel', sentenceIds: [1], text: 'Ich glaube, dass-'});
    expect(cuts[0].reason).toMatch(/Satz 2/);
    expect(cuts[0].startSec).toBe(0);
    expect(cuts[0].endSec).toBeGreaterThanOrEqual(1);
    expect(cuts[0].endSec).toBeLessThanOrEqual(1.5);
  });

  it('erkennt einen fast wortgleich wiederholten Satz und schlägt den früheren vor', () => {
    const material = speech(
      ['Das', 0, 0.2], ['ist', 0.2, 0.4], ['wirklich', 0.4, 0.8], ['sehr', 0.8, 1], ['wichtig.', 1, 1.5],
      ['Das', 2, 2.2], ['ist', 2.2, 2.4], ['wirklich', 2.4, 2.8], ['wichtig.', 2.8, 3.3],
    );
    const cuts = proposeSentenceCuts(transcriptOf(material, 3.3), noQuiet, settings);
    expect(cuts.map((cut) => [cut.kind, cut.sentenceIds])).toEqual([['wiederholung', [1]]]);
  });

  it('hält ähnliche kurze Sätze nicht für eine Wiederholung', () => {
    const material = speech(['Ja,', 0, 0.3], ['nochmal.', 0.3, 0.8], ['Ja,', 2, 2.3], ['mach', 2.3, 2.5], ['nochmal.', 2.5, 3]);
    expect(proposeSentenceCuts(transcriptOf(material, 3), noQuiet, settings)).toEqual([]);
  });

  it('erkennt einen abgebrochenen Satz an seinem offenen Ende', () => {
    const material = speech(['Und', 0, 0.2], ['dann', 0.2, 0.5], ['haben…', 0.5, 1], ['Egal,', 2, 2.4], ['weiter.', 2.4, 3]);
    const cuts = proposeSentenceCuts(transcriptOf(material, 3), noQuiet, settings);
    expect(cuts.map((cut) => [cut.kind, cut.sentenceIds, cut.text])).toEqual([['abbruch', [1], 'Und dann haben…']]);
  });

  it('erkennt einen Satz, der nur aus einem Füllwort besteht', () => {
    const material = speech(['Hallo.', 0, 0.5], ['Ähm.', 1, 1.4], ['Weiter.', 2, 2.6]);
    const cuts = proposeSentenceCuts(transcriptOf(material, 2.6), noQuiet, settings);
    expect(cuts.map((cut) => [cut.kind, cut.sentenceIds, cut.text])).toEqual([['fuellwort', [2], 'Ähm.']]);
  });

  it('erkennt ein Füllwort am Satzanfang, wenn danach eine kleine Pause liegt', () => {
    const material = speech(['Hallo.', 0, 0.5], ['Ähm,', 1, 1.3], ['ich', 1.6, 1.8], ['komme.', 1.8, 2.4]);
    const cuts = proposeSentenceCuts(transcriptOf(material, 2.4), noQuiet, settings);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]).toMatchObject({kind: 'fuellwort', sentenceIds: [], text: 'Ähm,'});
    expect(cuts[0].endSec).toBeLessThanOrEqual(1.6);
    expect(cuts[0].endSec).toBeGreaterThanOrEqual(1.3);
  });

  it('lässt ein Füllwort stehen, das ohne Pause in den Satz übergeht', () => {
    const material = speech(['Hallo.', 0, 0.5], ['Ähm,', 1, 1.3], ['ich', 1.3, 1.5], ['komme.', 1.5, 2]);
    expect(proposeSentenceCuts(transcriptOf(material, 2), noQuiet, settings)).toEqual([]);
  });

  it('macht zu einem Satz höchstens einen Vorschlag', () => {
    const material = speech(['Ich', 0, 0.3], ['glaube…', 0.3, 0.8], ['Ich', 1.5, 1.8], ['glaube', 1.8, 2.2], ['das.', 2.2, 2.6]);
    const cuts = proposeSentenceCuts(transcriptOf(material, 2.6), noQuiet, settings);
    expect(cuts.map((cut) => cut.kind)).toEqual(['wiederholung']);
  });

  it('lässt gewöhnliche Sätze in Ruhe', () => {
    const material = speech(['Guten', 0, 0.3], ['Tag.', 0.3, 0.8], ['Heute', 1.5, 1.9], ['geht', 1.9, 2.1], ['es', 2.1, 2.2], ['los.', 2.2, 2.6]);
    expect(proposeSentenceCuts(transcriptOf(material, 2.6), noQuiet, settings)).toEqual([]);
  });
});

describe('proposeRuleCuts', () => {
  it('liefert Pausen und Satzvorschläge gemeinsam in zeitlicher Reihenfolge', () => {
    const material = speech(['Hallo.', 3, 3.5], ['Ähm.', 4, 4.4], ['Weiter.', 5, 5.6]);
    const cuts = proposeRuleCuts(transcriptOf(material, 9), [range(0, 2.9), range(5.9, 9)], settings);
    expect(cuts.map((cut) => cut.kind)).toEqual(['pause', 'fuellwort', 'pause']);
  });

  it('schlägt für ein Transkript ohne Wörter nichts vor', () => {
    expect(proposeRuleCuts(transcriptOf({words: [], sentences: []}, 5), [range(0, 5)], settings)).toEqual([]);
  });
});

describe('checkCutRange', () => {
  const material = speech(['Eins', 1, 1.5], ['zwei.', 1.5, 2], ['Drei.', 4, 5]);
  const transcript = transcriptOf(material, 6);

  it('lässt Grenzen in Sprechpausen zu', () => {
    expect(checkCutRange(range(2.2, 3.8), transcript)).toEqual({errors: [], warnings: []});
  });

  it('lehnt eine Grenze mitten in einem Wort ab und nennt das Wort', () => {
    const {errors} = checkCutRange(range(1.2, 3), transcript);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Eins/);
  });

  it('nennt Anfang und Ende mit dem richtigen Artikel', () => {
    expect(checkCutRange(range(1.2, 3), transcript).errors[0]).toMatch(/^Der Anfang des Schnitts/);
    expect(checkCutRange(range(2.2, 4.5), transcript).errors[0]).toMatch(/^Das Ende des Schnitts/);
  });

  it('warnt, wenn nur ein Teil eines Satzes wegfällt', () => {
    const {errors, warnings} = checkCutRange(range(1.5, 3), transcript);
    expect(errors).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/Satz 1/);
  });

  it('lehnt Grenzen außerhalb des Videos ab', () => {
    expect(checkCutRange(range(5.5, 7), transcript).errors).toHaveLength(1);
  });
});

describe('rangeContent', () => {
  const material = speech(['Eins', 1, 1.5], ['zwei.', 1.5, 2], ['Drei.', 4, 5]);
  const transcript = transcriptOf(material, 6);

  it('nennt den Wortlaut und die Sätze, die ganz wegfallen', () => {
    expect(rangeContent(range(0.8, 5.2), transcript)).toEqual({text: 'Eins zwei. Drei.', sentenceIds: [1, 2]});
  });

  it('zählt einen nur teilweise entfernten Satz nicht zu den entfernten Sätzen', () => {
    expect(rangeContent(range(1.5, 5.2), transcript)).toEqual({text: 'zwei. Drei.', sentenceIds: [2]});
  });

  it('liefert für eine reine Pause nichts', () => {
    expect(rangeContent(range(2.2, 3.8), transcript)).toEqual({text: '', sentenceIds: []});
  });
});
