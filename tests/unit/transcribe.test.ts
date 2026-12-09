import {describe, expect, it} from 'vitest';
import {buildTranscribeArgs, parseWorkerEvent} from '../../src/services/transcribe/worker';
import type {StudioConfig} from '../../src/shared/config';
import {transcriptSchema} from '../../src/shared/transcript';

const whisper: StudioConfig['whisper'] = {
  model: 'large-v3-turbo',
  language: 'de',
  computeType: 'int8',
  cpuThreads: 6,
  beamSize: 5,
  vadFilter: true,
  initialPrompt: '',
  hotwords: '',
};
const files = {audio: 'C:/Studio ü/media/audio_16k.wav', json: 'C:/Studio ü/transcript.json', srt: 'C:/Studio ü/transcript.srt'};
const valueOf = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe('buildTranscribeArgs', () => {
  it('startet das Python-Modul mit Ein- und Ausgabepfaden', () => {
    const args = buildTranscribeArgs(whisper, files);
    expect(args.slice(0, 2)).toEqual(['-m', 'studio_py.transcribe']);
    expect(valueOf(args, '--audio')).toBe(files.audio);
    expect(valueOf(args, '--out-json')).toBe(files.json);
    expect(valueOf(args, '--out-srt')).toBe(files.srt);
  });

  it('übergibt Modell, Sprache und Rechenoptionen', () => {
    const args = buildTranscribeArgs(whisper, files);
    expect(valueOf(args, '--model')).toBe('large-v3-turbo');
    expect(valueOf(args, '--language')).toBe('de');
    expect(valueOf(args, '--compute-type')).toBe('int8');
    expect(valueOf(args, '--threads')).toBe('6');
    expect(valueOf(args, '--beam-size')).toBe('5');
  });

  it('lässt leere Zusatzangaben weg', () => {
    const args = buildTranscribeArgs(whisper, files);
    expect(args).not.toContain('--initial-prompt');
    expect(args).not.toContain('--hotwords');
    expect(args).not.toContain('--no-vad');
  });

  it('gibt Kontext und Namensliste weiter, wenn sie gesetzt sind', () => {
    const args = buildTranscribeArgs({...whisper, initialPrompt: 'Video über Brücken.', hotwords: 'Mustermann, Remotion'}, files);
    expect(valueOf(args, '--initial-prompt')).toBe('Video über Brücken.');
    expect(valueOf(args, '--hotwords')).toBe('Mustermann, Remotion');
  });

  it('schaltet die Pausenerkennung ab, wenn so eingestellt', () => {
    expect(buildTranscribeArgs({...whisper, vadFilter: false}, files)).toContain('--no-vad');
  });
});

describe('parseWorkerEvent', () => {
  it('liest Fortschrittsmeldungen', () => {
    expect(parseWorkerEvent('{"event": "progress", "percent": 40, "positionSec": 12.5}')).toEqual({
      event: 'progress',
      percent: 40,
      positionSec: 12.5,
    });
  });

  it('liest Fehlermeldungen mit Umlauten', () => {
    expect(parseWorkerEvent('{"event": "error", "message": "Audiodatei nicht gefunden: C:/ü.wav"}')).toEqual({
      event: 'error',
      message: 'Audiodatei nicht gefunden: C:/ü.wav',
    });
  });

  it('ignoriert Zeilen, die kein Ereignis sind', () => {
    expect(parseWorkerEvent('')).toBeNull();
    expect(parseWorkerEvent('irgendeine Warnung einer Bibliothek')).toBeNull();
    expect(parseWorkerEvent('{"ohne": "event"}')).toBeNull();
    expect(parseWorkerEvent('[1, 2, 3]')).toBeNull();
  });
});

describe('transcriptSchema', () => {
  const transcript = {
    version: 1,
    language: 'de',
    languageProbability: 0.99,
    durationSec: 2,
    model: 'base',
    computeType: 'int8',
    createdAt: '2026-12-07T18:00:00+00:00',
    timing: {modelLoadSec: 1.2, transcribeSec: 0.5, realtimeFactor: 4},
    words: [
      {index: 0, start: 0.1, end: 0.4, text: 'Hallo', probability: 0.98},
      {index: 1, start: 0.45, end: 0.9, text: 'zusammen.', probability: 0.9},
    ],
    sentences: [{id: 1, start: 0.1, end: 0.9, text: 'Hallo zusammen.', firstWord: 0, lastWord: 1}],
    segments: [{id: 1, start: 0, end: 1, text: 'Hallo zusammen.'}],
  };

  it('akzeptiert ein vollständiges Transkript', () => {
    expect(transcriptSchema.safeParse(transcript).success).toBe(true);
  });

  it('akzeptiert ein Transkript ohne erkannte Wörter', () => {
    expect(transcriptSchema.safeParse({...transcript, words: [], sentences: [], segments: []}).success).toBe(true);
  });

  it('lehnt Sätze ab, die auf nicht vorhandene Wörter verweisen', () => {
    const broken = {...transcript, sentences: [{...transcript.sentences[0], lastWord: 5}]};
    expect(transcriptSchema.safeParse(broken).success).toBe(false);
  });

  it('lehnt Wörter ab, deren Ende vor dem Anfang liegt', () => {
    const broken = {...transcript, words: [{...transcript.words[0], start: 0.5, end: 0.4}, transcript.words[1]]};
    expect(transcriptSchema.safeParse(broken).success).toBe(false);
  });
});
