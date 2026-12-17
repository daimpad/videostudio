import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {fingerprintFile} from '../../src/services/files';
import {measureWordTimes, saveWordTimes, wordTimesPath} from '../../src/services/transcribe/wordTimes';
import type {Transcript} from '../../src/shared/transcript';
import {wordTimesFileSchema} from '../../src/shared/wordTimes';
import {testConfig} from '../testConfig';

// Echter Lauf durch Node -> Python -> faster-whisper mit dem kleinen Modell "base".
// Ein Sinuston enthält keine Sprache: Geprüft werden das Zusammenspiel, die Meldungen und dass die
// Aufnahme nur gelesen und nur nach analysis/wortzeiten/ geschrieben wird.
const pythonDir = path.resolve(__dirname, '..', '..', 'python');

let workDir: string;
let root: string;
let recordings: string;
let tone: string;
let silentVideo: string;

async function listing(dir: string): Promise<string[]> {
  return (await fs.readdir(dir, {recursive: true})).map((entry) => entry.split(path.sep).join('/')).sort();
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio wortzeiten ü-'));
  root = path.join(workDir, 'studio');
  recordings = path.join(workDir, 'Aufnahmen');
  await fs.mkdir(root, {recursive: true});
  await fs.mkdir(recordings, {recursive: true});
  tone = path.join(recordings, 'Szene 03 Ton.wav');
  silentVideo = path.join(recordings, 'Stumm.mp4');
  await run(testConfig.tools.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '2', '-c:a', 'pcm_s16le', tone,
  ]);
  await run(testConfig.tools.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=30', '-t', '1',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', silentVideo,
  ]);
}, 60_000);

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('measureWordTimes', () => {
  it('hört eine Aufnahme ohne Sprache ab, meldet, dass keine Wörter erkannt wurden, und schreibt nichts', async () => {
    const before = await fingerprintFile(tone);
    await expect(measureWordTimes(root, testConfig, tone, {pythonDir})).rejects.toThrow(/keine Wörter erkannt/);
    expect(await fingerprintFile(tone)).toEqual(before);
    expect(await listing(recordings)).toEqual(['Stumm.mp4', 'Szene 03 Ton.wav']);
    expect(await listing(root)).toEqual([]);
  }, 180_000);

  it('meldet eine Datei ohne Tonspur', async () => {
    await expect(measureWordTimes(root, testConfig, silentVideo, {pythonDir})).rejects.toThrow(/keine Tonspur/);
    expect(await listing(recordings)).toEqual(['Stumm.mp4', 'Szene 03 Ton.wav']);
  });

  it('meldet eine Aufnahme, die es nicht gibt', async () => {
    await expect(measureWordTimes(root, testConfig, path.join(recordings, 'fehlt.mp3'), {pythonDir})).rejects.toThrow(/gibt es nicht/);
  });

  it('weist bei fehlender Python-Umgebung auf die Einrichtung hin', async () => {
    await expect(measureWordTimes(root, testConfig, tone, {pythonDir: path.join(workDir, 'kein-python')})).rejects.toThrow(/setup/);
  });
});

describe('saveWordTimes', () => {
  const transcript: Transcript = {
    version: 1,
    language: 'de',
    languageProbability: 0.98,
    durationSec: 2,
    model: 'base',
    computeType: 'int8',
    createdAt: '2026-12-17T15:00:00.000Z',
    timing: {modelLoadSec: 1, transcribeSec: 1, realtimeFactor: 2},
    words: [
      {index: 0, text: ' Erika', start: 0.3, end: 0.7, probability: 0.9},
      {index: 1, text: ' zeigt.', start: 0.75, end: 1.2, probability: 0.9},
    ],
    sentences: [],
    segments: [],
  };

  it('schreibt die Wortzeiten mit Größe und Prüfsumme der Aufnahme nach analysis/wortzeiten/ und lässt die Aufnahme unverändert', async () => {
    const before = await fingerprintFile(tone);
    const saved = await saveWordTimes(root, tone, transcript);

    expect(saved.file).toBe(wordTimesPath(root, tone));
    expect(await listing(root)).toEqual(['analysis', 'analysis/wortzeiten', 'analysis/wortzeiten/szene-03-ton.woerter.json']);
    const written = wordTimesFileSchema.parse(JSON.parse(await fs.readFile(saved.file, 'utf8')));
    expect(written).toEqual(saved.wordTimes);
    expect(written.recording).toEqual({file: 'Szene 03 Ton.wav', sizeBytes: before.sizeBytes, sha256: before.sha256});
    expect(written.words.map((word) => word.text)).toEqual(['Erika', 'zeigt.']);
    expect(await fingerprintFile(tone)).toEqual(before);
    expect(await listing(recordings)).toEqual(['Stumm.mp4', 'Szene 03 Ton.wav']);
  });
});
