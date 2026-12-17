import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {wordTimesPath} from '../../src/services/transcribe/wordTimes';
import type {Transcript} from '../../src/shared/transcript';
import {wordTimesFileSchema, wordTimesFromTranscript} from '../../src/shared/wordTimes';

const CREATED = '2026-12-17T15:00:00.000Z';
const recording = {file: 'szene-03.mp3', sizeBytes: 1234, sha256: 'a'.repeat(64)};

function transcript(words: Array<[string, number, number]>): Transcript {
  return {
    version: 1,
    language: 'de',
    languageProbability: 0.99,
    durationSec: 4,
    model: 'large-v3-turbo',
    computeType: 'int8',
    createdAt: CREATED,
    timing: {modelLoadSec: 1, transcribeSec: 2, realtimeFactor: 2},
    words: words.map(([text, start, end], index) => ({index, text, start, end, probability: 0.9})),
    sentences: [],
    segments: [],
  };
}

describe('wordTimesFromTranscript', () => {
  it('gibt die Wörter in der Form der Zeitmarken von ElevenLabs aus, ohne führende Leerzeichen, auf Millisekunden gerundet', () => {
    const file = wordTimesFromTranscript(transcript([[' Erika', 0.6204, 0.9871], [' zeigt.', 1, 1.4449]]), recording, CREATED);
    expect(file.words).toEqual([
      {text: 'Erika', type: 'word', start: 0.62, end: 0.987},
      {text: 'zeigt.', type: 'word', start: 1, end: 1.445},
    ]);
    expect(file).toMatchObject({version: 1, source: 'whisper', model: 'large-v3-turbo', language: 'de', recording, createdAt: CREATED});
    expect(wordTimesFileSchema.parse(file)).toEqual(file);
  });

  it('lässt Wörter weg, die nur aus Leerzeichen bestehen', () => {
    const file = wordTimesFromTranscript(transcript([[' ', 0.1, 0.2], [' Brücke', 0.3, 0.6]]), recording, CREATED);
    expect(file.words.map((word) => word.text)).toEqual(['Brücke']);
  });

  it('meldet eine Aufnahme, in der nichts erkannt wurde, mit dem, was zu tun ist', () => {
    expect(() => wordTimesFromTranscript(transcript([]), recording, CREATED)).toThrow(/keine Wörter erkannt.*Sprache/);
  });
});

describe('wordTimesFileSchema', () => {
  const valid = wordTimesFromTranscript(transcript([[' Erika', 0.6, 0.9], [' zeigt.', 1, 1.4]]), recording, CREATED);

  it('weist Wörter außer der Reihe ab', () => {
    const result = wordTimesFileSchema.safeParse({...valid, words: [...valid.words].reverse()});
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toMatch(/beginnt vor/);
  });

  it('weist ein Wort ab, das vor seinem Anfang endet', () => {
    const result = wordTimesFileSchema.safeParse({...valid, words: [{text: 'Erika', type: 'word', start: 0.9, end: 0.6}]});
    expect(result.success).toBe(false);
  });
});

describe('wordTimesPath', () => {
  it('legt die Wortzeiten unter analysis/wortzeiten/ ab, benannt nach der Aufnahme', () => {
    expect(wordTimesPath('/studio', '/aufnahmen/Szene 03 Brücke.mp3')).toBe(
      path.join('/studio', 'analysis', 'wortzeiten', 'szene-03-bruecke.woerter.json'),
    );
  });

  it('nimmt auf Wunsch einen eigenen Namen', () => {
    expect(wordTimesPath('/studio', '/aufnahmen/a.mp3', 'Probe A')).toBe(path.join('/studio', 'analysis', 'wortzeiten', 'probe-a.woerter.json'));
  });
});
