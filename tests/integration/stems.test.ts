import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {probeFile} from '../../src/services/ffmpeg/probe';
import {fingerprintFile} from '../../src/services/files';
import {mixSound, type SoundMixTrack} from '../../src/services/render/soundMix';
import {parsePeakDb, stemGainDb, writeStems} from '../../src/services/render/stems';

// Getrennte Tonspuren mit echtem FFmpeg, gemessen an Gleichwerten wie die Tonmischung (soundMix.test.ts).
const RATE = 48000;
let workDir: string;

async function constant(name: string, value: number, seconds: number): Promise<string> {
  const target = path.join(workDir, name);
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${value}|${value}':s=${RATE}:d=${seconds}`, '-c:a', 'pcm_f32le', target]);
  return target;
}

/** Linker Kanal einer Tondatei als Gleitkommawerte. */
async function readLeft(file: string): Promise<Float32Array> {
  const raw = `${file}.raw`;
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-f', 'f32le', '-c:a', 'pcm_f32le', raw]);
  const bytes = await fs.readFile(raw);
  const left = new Float32Array(bytes.length / 8);
  for (let index = 0; index < left.length; index++) left[index] = bytes.readFloatLE(index * 8);
  return left;
}

const track = (file: string, change: Partial<SoundMixTrack> = {}): SoundMixTrack => ({file, channels: 2, startSec: 0, fromSec: 0, durationSec: 1, gainDb: 0, fadeInSec: 0, fadeOutSec: 0, ...change});
const at = (seconds: number) => Math.round(seconds * RATE);

let quiet: string;
let half: string;

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio tonspuren ü-'));
  quiet = await constant('leise.wav', 0.1, 2);
  half = await constant('halb.wav', 0.5, 2);
});

afterAll(() => fs.rm(workDir, {recursive: true, force: true}));

async function target(name: string): Promise<string> {
  const dir = path.join(workDir, name);
  await fs.mkdir(dir);
  return dir;
}

describe('stemGainDb', () => {
  it('lässt Spuren unter der Vollaussteuerung, wie sie sind', () => {
    expect(stemGainDb([-6, -20])).toBe(0);
    expect(stemGainDb([-Infinity])).toBe(0);
    expect(stemGainDb([])).toBe(0);
  });

  it('senkt alle Spuren nach der lautesten ab, in ganzen dB', () => {
    expect(stemGainDb([-6, 1.2])).toBe(-2);
    expect(stemGainDb([0])).toBe(-1);
  });
});

describe('parsePeakDb', () => {
  it('liest Zahl und Stille und meldet einen fehlenden Messwert', () => {
    expect(parsePeakDb('[Parsed_astats_0] Peak level dB: 3.521825\n')).toBeCloseTo(3.52, 2);
    expect(parsePeakDb('[Parsed_astats_0] Peak level dB: -inf\n')).toBe(-Infinity);
    expect(() => parsePeakDb('nichts')).toThrow(/keinen Messwert/);
  });
});

describe('writeStems', () => {
  it('schreibt je Gruppe eine verlustfreie Datei in der Länge des Films, deren Summe die Mischung ist', async () => {
    const dir = await target('drei');
    const groups = {stimme: [track(half)], klaenge: [track(quiet, {startSec: 0.5})], musik: [track(quiet, {durationSec: 2, gainDb: -6})]};
    const stems = await writeStems({ffmpeg: 'ffmpeg', durationSec: 3, groups, dir});
    expect(stems.gainDb).toBe(0);
    expect(stems.files.map(({name}) => name)).toEqual(['stimme', 'klaenge', 'musik']);

    const whole = path.join(dir, 'mischung.wav');
    await mixSound('ffmpeg', {base: null, durationSec: 3, clipGains: [], tracks: Object.values(groups).flat(), output: whole, draft: false});
    const mix = await readLeft(whole);
    const parts = await Promise.all(stems.files.map(({file}) => readLeft(file)));
    for (const part of parts) expect(part.length).toBe(at(3));
    let largest = 0;
    for (let index = 0; index < mix.length; index++) largest = Math.max(largest, Math.abs(parts[0][index] + parts[1][index] + parts[2][index] - mix[index]));
    expect(largest).toBeLessThan(1e-6);
    // Jede Gruppe steht nur in ihrer Datei.
    expect(parts[0][at(0.25)]).toBeCloseTo(0.5, 4);
    expect(parts[1][at(0.25)]).toBe(0);
    expect(parts[1][at(1)]).toBeCloseTo(0.1, 4);

    const {streams} = (await probeFile(stems.files[0].file)).raw as {streams: Record<string, unknown>[]};
    expect(streams[0]).toMatchObject({codec_name: 'flac', sample_rate: '48000', channels: 2, bits_per_raw_sample: '24'});
    const {sizeBytes, sha256} = await fingerprintFile(stems.files[0].file);
    expect(stems.files[0]).toMatchObject({sizeBytes, sha256});
  });

  it('lässt leere Gruppen weg', async () => {
    const stems = await writeStems({ffmpeg: 'ffmpeg', durationSec: 1, groups: {stimme: [], klaenge: [track(quiet)], musik: []}, dir: await target('eine')});
    expect(stems.files.map(({name}) => name)).toEqual(['klaenge']);
  });

  it('senkt alle Spuren gemeinsam ab, wenn eine über die Vollaussteuerung reicht', async () => {
    // 0,5 um 12 dB angehoben ist 1,99, also 6 dB über Vollaussteuerung: FLAC schnitte ab.
    const stems = await writeStems({ffmpeg: 'ffmpeg', durationSec: 1, groups: {stimme: [track(half, {gainDb: 12})], klaenge: [track(quiet)], musik: []}, dir: await target('laut')});
    expect(stems.gainDb).toBe(-7);
    const factor = 10 ** (stems.gainDb / 20);
    expect((await readLeft(stems.files[0].file))[at(0.5)]).toBeCloseTo(0.5 * 10 ** (12 / 20) * factor, 3);
    expect((await readLeft(stems.files[1].file))[at(0.5)]).toBeCloseTo(0.1 * factor, 3);
  });
});
