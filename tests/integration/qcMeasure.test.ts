import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {measureFrames} from '../../src/services/qc/frameCheck';
import {grabFrame, type FrameSource} from '../../src/services/qc/frames';
import {detectPictureFaults, OUTPUT_FAULTS} from '../../src/services/qc/picture';
import {designSchema} from '../../src/shared/design';
import type {TalkingHeadProps} from '../../src/shared/renderProps';
import {createSectionClip, SECTION_COLORS} from '../render/helpers';

// Die Messwerkzeuge der Qualitätsprüfung an echten Dateien: Sie müssen auf das Bild genau lesen und auch das finden,
// was bis zum Ende der Datei reicht (FFmpeg meldet dort kein Ende des Abschnitts).
const SIZE = {width: 54, height: 96};

let workDir: string;
let sections: string;

/** Mittlere Farbe eines Messbildes. */
function mean(bytes: Buffer) {
  const sum = [0, 0, 0];
  for (let offset = 0; offset < bytes.length; offset += 3) {
    sum[0] += bytes[offset];
    sum[1] += bytes[offset + 1];
    sum[2] += bytes[offset + 2];
  }
  const pixels = bytes.length / 3;
  return {r: sum[0] / pixels, g: sum[1] / pixels, b: sum[2] / pixels};
}

const near = (actual: {r: number; g: number; b: number}, expected: {r: number; g: number; b: number}) =>
  Math.abs(actual.r - expected.r) < 24 && Math.abs(actual.g - expected.g) < 24 && Math.abs(actual.b - expected.b) < 24;

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio messen ü-'));
  sections = path.join(workDir, 'Abschnitte.mp4');
  // Rot, Grün, Blau, je eine Sekunde: Die Bilder 0 bis 29 sind rot, 30 bis 59 grün, 60 bis 89 blau.
  await createSectionClip(sections, 1);
}, 120_000);

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('grabFrame', () => {
  const grab = (frame: number) => grabFrame('ffmpeg', {file: sections, frame, fps: 30, size: SIZE, tempFile: path.join(workDir, `bild-${frame}.rgb`)});

  it('liest genau das verlangte Bild, auch direkt vor und nach einem Wechsel', async () => {
    const [red, green, blue] = SECTION_COLORS;
    expect(near(mean(await grab(0)), red)).toBe(true);
    expect(near(mean(await grab(29)), red)).toBe(true);
    expect(near(mean(await grab(30)), green)).toBe(true);
    expect(near(mean(await grab(59)), green)).toBe(true);
    expect(near(mean(await grab(60)), blue)).toBe(true);
    expect(near(mean(await grab(89)), blue)).toBe(true);
  });

  it('liest einen Ausschnitt statt des ganzen Bildes', async () => {
    const half = path.join(workDir, 'Hälften.mp4');
    await run('ffmpeg', [
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=0xc02020:s=540x1920:r=30:d=1',
      '-f', 'lavfi', '-i', 'color=c=0x2040c0:s=540x1920:r=30:d=1',
      '-filter_complex', '[0:v][1:v]hstack=inputs=2,format=yuv420p[v]', '-map', '[v]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      half,
    ]);
    const right = await grabFrame('ffmpeg', {file: half, frame: 10, fps: 30, size: SIZE, crop: {x: 540, y: 0, width: 540, height: 1920}, tempFile: path.join(workDir, 'rechts.rgb')});
    expect(near(mean(right), {r: 32, g: 64, b: 192})).toBe(true);
  });

  it('meldet verständlich, wenn es das Bild nicht gibt', async () => {
    await expect(grab(500)).rejects.toThrow(/Bild 500 ließ sich nicht aus .*Abschnitte\.mp4 lesen/);
  });
});

