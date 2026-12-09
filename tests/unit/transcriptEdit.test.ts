import {describe, expect, it} from 'vitest';
import {planBasis} from '../../src/shared/cutplan';
import {transcriptSchema, type Transcript} from '../../src/shared/transcript';
import {applyCorrections, correctSentence, withCorrection, type TranscriptCorrections} from '../../src/shared/transcriptEdit';
import {sampleTranscript} from '../sampleTranscript';

const sample = () => sampleTranscript();

const textOf = (transcript: Transcript, sentenceId: number) => {
  const sentence = transcript.sentences.find((candidate) => candidate.id === sentenceId)!;
  return transcript.words.slice(sentence.firstWord, sentence.lastWord + 1).map((word) => word.text);
};

describe('correctSentence', () => {
  it('ersetzt ein falsch erkanntes Wort und lässt alle Zeiten unverändert', () => {
    const raw = sample();
    const corrected = correctSentence(raw, 2, 'Wie macht ihr das denn?');

    expect(textOf(corrected, 2)).toEqual(['Wie', 'macht', 'ihr', 'das', 'denn?']);
    expect(corrected.sentences[1].text).toBe('Wie macht ihr das denn?');
    expect(corrected.words.map(({start, end}) => [start, end])).toEqual(raw.words.map(({start, end}) => [start, end]));
    expect(corrected.words[5]).toMatchObject({index: 5, text: 'denn?', probability: 1});
    // Ein unverändertes Wort behält seine Erkennungssicherheit.
    expect(corrected.words[1].probability).toBe(0.9);
    expect(transcriptSchema.safeParse(corrected).success).toBe(true);
  });

  it('verändert das übergebene Transkript nicht', () => {
    const raw = sample();
    const before = JSON.stringify(raw);
    correctSentence(raw, 2, 'Ganz anderer Text');
    expect(JSON.stringify(raw)).toBe(before);
  });

  it('teilt die Zeit zweier Wörter nach Länge auf, wenn sie zu einem werden', () => {
    const raw = sample();
    const corrected = correctSentence(raw, 3, 'Du musst runterzählen.');

    expect(textOf(corrected, 3)).toEqual(['Du', 'musst', 'runterzählen.']);
    const merged = corrected.words[8];
    expect(merged.start).toBe(raw.words[8].start);
    expect(merged.end).toBe(raw.words[9].end);
    expect(corrected.words).toHaveLength(raw.words.length - 1);
    expect(corrected.sentences[2]).toMatchObject({firstWord: 6, lastWord: 8, start: raw.sentences[2].start, end: raw.sentences[2].end});
  });

  it('verteilt ein geteiltes Wort auf die Zeit des alten und verschiebt die Wortnummern der folgenden Sätze', () => {
    const raw = sample();
    const corrected = correctSentence(raw, 1, 'Lächer lich.');

    expect(textOf(corrected, 1)).toEqual(['Lächer', 'lich.']);
    const [first, second] = corrected.words;
    expect(first.start).toBe(0);
    expect(second.end).toBe(0.4);
    expect(first.end).toBe(second.start);
    // "Lächer" (6 Zeichen) bekommt mehr Zeit als "lich." (5 Zeichen).
    expect(first.end - first.start).toBeGreaterThan(second.end - second.start);

    expect(corrected.words.map((word) => word.index)).toEqual(corrected.words.map((_, position) => position));
    expect(corrected.sentences.map(({firstWord, lastWord}) => [firstWord, lastWord])).toEqual([[0, 1], [2, 6], [7, 10]]);
    expect(textOf(corrected, 2)).toEqual(textOf(raw, 2));
    expect(transcriptSchema.safeParse(corrected).success).toBe(true);
  });

  it('gibt einem eingefügten Wort Zeit vom Nachbarwort ab, ohne die übrigen Wörter zu verschieben', () => {
    const raw = sample();
    const corrected = correctSentence(raw, 2, 'Wie macht ihr das bloß den?');

    expect(textOf(corrected, 2)).toEqual(['Wie', 'macht', 'ihr', 'das', 'bloß', 'den?']);
    const [das, bloss] = [corrected.words[4], corrected.words[5]];
    expect(das.start).toBe(raw.words[4].start);
    expect(bloss.end).toBe(raw.words[4].end);
    expect(das.end).toBe(bloss.start);
    for (const position of [1, 2, 3]) {
      expect(corrected.words[position]).toEqual(raw.words[position]);
    }
    expect(corrected.words[6]).toMatchObject({text: 'den?', start: raw.words[5].start, end: raw.words[5].end});
  });

  it('nimmt für ein am Satzanfang eingefügtes Wort Zeit vom ersten Wort', () => {
    const raw = sample();
    const corrected = correctSentence(raw, 2, 'Und wie macht ihr das den?');

    expect(textOf(corrected, 2)).toEqual(['Und', 'wie', 'macht', 'ihr', 'das', 'den?']);
    expect(corrected.words[1].start).toBe(raw.words[1].start);
    expect(corrected.words[2].end).toBe(raw.words[1].end);
    expect(corrected.words[3]).toMatchObject({text: 'macht', start: raw.words[2].start});
  });

  it('entfernt ein gestrichenes Wort und lässt seine Zeit als Pause stehen', () => {
    const raw = sample();
    const corrected = correctSentence(raw, 2, 'Wie macht ihr den?');

    expect(textOf(corrected, 2)).toEqual(['Wie', 'macht', 'ihr', 'den?']);
    expect(corrected.words[3]).toMatchObject({text: 'ihr', end: raw.words[3].end});
    expect(corrected.words[4]).toMatchObject({text: 'den?', start: raw.words[5].start});
  });

  it('räumt Leerzeichen und Zeilenumbrüche auf', () => {
    const corrected = correctSentence(sample(), 1, '  Lächerlich,\n  oder? ');
    expect(corrected.sentences[0].text).toBe('Lächerlich, oder?');
    expect(textOf(corrected, 1)).toEqual(['Lächerlich,', 'oder?']);
  });

  it('lehnt einen leeren Satz und eine unbekannte Satznummer ab', () => {
    expect(() => correctSentence(sample(), 2, '   ')).toThrow(/nicht leer/);
    expect(() => correctSentence(sample(), 9, 'Text')).toThrow(/Satz 9/);
  });
});

