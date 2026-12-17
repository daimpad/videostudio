import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {probeFile} from '../../src/services/ffmpeg/probe';
import {fingerprintFile} from '../../src/services/files';
import {DRAFT_LIMIT, mixSound, type SoundMixRequest, type SoundMixTrack} from '../../src/services/render/soundMix';

// Die Tonmischung der Montage mit echtem FFmpeg. Gemessen wird an Gleichwerten statt an Tönen:
// Eine Datei, die überall denselben Wert hat, zeigt an jedem einzelnen Abtastwert, ob Beginn, Pegel und Blende stimmen.
const RATE = 48000;

let workDir: string;
const file = (name: string) => path.join(workDir, name);

/** Schreibt eine Tondatei, die überall den Wert `expression` hat (ein Ausdruck von aevalsrc, t ist die Zeit). */
async function constant(name: string, expression: string, seconds: number, options: {mono?: boolean; rate?: number} = {}): Promise<string> {
  const target = file(name);
  const channels = options.mono ? `'${expression}'` : `'${expression}|${expression}'`;
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `aevalsrc=${channels}:s=${options.rate ?? RATE}:d=${seconds}`,
    '-c:a', 'pcm_s16le',
    target,
  ]);
  return target;
}

/** Linker und rechter Kanal einer WAV-Datei als Gleitkommawerte. */
async function readStereo(wav: string): Promise<{left: Float32Array; right: Float32Array}> {
  const raw = `${wav}.raw`;
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-f', 'f32le', '-c:a', 'pcm_f32le', raw]);
  const bytes = await fs.readFile(raw);
  await fs.rm(raw, {force: true});
  const frames = bytes.length / 8;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let index = 0; index < frames; index++) {
    left[index] = bytes.readFloatLE(index * 8);
    right[index] = bytes.readFloatLE(index * 8 + 4);
  }
  return {left, right};
}

const at = (seconds: number) => Math.round(seconds * RATE);

const track = (source: string, change: Partial<SoundMixTrack> = {}): SoundMixTrack => ({
  file: source,
  channels: 2,
  startSec: 0,
  fromSec: 0,
  durationSec: 0.5,
  gainDb: 0,
  fadeInSec: 0,
  fadeOutSec: 0,
  ...change,
});

let silence: string;
let half: string;
let steps: string;

