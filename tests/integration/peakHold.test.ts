import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {fingerprintFile} from '../../src/services/files';
import {buildMeasureArgs, loudnormFilter, parseLoudnormReport, type LoudnessMeasurement} from '../../src/services/render/loudness';
import {holdPeaks, linearBlockedBy} from '../../src/services/render/peakHold';

// Die Vorstufe der Lautheit mit echtem FFmpeg. Rauschen hat hohe Spitzen bei wenig Lautheit: genau die Mischung,
// bei der loudnorm von selbst gleitend statt gleichmäßig anpasst und damit leise Stellen anhebt und laute absenkt.
const RATE = 48000;
const target = {targetLufs: -14, truePeakDb: -1, rangeLu: 11};
/** Drei Abschnitte von je 6 s. Gemessen wird in ihrer Mitte. */
const SECTIONS: [number, number][] = [[0.5, 5.5], [6.5, 11.5], [12.5, 17.5]];

let workDir: string;
const file = (name: string) => path.join(workDir, name);

const noise = (db: number, seed: number) => `anoisesrc=color=pink:amplitude=1:duration=6:sample_rate=${RATE}:seed=${seed},volume=${db}dB`;

/** Schreibt eine Mischung in 32 Bit Gleitkomma, wie `mixSound` sie liefert: Sie darf über die Vollaussteuerung gehen. */
async function mix(name: string, graph: string): Promise<string> {
  const output = file(name);
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', graph, '-c:a', 'pcm_f32le', '-ar', String(RATE), '-ac', '2', output]);
  return output;
}

/** Drei Abschnitte Rauschen hintereinander, jeder mit seinem Pegel. */
const steps = (name: string, levels: [number, number, number], seed: number) =>
  mix(name, `${levels.map((db, index) => `${noise(db, seed + index)}[s${index}]`).join(';')};[s0][s1][s2]concat=n=3:v=0:a=1,aformat=channel_layouts=stereo`);

async function measure(audio: string): Promise<LoudnessMeasurement> {
  return parseLoudnormReport((await run('ffmpeg', buildMeasureArgs(audio, target))).stderr)!;
}

/** Wendet die Lautheit an, wie der Export es tut, und liefert, was loudnorm dazu meldet. */
async function apply(audio: string, output: string, filter: string | null, measurement: LoudnessMeasurement): Promise<LoudnessMeasurement> {
  const chain = [filter, loudnormFilter(target, measurement)].filter((part) => part !== null).join(',');
  const result = await run('ffmpeg', ['-hide_banner', '-nostdin', '-nostats', '-y', '-i', audio, '-af', chain, '-c:a', 'pcm_f32le', '-ar', String(RATE), output]);
  return parseLoudnormReport(result.stderr)!;
}

async function readMono(wav: string): Promise<Float32Array> {
  const raw = `${wav}.raw`;
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-ac', '1', '-f', 'f32le', '-c:a', 'pcm_f32le', raw]);
  const bytes = await fs.readFile(raw);
  await fs.rm(raw, {force: true});
  const samples = new Float32Array(bytes.length / 4);
  for (let index = 0; index < samples.length; index++) samples[index] = bytes.readFloatLE(index * 4);
  return samples;
}

function levelDb(samples: Float32Array, [fromSec, toSec]: [number, number]): number {
  let sum = 0;
  const from = Math.round(fromSec * RATE);
  const to = Math.round(toSec * RATE);
  for (let index = from; index < to; index++) sum += samples[index] * samples[index];
  return 10 * Math.log10(sum / (to - from));
}

/** Um wie viel dB sich jeder Abschnitt geändert hat. Gleichmäßig angepasst sind alle drei Werte gleich. */
async function changes(before: string, after: string): Promise<{values: number[]; spread: number; samples: number; samplesBefore: number}> {
  const [a, b] = await Promise.all([readMono(before), readMono(after)]);
  const values = SECTIONS.map((section) => levelDb(b, section) - levelDb(a, section));
  return {values, spread: Math.max(...values) - Math.min(...values), samples: b.length, samplesBefore: a.length};
}

let loud: string;
let quiet: string;
let calm: string;
let wide: string;
let bang: string;

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio spitzen ü-'));
  // Laut mit hohen Spitzen: muss leiser werden, die Spitzen lägen danach aber noch über der Grenze.
  loud = await steps('laut.wav', [6, 2, -2], 1);
  // Leise mit hohen Spitzen: muss 18 dB lauter werden.
  quiet = await steps('leise.wav', [-14, -18, -22], 4);
  // Spitzen niedrig genug: loudnorm passt von selbst gleichmäßig an.
  calm = await mix(
    'ruhig.wav',
    `sine=frequency=440:sample_rate=${RATE}:duration=18,volume=9dB[t];${noise(-6, 7)},apad=whole_dur=18[n];[t][n]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,aformat=channel_layouts=stereo`,
  );
  // Abschnitte, die 12 LU auseinander liegen: mehr als die zulässige Lautheitsspanne.
  wide = await steps('weit.wav', [6, 0, -6], 1);
  // Ton und Rauschen mit einem Knall von 0,3 s weit über der Vollaussteuerung. Der Knall trägt selbst zur Lautheit bei:
  // Nimmt der Begrenzer ihn zurück, fehlen danach 0,6 LU, und es braucht einen zweiten Messlauf (gemessen: Spitze +3,1 dBTP, zwei Läufe).
  bang = await mix(
    'knall.wav',
    `sine=frequency=440:sample_rate=${RATE}:duration=18,volume=6dB[t];${noise(3, 11)},apad=whole_dur=18[n];` +
      `aevalsrc='0.89*sin(2*PI*1000*t)':s=${RATE}:d=0.3,volume=6dB,adelay=${12 * RATE}S:all=1,apad=whole_dur=18[b];` +
      `[t][n][b]amix=inputs=3:duration=first:dropout_transition=0:normalize=0,aformat=channel_layouts=stereo`,
  );
}, 120_000);

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('loudnorm ohne Vorstufe', () => {
  it('passt eine Mischung mit hohen Spitzen gleitend an und verschiebt dabei die Abschnitte gegeneinander', async () => {
    const measurement = await measure(loud);
    expect(linearBlockedBy(measurement, target)).toBe('spitzen');
    const applied = await apply(loud, file('laut-gleitend.wav'), null, measurement);
    expect(applied.normalizationType).toBe('dynamic');
    // Gemessen: Der laute Abschnitt wird 3,1 dB leiser, der leise nur 0,7 dB.
    expect((await changes(loud, file('laut-gleitend.wav'))).spread).toBeGreaterThan(1.5);
  });
});

