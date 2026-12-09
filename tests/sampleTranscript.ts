import {transcriptSchema, type Transcript} from '../src/shared/transcript';

export const SAMPLE_SENTENCES = [['Lächerlich.'], ['Wie', 'macht', 'ihr', 'das', 'den?'], ['Du', 'musst', 'runter', 'zählen.']];

/**
 * Ein kleines Transkript für Tests: Jedes Wort dauert `wordSec`, zwischen den Sätzen liegt eine Pause von `pauseSec`.
 * Mit den Vorgaben: drei Sätze, zehn Wörter, 6 Sekunden.
 */
export function sampleTranscript(options: {sentences?: string[][]; wordSec?: number; pauseSec?: number; createdAt?: string} = {}): Transcript {
  const wordSec = options.wordSec ?? 0.4;
  const pauseSec = options.pauseSec ?? 1;
  const round3 = (value: number) => Math.round(value * 1000) / 1000;
  const words: Transcript['words'] = [];
  const sentences: Transcript['sentences'] = [];
  let time = 0;
  (options.sentences ?? SAMPLE_SENTENCES).forEach((sentenceWords, position) => {
    const firstWord = words.length;
    const start = time;
    for (const text of sentenceWords) {
      words.push({index: words.length, start: time, end: round3(time + wordSec), text, probability: 0.9});
      time = round3(time + wordSec);
    }
    sentences.push({id: position + 1, start, end: time, text: sentenceWords.join(' '), firstWord, lastWord: words.length - 1});
    time = round3(time + pauseSec);
  });
  return transcriptSchema.parse({
    version: 1,
    language: 'de',
    languageProbability: 1,
    durationSec: time,
    model: 'test',
    computeType: 'int8',
    createdAt: options.createdAt ?? '2026-12-01T10:00:00+00:00',
    timing: {modelLoadSec: 0, transcribeSec: 1, realtimeFactor: 1},
    words,
    sentences,
    segments: [],
  });
}