describe('withCorrection', () => {
  const now = '2026-12-07T20:00:00.000Z';

  it('legt die Korrekturen mit Bezug auf das Rohtranskript an', () => {
    const raw = sample();
    const corrections = withCorrection(raw, null, 2, ' Wie macht ihr das denn? ', now);
    expect(corrections).toEqual({
      version: 1,
      basis: {createdAt: raw.createdAt, wordCount: raw.words.length},
      sentences: [{sentenceId: 2, text: 'Wie macht ihr das denn?', correctedAt: now}],
    });
  });

  it('ersetzt eine frühere Korrektur desselben Satzes und hält die Sätze in ihrer Reihenfolge', () => {
    const raw = sample();
    let corrections: TranscriptCorrections | null = withCorrection(raw, null, 3, 'Du musst runterzählen.', now);
    corrections = withCorrection(raw, corrections, 1, 'Lachhaft.', now);
    corrections = withCorrection(raw, corrections, 3, 'Du musst herunterzählen.', '2026-12-07T21:00:00.000Z');
    expect(corrections!.sentences.map(({sentenceId, text}) => [sentenceId, text])).toEqual([
      [1, 'Lachhaft.'],
      [3, 'Du musst herunterzählen.'],
    ]);
  });

  it('nimmt eine Korrektur zurück, wenn wieder der erkannte Wortlaut eingetragen wird', () => {
    const raw = sample();
    const corrections = withCorrection(raw, null, 2, 'Wie macht ihr das denn?', now);
    expect(withCorrection(raw, corrections, 2, 'Wie macht ihr das den?', now)).toBeNull();
    expect(withCorrection(raw, corrections, 2, null, now)).toBeNull();
  });

  it('lehnt Korrekturen ab, die sich nicht anwenden lassen', () => {
    expect(() => withCorrection(sample(), null, 2, '', now)).toThrow(/nicht leer/);
    expect(() => withCorrection(sample(), null, 7, 'Text', now)).toThrow(/Satz 7/);
  });
});

describe('applyCorrections', () => {
  const now = '2026-12-07T20:00:00.000Z';

  it('liefert ohne Korrekturen das Rohtranskript', () => {
    const raw = sample();
    expect(applyCorrections(raw, null)).toEqual(raw);
  });

  it('wendet mehrere Korrekturen an, auch wenn sich dabei die Wortzahl ändert', () => {
    const raw = sample();
    let corrections = withCorrection(raw, null, 1, 'Lächer lich.', now);
    corrections = withCorrection(raw, corrections, 3, 'Du musst runterzählen.', now);
    const corrected = applyCorrections(raw, corrections);

    expect(corrected.sentences.map((sentence) => sentence.text)).toEqual(['Lächer lich.', 'Wie macht ihr das den?', 'Du musst runterzählen.']);
    expect(textOf(corrected, 3)).toEqual(['Du', 'musst', 'runterzählen.']);
    expect(corrected.createdAt).toBe(raw.createdAt);
    expect(transcriptSchema.safeParse(corrected).success).toBe(true);
  });

  it('lässt einen Schnittplan gültig, solange die Wortzahl gleich bleibt', () => {
    const raw = sample();
    const sameCount = applyCorrections(raw, withCorrection(raw, null, 2, 'Wie macht ihr das denn?', now));
    const otherCount = applyCorrections(raw, withCorrection(raw, null, 3, 'Du musst runterzählen.', now));
    expect(planBasis(sameCount)).toEqual(planBasis(raw));
    expect(planBasis(otherCount).wordCount).toBe(raw.words.length - 1);
  });

  it('lehnt Korrekturen ab, die zu einem anderen Transkript gehören', () => {
    const raw = sample();
    const corrections = withCorrection(raw, null, 2, 'Wie macht ihr das denn?', now)!;
    const newer = {...raw, createdAt: '2026-12-08T09:00:00+00:00'};
    expect(() => applyCorrections(newer, corrections)).toThrow(/anderen Transkript/);
  });
});