describe('holdPeaks', () => {
  it('hält die Spitzen einer lauten Mischung, sodass loudnorm alle Abschnitte gleich weit leiser macht', async () => {
    const measurement = await measure(loud);
    const held = await holdPeaks('ffmpeg', loud, target, measurement);

    expect(held.blockedBy).toBeNull();
    expect(held.filter).toMatch(/^volume=-\d+(\.\d+)?dB,aresample=192000,alimiter=/);
    expect(held.applied).toMatchObject({gainDb: expect.closeTo(-14 - measurement.inputI, 1), limitDb: -1.3});
    // Die höchste Spitze der Mischung lag nach dem Anpassen 0,4 dB über der Grenze des Begrenzers.
    expect(held.applied!.reductionDb).toBeGreaterThan(0.2);
    expect(held.applied!.reductionDb).toBeLessThan(0.8);

    const applied = await apply(loud, file('laut-gehalten.wav'), held.filter, held.measurement);
    expect(applied.normalizationType).toBe('linear');
    const change = await changes(loud, file('laut-gehalten.wav'));
    expect(change.spread).toBeLessThan(0.1);
    expect(change.samples).toBe(change.samplesBefore);

    const result = await measure(file('laut-gehalten.wav'));
    expect(result.inputI).toBeCloseTo(-14, 1);
    expect(result.inputTp).toBeLessThanOrEqual(-1);
  });

  it('hält die Spitzen einer leisen Mischung, sodass loudnorm alle Abschnitte gleich weit lauter macht', async () => {
    const measurement = await measure(quiet);
    expect(linearBlockedBy(measurement, target)).toBe('spitzen');
    const held = await holdPeaks('ffmpeg', quiet, target, measurement);
    expect(held.applied!.gainDb).toBeGreaterThan(17);

    const applied = await apply(quiet, file('leise-gehalten.wav'), held.filter, held.measurement);
    expect(applied.normalizationType).toBe('linear');
    expect((await changes(quiet, file('leise-gehalten.wav'))).spread).toBeLessThan(0.1);
    const result = await measure(file('leise-gehalten.wav'));
    expect(result.inputI).toBeCloseTo(-14, 1);
    expect(result.inputTp).toBeLessThanOrEqual(-1);
  });

  it('misst noch einmal, wenn der Begrenzer selbst Lautheit genommen hat', async () => {
    const measurement = await measure(bang);
    const held = await holdPeaks('ffmpeg', bang, target, measurement);
    expect(held.blockedBy).toBeNull();
    expect(held.applied!.passes).toBeGreaterThan(1);
    // Der Knall reichte nach dem Anpassen mehrere dB über die Grenze.
    expect(held.applied!.reductionDb).toBeGreaterThan(2);

    const applied = await apply(bang, file('knall-gehalten.wav'), held.filter, held.measurement);
    expect(applied.normalizationType).toBe('linear');
    // Der Ton vor und nach dem Knall ändert sich gleich weit. Der Abschnitt mit dem Knall selbst zählt nicht.
    const change = await changes(bang, file('knall-gehalten.wav'));
    expect(Math.abs(change.values[0] - change.values[1])).toBeLessThan(0.1);
    const result = await measure(file('knall-gehalten.wav'));
    expect(result.inputI).toBeCloseTo(-14, 1);
    expect(result.inputTp).toBeLessThanOrEqual(-1);
  });

  it('lässt eine Mischung in Ruhe, deren Spitzen niedrig genug liegen', async () => {
    const measurement = await measure(calm);
    const held = await holdPeaks('ffmpeg', calm, target, measurement);
    expect(held).toEqual({filter: null, measurement, blockedBy: null, applied: null});
    expect((await apply(calm, file('ruhig-angepasst.wav'), null, measurement)).normalizationType).toBe('linear');
  });

  it('kann nichts tun, wenn die Lautheitsspanne über der zulässigen liegt, und sagt das', async () => {
    const measurement = await measure(wide);
    expect(measurement.inputLra).toBeGreaterThan(target.rangeLu);
    const held = await holdPeaks('ffmpeg', wide, target, measurement);
    expect(held).toEqual({filter: null, measurement, blockedBy: 'spanne', applied: null});
  });

  it('liest die Mischung nur', async () => {
    const before = await fingerprintFile(loud);
    await holdPeaks('ffmpeg', loud, target, await measure(loud));
    expect(await fingerprintFile(loud)).toEqual(before);
  });
});
