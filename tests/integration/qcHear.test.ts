import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {hearWords, SyncUnavailableError, type HearOptions} from '../../src/services/qc/sync';
import {testConfig} from '../testConfig';

// Echter Lauf durch Node -> Python -> faster-whisper mit dem kleinen Modell "base", ohne Netz.
// Das Testmaterial enthält nur einen Sinuston: Geprüft wird das Zusammenspiel, nicht die Erkennung.
const pythonDir = path.resolve(__dirname, '..', '..', 'python');
const CLIP_SECONDS = 2;

let workDir: string;
let clip: string;

async function hearOptions(model: string, folder: string): Promise<HearOptions> {
  const tempDir = path.join(workDir, folder);
  await fs.mkdir(tempDir);
  return {ffmpeg: testConfig.tools.ffmpeg, pythonDir, whisper: testConfig.whisper, model, tempDir};
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio hören ü-'));
  clip = path.join(workDir, 'Fertiges Video.mp4');
  await run(testConfig.tools.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', String(CLIP_SECONDS),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    clip,
  ]);
}, 60_000);

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('hearWords', () => {
  it('hört ein fertiges Video mit dem Prüfmodell ab und schreibt dabei nur in den Zwischenordner', async () => {
    const before = await fs.stat(clip);
    const words = await hearWords(clip, await hearOptions(testConfig.qc.sync.model, 'zwischen a'));

    expect(Array.isArray(words)).toBe(true);
    for (const word of words) {
      expect(typeof word.text).toBe('string');
      expect(word.startSec).toBeGreaterThanOrEqual(0);
      expect(word.startSec).toBeLessThanOrEqual(CLIP_SECONDS + 0.5);
    }
    expect((await fs.readdir(workDir)).sort()).toEqual(['Fertiges Video.mp4', 'zwischen a']);
    const after = await fs.stat(clip);
    expect({size: after.size, mtimeMs: after.mtimeMs}).toEqual({size: before.size, mtimeMs: before.mtimeMs});
  }, 120_000);

  it('meldet ein Prüfmodell, das nicht auf dem Rechner liegt, mit dem Hinweis auf die Einrichtung, statt es zu laden', async () => {
    // Die Kennung hat die Form eines Modells im Netz. Ohne Netzzugriff kann es nur im lokalen Speicher gesucht werden.
    const missing = hearWords(clip, await hearOptions('niemand/dieses-modell-gibt-es-nicht', 'zwischen b'));
    await expect(missing).rejects.toBeInstanceOf(SyncUnavailableError);
    await expect(missing).rejects.toThrow(/liegt noch nicht auf diesem Rechner.*setup\.ps1/);
  }, 120_000);
});