async function mix(name: string, change: Partial<SoundMixRequest>): Promise<{left: Float32Array; right: Float32Array; output: string}> {
  const output = file(name);
  await mixSound('ffmpeg', {base: silence, durationSec: 3, clipGains: [], tracks: [], output, draft: false, ...change});
  return {...(await readStereo(output)), output};
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio tonmischung ü-'));
  silence = await constant('stille.wav', '0', 3);
  half = await constant('halb.wav', '0.5', 2);
  // Die erste Sekunde 0,25, danach 0,5: So zeigt sich, welcher Teil der Datei gespielt wird.
  steps = await constant('stufen.wav', 'if(lt(t,1),0.25,0.5)', 2);
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('mixSound: Musik und Geräusche', () => {
  it('legt eine Tonspur auf den Abtastwert genau an ihre Stelle und lässt das Video so lang, wie es ist', async () => {
    const {left, right} = await mix('stelle.wav', {tracks: [track(half, {startSec: 1.2345})]});

    const start = at(1.2345);
    expect(left).toHaveLength(3 * RATE);
    expect(left[start - 1]).toBe(0);
    expect(left[start]).toBeCloseTo(0.5, 3);
    expect(right[start]).toBeCloseTo(0.5, 3);
    expect(left[start + at(0.5) - 1]).toBeCloseTo(0.5, 3);
    expect(left[start + at(0.5)]).toBe(0);
  });

  it('spielt nur den gewählten Teil der Datei', async () => {
    const {left} = await mix('teil.wav', {tracks: [track(steps, {startSec: 1, fromSec: 0.75, durationSec: 0.5})]});

    expect(left[at(1) - 1]).toBe(0);
    expect(left[at(1)]).toBeCloseTo(0.25, 3);
    expect(left[at(1.25) - 1]).toBeCloseTo(0.25, 3);
    expect(left[at(1.25)]).toBeCloseTo(0.5, 3);
    expect(left[at(1.5) - 1]).toBeCloseTo(0.5, 3);
    expect(left[at(1.5)]).toBe(0);
  });

  it('blendet am Anfang ein und am Ende aus', async () => {
    const {left} = await mix('blenden.wav', {tracks: [track(half, {startSec: 1, durationSec: 1, fadeInSec: 0.2, fadeOutSec: 0.4})]});

    expect(left[at(1)]).toBeCloseTo(0, 3);
    expect(left[at(1.1)]).toBeCloseTo(0.25, 2);
    expect(left[at(1.2)]).toBeCloseTo(0.5, 2);
    expect(left[at(1.5)]).toBeCloseTo(0.5, 3);
    expect(left[at(1.8)]).toBeCloseTo(0.25, 2);
    expect(left[at(2) - 1]).toBeCloseTo(0, 2);
    expect(left[at(2)]).toBe(0);
  });

  it('stellt die Lautstärke in Dezibel ein und schneidet eine laute Summe nicht ab', async () => {
    const base = await constant('grund.wav', '0.6', 3);

    const {left} = await mix('laut.wav', {base, tracks: [track(half, {startSec: 1, gainDb: 6}), track(half, {startSec: 2, gainDb: -6})]});

    expect(left[at(0.5)]).toBeCloseTo(0.6, 3);
    // 0,6 + 0,5 · 1,995 liegt über der Vollaussteuerung. In 32 Bit Gleitkomma bleibt der Wert erhalten, die Lautheit regelt danach.
    expect(left[at(1.25)]).toBeCloseTo(0.6 + 0.5 * 10 ** (6 / 20), 3);
    expect(left[at(2.25)]).toBeCloseTo(0.6 + 0.5 * 10 ** (-6 / 20), 3);
    expect((await probeFile(file('laut.wav'))).info.audio).toMatchObject({codec: 'pcm_f32le', sampleRate: RATE, channels: 2});
  });

  it('mischt mehrere Spuren übereinander, ohne dass eine die andere leiser macht', async () => {
    const quarter = await constant('viertel.wav', '0.25', 2);

    const {left} = await mix('mehrere.wav', {tracks: [track(half, {startSec: 1, durationSec: 1}), track(quarter, {startSec: 1.5, durationSec: 1})]});

    expect(left[at(1.25)]).toBeCloseTo(0.5, 3);
    expect(left[at(1.75)]).toBeCloseTo(0.75, 3);
    expect(left[at(2.25)]).toBeCloseTo(0.25, 3);
  });

  it('gibt eine Mono-Datei mit anderer Abtastrate in voller Lautstärke auf beide Kanäle', async () => {
    const mono = await constant('mono.wav', '0.25', 1, {mono: true, rate: 44100});

    const {left, right} = await mix('mono-gemischt.wav', {tracks: [track(mono, {channels: 1, startSec: 1, durationSec: 1})]});

    expect(left[at(1.5)]).toBeCloseTo(0.25, 3);
    expect(right[at(1.5)]).toBeCloseTo(0.25, 3);
    expect(left).toHaveLength(3 * RATE);
  });

  it('verlängert das Video nicht, wenn eine Tonspur über das Ende hinausreicht', async () => {
    const {left} = await mix('ende.wav', {tracks: [track(half, {startSec: 2.8, durationSec: 0.5})]});

    expect(left).toHaveLength(3 * RATE);
    expect(left[left.length - 1]).toBeCloseTo(0.5, 3);
  });

  it('nimmt Stille in der Länge des Videos als Grundlage, wenn kein Clip Ton hat', async () => {
    const {left} = await mix('ohne-grund.wav', {base: null, durationSec: 2.5, tracks: [track(half, {startSec: 1})]});

    expect(left).toHaveLength(2.5 * RATE);
    expect(left[at(1) - 1]).toBe(0);
    expect(left[at(1.25)]).toBeCloseTo(0.5, 3);
  });

  it('kommt mit sehr vielen Tonspuren zurecht', async () => {
    const tracks = Array.from({length: 70}, (_, index) => track(half, {startSec: index * 0.04, durationSec: 0.02, gainDb: -20}));

    const {left} = await mix('viele.wav', {tracks});

    expect(left[at(0.01)]).toBeCloseTo(0.05, 3);
    expect(left[at(0.03)]).toBe(0);
    expect(left[at(69 * 0.04 + 0.01)]).toBeCloseTo(0.05, 3);
    expect((await fs.readdir(workDir)).filter((name) => name.includes('filter'))).toEqual([]);
  });
});

describe('mixSound: Lautstärke des Originaltons', () => {
  it('gilt je Ausschnitt ab dessen erstem Abtastwert', async () => {
    const base = await constant('original.wav', '0.5', 3);

    const {left, right} = await mix('ausschnitte.wav', {
      base,
      clipGains: [
        {startSec: 0, gainDb: -6},
        {startSec: 1.5, gainDb: 0},
        {startSec: 2.5, gainDb: 6},
      ],
    });

    const quiet = 0.5 * 10 ** (-6 / 20);
    expect(left[at(0.5)]).toBeCloseTo(quiet, 3);
    expect(left[at(1.5) - 1]).toBeCloseTo(quiet, 3);
    expect(left[at(1.5)]).toBeCloseTo(0.5, 3);
    expect(right[at(2)]).toBeCloseTo(0.5, 3);
    expect(left[at(2.75)]).toBeCloseTo(0.5 * 10 ** (6 / 20), 3);
    expect(left).toHaveLength(3 * RATE);
  });

  it('lässt Musik unberührt, wenn der Originalton leiser gestellt wird', async () => {
    const base = await constant('original-leise.wav', '0.5', 3);

    const {left} = await mix('nur-original.wav', {base, clipGains: [{startSec: 0, gainDb: -60}], tracks: [track(half, {startSec: 1})]});

    expect(left[at(0.5)]).toBeCloseTo(0.0005, 3);
    expect(left[at(1.25)]).toBeCloseTo(0.5005, 3);
  });
});

/** Pegel eines einzelnen Tons (Amplitude) in einem Ausschnitt. */
function toneLevel(samples: Float32Array, fromSec: number, toSec: number, frequency: number): number {
  let real = 0;
  let imaginary = 0;
  for (let index = at(fromSec); index < at(toSec); index++) {
    const phase = (2 * Math.PI * frequency * index) / RATE;
    real += samples[index] * Math.cos(phase);
    imaginary += samples[index] * Math.sin(phase);
  }
  return (2 * Math.hypot(real, imaginary)) / (at(toSec) - at(fromSec));
}

describe('mixSound: Entwurf', () => {
  it('nimmt eine Mischung über der Vollaussteuerung sauber zurück, statt sie abzuschneiden', async () => {
    // Ein Ton mit Amplitude 0,8, um 6 dB angehoben: 1,6. In 16 Bit passt höchstens 1.
    const loud = await constant('ton-laut.wav', '0.8*sin(2*PI*1000*t)', 3);

    const {left, output} = await mix('entwurf-laut.wav', {base: loud, draft: true, clipGains: [{startSec: 0, gainDb: 6}]});

    expect(left).toHaveLength(3 * RATE);
    let peak = 0;
    for (const value of left) peak = Math.max(peak, Math.abs(value));
    expect(peak).toBeLessThanOrEqual(DRAFT_LIMIT);
    // Abgeschnitten hätte der Ton einen deutlichen Oberton bei 3 kHz (gemessen: 17 % des Grundtons). Begrenzt bleibt er rein.
    expect(toneLevel(left, 1, 2, 1000)).toBeCloseTo(1, 1);
    expect(toneLevel(left, 1, 2, 3000) / toneLevel(left, 1, 2, 1000)).toBeLessThan(0.01);
    expect((await probeFile(output)).info.audio).toMatchObject({codec: 'pcm_f32le', sampleRate: RATE, channels: 2});
  });

  it('bleibt Ton in voller Länge, auch wenn die Mischung mit einem gleichmäßigen Ton beginnt', async () => {
    // FFmpeg prüft eine 16-Bit-WAV-Datei darauf, ob in ihr S/PDIF-Daten stecken. Ein Sinuston ab dem ersten Abtastwert
    // wiederholt sich alle 48 Werte und kann so aussehen: Gelesen wurde die Mischung dann als MPEG-Ton mit 32 kHz und
    // war beim Kodieren nur noch 3,6 statt 9 s lang (gemessen mit FFmpeg 6.1 am Klang einer Rahmenkarte).
    const tone = file('sinus-am-anfang.wav');
    await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=0.6:sample_rate=48000', '-ac', '2', tone]);

    const {left, output} = await mix('entwurf-sinus.wav', {base: null, durationSec: 9, draft: true, tracks: [track(tone, {durationSec: 0.6, gainDb: 0.32})]});

    expect((await probeFile(output)).info.audio).toMatchObject({sampleRate: RATE, channels: 2});
    expect(left).toHaveLength(9 * RATE);
    expect(toneLevel(left, 0.1, 0.5, 1000)).toBeGreaterThan(0.05);
  });

  it('lässt den Originalton bis zur Vollaussteuerung, wie er ist', async () => {
    const full = await constant('ton-voll.wav', '0.999*sin(2*PI*1000*t)', 3);

    const {left} = await mix('entwurf-voll.wav', {base: full, draft: true, tracks: [track(half, {startSec: 2.9, durationSec: 0.05, gainDb: -60})]});

    expect(toneLevel(left, 1, 2, 1000)).toBeCloseTo(0.999, 3);
  });

  it('lässt eine Mischung unter der Grenze, wie sie ist', async () => {
    const {left} = await mix('entwurf-leise.wav', {draft: true, tracks: [track(half, {startSec: 1, durationSec: 1})]});

    expect(left[at(0.5)]).toBeCloseTo(0, 3);
    expect(left[at(1) - 1]).toBeCloseTo(0, 3);
    expect(left[at(1.5)]).toBeCloseTo(0.5, 3);
  });
});

describe('mixSound: Umgang mit Dateien', () => {
  it('liest Originalton und Tondateien nur', async () => {
    const before = await Promise.all([silence, half].map((source) => fingerprintFile(source)));

    await mix('nur-lesen.wav', {tracks: [track(half, {startSec: 1})]});

    expect(await Promise.all([silence, half].map((source) => fingerprintFile(source)))).toEqual(before);
  });

  it('hinterlässt keine halbe Datei, wenn eine Tondatei fehlt', async () => {
    const output = file('fehlt-ergebnis.wav');

    await expect(mixSound('ffmpeg', {base: silence, durationSec: 3, clipGains: [], tracks: [track(file('gibt-es-nicht.wav'))], output, draft: false})).rejects.toThrow();

    await expect(fs.access(output)).rejects.toThrow();
  });
});
