import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {applyCutFades, cutFadeFilter, MAX_INLINE_FILTER_CHARS} from '../../src/services/render/cutFades';

// Tonblenden mit echtem FFmpeg, nachgemessen an den einzelnen Abtastwerten.
const RATE = 48000;
let dir: string;

/** Gleichbleibender Pegel auf beiden Kanälen: Jede Abweichung im Ergebnis stammt von der Blende. */
async function createTone(file: string, seconds: number): Promise<void> {
  await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=0.5|0.5:s=${RATE}:d=${seconds}`, '-c:a', 'pcm_s16le', file]);
}

/** Linker und rechter Kanal als Abtastwerte. */
async function readSamples(file: string): Promise<{left: Int16Array; right: Int16Array}> {
  const raw = `${file}.raw`;
  await run('ffmpeg', ['-y', '-v', 'error', '-i', file, '-f', 's16le', '-c:a', 'pcm_s16le', raw]);
  const bytes = await fs.readFile(raw);
  await fs.rm(raw, {force: true});
  const frames = bytes.length / 4;
  const left = new Int16Array(frames);
  const right = new Int16Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    left[frame] = bytes.readInt16LE(frame * 4);
    right[frame] = bytes.readInt16LE(frame * 4 + 2);
  }
  return {left, right};
}

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio blenden ü-'));
});

afterAll(async () => {
  await fs.rm(dir, {recursive: true, force: true});
});

describe('applyCutFades', () => {
  it('blendet genau an den Schnittstellen aus und ein und lässt alles andere unverändert', async () => {
    const input = path.join(dir, 'ton.wav');
    const output = path.join(dir, 'ton-blenden.wav');
    await createTone(input, 3);
    const fadeSec = 0.01;
    const fadeSamples = fadeSec * RATE;

    expect(await applyCutFades('ffmpeg', {input, output, points: [1, 2], fadeSec})).toBe(true);

    const before = await readSamples(input);
    const after = await readSamples(output);
    expect(after.left).toHaveLength(before.left.length);
    expect(after.left).toHaveLength(3 * RATE);
    const full = before.left[0];
    expect(full).toBeGreaterThan(16000);

    for (const point of [1, 2]) {
      const at = point * RATE;
      expect(Math.abs(after.left[at])).toBeLessThanOrEqual(1);
      expect(Math.abs(after.right[at])).toBeLessThanOrEqual(1);
      // Auf halbem Weg der Blende liegt der halbe Pegel an, davor wie danach.
      expect(Math.abs(after.left[at - fadeSamples / 2] - full / 2)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.left[at + fadeSamples / 2] - full / 2)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.right[at + fadeSamples / 2] - full / 2)).toBeLessThanOrEqual(2);
    }

    let changedOutside = 0;
    for (let index = 0; index < after.left.length; index++) {
      const inFade = [1, 2].some((point) => Math.abs(index - point * RATE) < fadeSamples);
      if (!inFade && (after.left[index] !== before.left[index] || after.right[index] !== before.right[index])) changedOutside++;
    }
    expect(changedOutside).toBe(0);
  });

  it('schreibt nichts, wenn es keine Schnittstelle gibt', async () => {
    const input = path.join(dir, 'ton.wav');
    const output = path.join(dir, 'unnoetig.wav');
    expect(await applyCutFades('ffmpeg', {input, output, points: [], fadeSec: 0.01})).toBe(false);
    await expect(fs.access(output)).rejects.toThrow();
  });

  it('kommt auch mit sehr vielen Schnittstellen zurecht', async () => {
    const input = path.join(dir, 'lang.wav');
    const output = path.join(dir, 'lang-blenden.wav');
    await createTone(input, 41);
    const points = Array.from({length: 800}, (_, index) => (index + 1) * 0.05);
    const fadeSec = 0.005;
    // So viele Schnittstellen passen nicht mehr in eine Befehlszeile: Der Filter geht über eine Datei.
    expect(cutFadeFilter(points, fadeSec)!.length).toBeGreaterThan(MAX_INLINE_FILTER_CHARS);

    expect(await applyCutFades('ffmpeg', {input, output, points, fadeSec})).toBe(true);

    const before = await readSamples(input);
    const after = await readSamples(output);
    expect(after.left).toHaveLength(before.left.length);
    for (const position of [0, 399, 799]) {
      const at = Math.round(points[position] * RATE);
      expect(Math.abs(after.left[at])).toBeLessThanOrEqual(2);
      // Mitten zwischen zwei Schnittstellen ist der Ton unverändert.
      expect(after.left[at + 0.025 * RATE]).toBe(before.left[at + 0.025 * RATE]);
    }
    // Hinter der letzten Schnittstelle bleibt der Ton stehen.
    expect(after.left[40.5 * RATE]).toBe(before.left[40.5 * RATE]);
    expect(await fs.readdir(dir)).not.toContain('lang-blenden.wav.filter.txt');
  });
});