describe('measureFrames bei einer Montage', () => {
  const format = {width: 1080, height: 1920};
  const full = {scale: 1, focusX: 0.5, focusY: 0.5};
  let props: TalkingHeadProps;
  let tempDir: string;

  beforeAll(async () => {
    const design = designSchema.parse(JSON.parse(await fs.readFile(path.resolve(__dirname, '..', '..', 'config', 'design.json'), 'utf8')));
    props = {
      videoSrc: null,
      source: format,
      durationInFrames: 90,
      segments: [
        {fromFrame: 0, sourceFromFrame: 0, durationInFrames: 30},
        {fromFrame: 30, sourceFromFrame: 45, durationInFrames: 30},
        {fromFrame: 60, sourceFromFrame: 60, durationInFrames: 30},
      ],
      review: null,
      design,
      framing: {...full, zooms: []},
      captionPages: [],
      lowerThirds: [],
      textOverlays: [],
      logoFile: null,
    };
  });

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(workDir, 'messung-'));
  });

  // Das "fertige Video" ist hier der Clip selbst: rot, grün, blau. Dieselben Bilder ergibt eine Montage aus einem roten
  // Ausschnitt, einem Standbild des grünen Bildes 45 und dem Anfang des blauen Abschnitts in halbem Tempo.
  const clip = (change: Partial<FrameSource>): FrameSource => ({fromFrame: 0, sourceFromFrame: 0, durationInFrames: 30, working: sections, source: format, framing: full, ...change});
  const request = (clips: FrameSource[], controlFrames = 3) => ({
    ffmpeg: 'ffmpeg',
    output: sections,
    working: sections,
    props,
    clips,
    fps: 30,
    format,
    tempDir,
    controlFrames,
    maxCaptionPages: 4,
  });

  it('vergleicht Zeitlupe und Standbild mit dem Bild, das dort wirklich steht', async () => {
    const result = await measureFrames(
      request([clip({}), clip({fromFrame: 30, sourceFromFrame: 45, still: true}), clip({fromFrame: 60, sourceFromFrame: 60, speed: 0.5})]),
    );

    // Drei verteilte Kontrollbilder und an jedem Schnitt das Bild davor und danach.
    expect(result.frames.map((entry) => [entry.frame, entry.sourceFrame])).toEqual([
      [15, 15],
      [29, 29],
      [30, 45],
      [45, 45],
      [59, 45],
      [60, 60],
      [75, 67],
    ]);
    expect(result.frames.every((entry) => entry.background.changedShare === 0)).toBe(true);
    expect(result.effectFrames).toBe(0);
    expect(result.unverifiableProbes).toBe(0);
  });

  it('lässt Bilder aus, an denen ein Effekt das Bild verändert, und zählt sie', async () => {
    // Ein Blitz von 0,5 bis 0,6 s trifft das Kontrollbild 15, eine Zoomfahrt ab dem Beginn des dritten Ausschnitts alles ab Bild 61.
    const result = await measureFrames(
      request([
        clip({effects: [{id: 'b', kind: 'blitz', startSec: 0.5, durationSec: 0.1, opacity: 0.85}]}),
        clip({fromFrame: 30, sourceFromFrame: 45, still: true}),
        clip({fromFrame: 60, sourceFromFrame: 60, speed: 0.5, effects: [{id: 'z', kind: 'zoomfahrt', startSec: 0, durationSec: 1, fromScale: 1, toScale: 1.2}]}),
      ]),
    );

    expect(result.frames.map((entry) => entry.frame)).toEqual([29, 30, 45, 59, 60]);
    expect(result.effectFrames).toBe(2);
  });

  it('scheitert mit dem Grund und hinterlässt keine laufenden Zugriffe, wenn ein Bild fehlt', async () => {
    // Das Standbild zeigt auf ein Bild hinter dem Ende des Clips. Die übrigen Bilder werden zur selben Zeit gelesen.
    const broken = request([clip({}), clip({fromFrame: 30, sourceFromFrame: 500, still: true}), clip({fromFrame: 60, sourceFromFrame: 60})], 12);

    await expect(measureFrames(broken)).rejects.toThrow(/Bild 500 ließ sich nicht aus .*Abschnitte\.mp4 lesen/);
    // Lesen noch Aufrufe in den Ordner, lässt er sich unter Windows nicht entfernen.
    await fs.rm(tempDir, {recursive: true});
  });
});

describe('detectPictureFaults', () => {
  it('findet in einem einfarbigen Clip das Standbild und nennt die Abschnitte bis zum Ende', async () => {
    const faults = await detectPictureFaults(sections, {blackMinSec: 0.5, freezeMinSec: 0.5, freezeNoise: 0.001}, 3);
    // Jeder der drei Abschnitte steht still, der letzte bis zum Ende der Datei.
    expect(faults.map((fault) => fault.kind)).toEqual(['standbild', 'standbild', 'standbild']);
    expect(faults[0].startSec).toBeCloseTo(0, 1);
    expect(faults[2].endSec).toBeCloseTo(3, 1);
  });

  it('findet Schwarzbild am Ende und lässt bewegtes Bild in Ruhe', async () => {
    const clip = path.join(workDir, 'Schwarz am Ende.mp4');
    await run('ffmpeg', [
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'gradients=s=540x960:r=30:d=3:c0=0x1e3c72:c1=0x2a9d8f:nb_colors=2:seed=7:speed=0.05',
      '-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='gte(t,2)'",
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
      clip,
    ]);
    const faults = await detectPictureFaults(clip, OUTPUT_FAULTS, 3);
    const black = faults.filter((fault) => fault.kind === 'schwarz');
    expect(black).toHaveLength(1);
    expect(black[0].startSec).toBeCloseTo(2, 1);
    expect(black[0].endSec).toBeCloseTo(3, 1);
    // Davor bewegt sich das Bild: kein Befund in den ersten zwei Sekunden.
    expect(faults.every((fault) => fault.startSec >= 1.9)).toBe(true);
  });
});
