import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {detectQuietRanges} from '../../src/services/ffmpeg/silence';

// Echtes FFmpeg: ein Ton, der zwischen Sekunde 1 und 2 stumm ist.
let workDir: string;
let audio: string;

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio stille ü-'));
  audio = path.join(workDir, 'ton mit pause.wav');
  await run('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
    '-af', "volume=0:enable='between(t,1,2)'",
    audio,
  ]);
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('detectQuietRanges', () => {
  it('findet die stille Stelle im Ton', async () => {
    const ranges = await detectQuietRanges(audio, {thresholdDb: -30, minSec: 0.3}, 3);
    expect(ranges).toHaveLength(1);
    expect(ranges[0].startSec).toBeCloseTo(1, 1);
    expect(ranges[0].endSec).toBeCloseTo(2, 1);
  });

  it('findet in durchgehendem Ton keine Stille', async () => {
    expect(await detectQuietRanges(audio, {thresholdDb: -30, minSec: 1.5}, 3)).toEqual([]);
  });
});
