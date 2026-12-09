import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {fingerprintFile, writeJsonAtomic, type FileFingerprint} from '../../src/services/files';
import {importMaterial} from '../../src/services/montage/material';
import {approveMontageProject, createMontageProject} from '../../src/services/montage/montage';
import {prepareMontage} from '../../src/services/montage/prepareMontage';
import {renderMontage} from '../../src/services/montage/renderMontage';
import {projectPaths, type ProjectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import {renderComposition} from '../../src/services/render/renderCore';
import type {RenderProjectResult} from '../../src/services/render/renderProject';
import {exportReportSchema} from '../../src/shared/exportReport';
import {MONTAGE_COMPOSITION_ID} from '../../src/shared/format';
import {montagePropsSchema} from '../../src/shared/montageProps';
import type {QcCheckId, QcReport} from '../../src/shared/qc';
import type {Transcript} from '../../src/shared/transcript';
import {testConfig} from '../testConfig';
import {
  average,
  createSectionClip,
  createTestClip,
  extractFrame,
  isBluish,
  isDark,
  isGreenish,
  isReddish,
  isWhite,
  readMonoSamples,
  readRegion,
  rms,
  toneLevel,
  type Pixel,
  type Region,
} from './helpers';

// Zeitlupe, Standbild, Effekte, Bilder und Schlagzeilen-Untertitel von der Schnittliste bis zum Video, mit echtem Werkzeug.
// Zwei Clips: "farben" hat drei Abschnitte von je 2 s (rot, grün, blau), "halb" ist links rot und rechts blau.
// "halb" klingt durchgehend mit 440 Hz, "farben" in seinem roten Abschnitt mit 440 Hz und danach mit 660 Hz:
// So lässt sich am Ton ablesen, welche Stelle der Arbeitskopie gerade zu hören ist.
// Die Schnittliste, mit den Bildern im fertigen Video (30 pro Sekunde):
//   z1    0 bis  89  farben 1,5 bis 3,0 s in halbem Tempo, 12 dB leiser: 30 Bilder rot, dann grün. Ab Bild 81 „Weg“
//   s1   90 bis 149  Standbild von farben bei 4,5 s (blau), 2 s lang, ohne Ton
//   e1  150 bis 209  halb 0 bis 2 s mit allen Effekten nacheinander
//   e2  210 bis 269  halb 2 bis 4 s mit Zoomfahrt und drei Bildern
//   u1  270 bis 329  farben 4 bis 6 s (blau): „Bis bald.“, darüber die ganze Zeit ein Bild
//   u2  330 bis 389  farben 0 bis 2 s (rot): „Hallo Welt.“
const repoRoot = path.resolve(__dirname, '..', '..');
const TOTAL_FRAMES = 390;
const APPROVED_AT = '2026-12-08T17:00:00.000Z';
const TONE = 440;
const LATER_TONE = 660;

/** Freie Bildflächen ohne Einblendungen, in voller Auflösung. */
const LEFT_AREA: Region = {x: 100, y: 600, width: 200, height: 200};
const RIGHT_AREA: Region = {x: 780, y: 600, width: 200, height: 200};
/** Rechts der Bildmitte: im Clip "halb" blau, solange nichts vergrößert ist. */
const RIGHT_OF_MIDDLE: Region = {x: 620, y: 600, width: 80, height: 200};
/** Um die Bildmitte: Hier stoßen im Clip "halb" Rot und Blau aneinander. */
const MIDDLE_BAND: Region = {x: 512, y: 600, width: 56, height: 200};
/** Die Ecke unten rechts, fern von Logo und Kennzeichnung. */
const CORNER: Region = {x: 1040, y: 1880, width: 40, height: 40};
/** Dort stehen die Untertitel (64 % der Bildhöhe). */
const CAPTION_AREA: Region = {x: 140, y: 1140, width: 800, height: 180};

const half = (region: Region): Region => ({x: region.x / 2, y: region.y / 2, width: region.width / 2, height: region.height / 2});

const transcript: Transcript = {
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 6,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-08T09:00:00.000Z',
  timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
  words: [
    {index: 0, start: 0.2, end: 0.9, text: 'Hallo', probability: 1},
    {index: 1, start: 0.9, end: 1.3, text: 'Welt.', probability: 1},
    {index: 2, start: 2.85, end: 3.0, text: 'Weg', probability: 1},
    {index: 3, start: 3.0, end: 3.6, text: 'damit.', probability: 1},
    {index: 4, start: 4.5, end: 5.0, text: 'Bis', probability: 1},
    {index: 5, start: 5.0, end: 5.5, text: 'bald.', probability: 1},
  ],
  sentences: [
    {id: 1, start: 0.2, end: 1.3, text: 'Hallo Welt.', firstWord: 0, lastWord: 1},
    {id: 2, start: 2.85, end: 3.6, text: 'Weg damit.', firstWord: 2, lastWord: 3},
    {id: 3, start: 4.5, end: 5.5, text: 'Bis bald.', firstWord: 4, lastWord: 5},
  ],
  segments: [],
};

const MARK = 'Marke ü.png';
const SOLID = 'voll.png';

const list = {
  clips: [
    {id: 'z1', project: 'farben', startSec: 1.5, endSec: 3, speed: 0.5, gainDb: -12, note: 'Zeitlupe'},
    {id: 's1', project: 'farben', freezeAtSec: 4.5, durationSec: 2, note: 'Standbild'},
    {id: 'e1', project: 'halb', startSec: 0, endSec: 2, note: 'Effekte'},
    {id: 'e2', project: 'halb', startSec: 2, endSec: 4, note: 'Bilder'},
    {id: 'u1', project: 'farben', startSec: 4, endSec: 6, note: 'Bis bald.'},
    {id: 'u2', project: 'farben', startSec: 0, endSec: 2, note: 'Hallo Welt.'},
  ],
  effects: [
    {id: 'sw', kind: 'schwarzweiss', clip: 'e1', offsetSec: 0, durationSec: 0.4},
    {id: 'fk', kind: 'farbkraft', clip: 'e1', offsetSec: 0.4, durationSec: 0.3, brightness: 0.5},
    {id: 'bl', kind: 'blitz', clip: 'e1', offsetSec: 0.8, durationSec: 0.1, opacity: 1},
    {id: 'fv', kind: 'farbversatz', clip: 'e1', offsetSec: 1, durationSec: 0.2, shiftPx: 40},
    {id: 'zs', kind: 'zoom-schlag', clip: 'e1', offsetSec: 1.3, durationSec: 0.4, strength: 0.5, originX: 0},
    {id: 'vg', kind: 'vignette', clip: 'e1', offsetSec: 1.7, strength: 0.8},
    // Die Fahrt vergrößert um den Punkt 270 / 960: Die Grenze zwischen Rot und Blau wandert von 540 nach 810 und bleibt dort.
    {id: 'zf', kind: 'zoomfahrt', clip: 'e2', offsetSec: 0, durationSec: 1, fromScale: 1, toScale: 2, originX: 0.25},
    // Eine Vignette bis ins Schwarze, während das Bild zweifach vergrößert ist: drei Bilder lang, 263 bis 265.
    {id: 'vz', kind: 'vignette', clip: 'e2', offsetSec: 1.75, durationSec: 0.1, strength: 1},
  ],
  images: [
    // Linke Hälfte durchsichtig, rechte grün. Im Video 400 × 200, von 340 bis 740 und von 200 bis 400.
    {id: 'b1', clip: 'e2', offsetSec: 0.5, durationSec: 1, file: MARK, width: 400, centerX: 540, centerY: 300, motion: 'keine'},
    // Sitzt auf dem Punkt, um den gezoomt wird, und macht den Zoom mit: aus 200 × 100 werden 400 × 200.
    {id: 'b2', clip: 'e2', offsetSec: 1, file: MARK, width: 200, centerX: 270, centerY: 960, motion: 'keine', withZoom: true},
    // Fährt von links herein und hat einen weißen Rand. In Ruhe von 440 bis 640 und von 1400 bis 1600.
    {id: 'b3', clip: 'e2', offsetSec: 1.2, file: SOLID, width: 200, centerX: 540, centerY: 1500, motion: 'von-links', motionSec: 0.4, borderPx: 20},
    // Liegt auf einem Ausschnitt ohne Effekte: Dort vergleicht die Qualitätsprüfung das Bild und muss diese Fläche aussparen.
    {id: 'b4', clip: 'u1', file: MARK, width: 600, centerX: 540, centerY: 500, motion: 'keine'},
  ],
  captions: {style: 'schlagzeile', maxWords: 3, maxChars: 16, colors: ['#FFE600'], keywords: [{words: ['welt'], color: '#00E5FF'}]},
};

let workDir: string;
let root: string;
let slug: string;
let paths: ProjectPaths;
let untouched: {file: string; before: FileFingerprint}[];

async function region(video: string, frame: number, area: Region): Promise<Pixel[]> {
  const image = await extractFrame(video, frame, path.join(workDir, `bild-${path.basename(video)}-${frame}.png`));
  return readRegion(image, area);
}
const colorAt = async (video: string, frame: number, area: Region) => average(await region(video, frame, area));
const isGrey = (pixel: Pixel) => Math.max(pixel.r, pixel.g, pixel.b) - Math.min(pixel.r, pixel.g, pixel.b) < 12;
const isYellow = (pixel: Pixel) => pixel.r > 200 && pixel.g > 180 && pixel.b < 110;
const isCyan = (pixel: Pixel) => pixel.r < 100 && pixel.g > 180 && pixel.b > 200;

const still = (file: string, source: string) => run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', source, '-frames:v', '1', file]);

/** Ersetzt den Ton eines Clips: die ersten 2 s mit 440 Hz, die übrigen 4 s mit 660 Hz. Das Bild bleibt, wie es ist. */
async function withTwoTones(video: string, target: string): Promise<string> {
  await run('ffmpeg', [
    '-y', '-v', 'error',
    '-i', video,
    '-f', 'lavfi', '-i', `sine=frequency=${TONE}:sample_rate=48000:duration=2`,
    '-f', 'lavfi', '-i', `sine=frequency=${LATER_TONE}:sample_rate=48000:duration=4`,
    '-filter_complex', '[1:a][2:a]concat=n=2:v=0:a=1[a]',
    '-map', '0:v', '-map', '[a]',
    '-c:v', 'copy', '-c:a', 'aac', '-ac', '2',
    target,
  ]);
  return target;
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio montage effekte ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(path.join(root, 'config'), {recursive: true});
  await fs.copyFile(path.join(repoRoot, 'config', 'design.json'), path.join(root, 'config', 'design.json'));
  await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});

  const sourceDir = path.join(workDir, 'Quell Ordner ü');
  const plain = path.join(sourceDir, 'Drei Abschnitte, ein Ton.mp4');
  await createSectionClip(plain, 2);
  const sections = await withTwoTones(plain, path.join(sourceDir, 'Drei Abschnitte.mp4'));
  const halves = path.join(sourceDir, 'Zwei Hälften.mp4');
  await createTestClip(halves, 4);
  await importVideo(root, testConfig, {sourcePath: sections, name: 'Farben'});
  await importVideo(root, testConfig, {sourcePath: halves, name: 'Halb'});
  await writeJsonAtomic(projectPaths(root, 'farben').transcriptJson, transcript);

  // Ein Bild mit durchsichtiger linker Hälfte und eines ohne durchsichtige Stellen, beide im Grün des Testclips.
  const mark = path.join(sourceDir, MARK);
  const solid = path.join(sourceDir, SOLID);
  await still(mark, "color=c=0x20a030:s=200x100,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(X,100),0,255)'");
  await still(solid, 'color=c=0x20a030:s=100x100');

  slug = (await createMontageProject(root, 'Mit Effekten')).id;
  paths = projectPaths(root, slug);
  await importMaterial(root, testConfig, slug, mark);
  await importMaterial(root, testConfig, slug, solid);
  await writeJsonAtomic(paths.montageFile, {...JSON.parse(await fs.readFile(paths.montageFile, 'utf8')), ...list});

  const files = [projectPaths(root, 'farben').workingVideo, projectPaths(root, 'halb').workingVideo, mark, path.join(paths.materialDir, MARK), path.join(paths.materialDir, SOLID)];
  untouched = await Promise.all(files.map(async (file) => ({file, before: await fingerprintFile(file)})));
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('Entwurf einer Montage mit Zeitlupe, Standbild, Effekten und Bildern', () => {
  let draft: RenderProjectResult;
  let samples: Int16Array;
  const at = (frame: number, area: Region) => colorAt(draft.output, frame, half(area));

  beforeAll(async () => {
    draft = await renderMontage(root, testConfig, slug, {draft: true});
    samples = await readMonoSamples(draft.output);
  });

  it('hat die Länge der Schnittliste und besteht die Prüfung der Datei', () => {
    expect(draft.report.settings.durationInFrames).toBe(TOTAL_FRAMES);
    expect(draft.report.verification).toEqual({ok: true, problems: []});
    expect(draft.report.montage!.cutPointsSec).toEqual([3, 5, 7, 9, 11]);
    expect(draft.report.warnings.join('\n')).not.toContain('FEHLER');
  });

  it('spielt die Zeitlupe in halbem Tempo: Jedes Bild der Arbeitskopie steht zwei Bilder lang', async () => {
    // Die Arbeitskopie wechselt bei 2,0 s von Rot nach Grün, das ist ihr Bild 60. Die Zeitlupe beginnt bei Bild 45.
    expect(isReddish(await at(0, LEFT_AREA))).toBe(true);
    expect(isReddish(await at(29, LEFT_AREA))).toBe(true);
    expect(isGreenish(await at(30, LEFT_AREA))).toBe(true);
    expect(isGreenish(await at(89, LEFT_AREA))).toBe(true);
  });

  it('lässt den Originalton in der Zeitlupe verlangsamt mitlaufen: gleiche Tonhöhe, je Ausschnitt einstellbar', () => {
    const reference = toneLevel(samples, 5.2, 6.8, TONE);
    const quieter = 10 ** (-12 / 20);
    expect(reference).toBeGreaterThan(2000);
    // Die Arbeitskopie wechselt bei 2,0 s die Tonhöhe. In halbem Tempo ab 1,5 s ist das im Video bei 1,0 s,
    // in normalem Tempo wäre es schon bei 0,5 s. Der Ausschnitt ist über seine ganze gedehnte Länge 12 dB leiser.
    expect(toneLevel(samples, 0.6, 0.9, TONE) / reference).toBeCloseTo(quieter, 1);
    expect(toneLevel(samples, 0.6, 0.9, LATER_TONE) / reference).toBeLessThan(0.03);
    expect(toneLevel(samples, 1.2, 2.8, LATER_TONE) / reference).toBeCloseTo(quieter, 1);
    expect(toneLevel(samples, 1.2, 2.8, TONE) / reference).toBeLessThan(0.03);
    // Ohne Erhalt der Tonhöhe lägen beide Töne eine Oktave tiefer.
    expect(toneLevel(samples, 0.6, 0.9, TONE / 2) / reference).toBeLessThan(0.03);
    expect(toneLevel(samples, 1.2, 2.8, LATER_TONE / 2) / reference).toBeLessThan(0.03);
  });

  it('hält das Standbild zwei Sekunden lang und ohne Ton', async () => {
    expect(isBluish(await at(90, LEFT_AREA))).toBe(true);
    expect(isBluish(await at(149, RIGHT_AREA))).toBe(true);
    expect(rms(samples, 3.1, 4.9)).toBeLessThan(0.005 * rms(samples, 5.2, 6.8));
    // Davor und danach ist der Ton da.
    expect(rms(samples, 2.6, 2.9)).toBeGreaterThan(100);
    expect(rms(samples, 5.1, 5.4)).toBeGreaterThan(1000);
  });

  it('macht das Bild schwarzweiß und danach wieder farbig', async () => {
    const grey = await at(155, LEFT_AREA);
    expect(isGrey(grey)).toBe(true);
    expect(grey.r).toBeGreaterThan(40);
    expect(isGrey(await at(155, RIGHT_AREA))).toBe(true);
    expect(isReddish(await at(171, LEFT_AREA))).toBe(true);
  });

  it('stellt mit Farbkraft die Helligkeit ein', async () => {
    const dimmed = await at(166, LEFT_AREA);
    expect(dimmed.r).toBeGreaterThan(75);
    expect(dimmed.r).toBeLessThan(120);
    expect(dimmed.g).toBeLessThan(45);
  });

  it('blitzt weiß über das ganze Bild, drei Bilder lang', async () => {
    expect(isReddish(await at(173, LEFT_AREA))).toBe(true);
    expect(isWhite(await at(175, LEFT_AREA))).toBe(true);
    expect(isWhite(await at(175, RIGHT_AREA))).toBe(true);
    expect(isReddish(await at(177, LEFT_AREA))).toBe(true);
  });

  it('versetzt Rot nach links und Blau nach rechts: An der Farbgrenze bleibt ein dunkler Streifen', async () => {
    expect(isDark(await at(182, MIDDLE_BAND))).toBe(true);
    expect(isReddish(await at(182, LEFT_AREA))).toBe(true);
    expect(isBluish(await at(182, RIGHT_AREA))).toBe(true);
    // Ohne Versatz stoßen Rot und Blau dort aneinander.
    expect(isDark(await at(187, MIDDLE_BAND))).toBe(false);
  });

  it('vergrößert beim Zoom-Schlag kurz und kehrt zurück', async () => {
    // Vergrößert wird vom linken Rand aus: Die Grenze zwischen Rot und Blau rückt nach rechts.
    expect(isBluish(await at(188, RIGHT_OF_MIDDLE))).toBe(true);
    expect(isReddish(await at(190, RIGHT_OF_MIDDLE))).toBe(true);
    expect(isBluish(await at(202, RIGHT_OF_MIDDLE))).toBe(true);
  });

  it('dunkelt mit der Vignette die Ecken ab, die Bildmitte bleibt', async () => {
    expect(isBluish(await at(198, CORNER))).toBe(true);
    expect(isDark(await at(205, CORNER))).toBe(true);
    expect(isReddish(await at(205, LEFT_AREA))).toBe(true);
  });

  it('lässt die Vignette am Rahmen, auch wenn das Bild vergrößert ist', async () => {
    // Würde die Vignette mit vergrößert, läge ihre dunkle Ecke außerhalb des Bildes und die Ecke bliebe blau.
    expect(isBluish(await at(261, CORNER))).toBe(true);
    expect(isDark(await at(264, CORNER))).toBe(true);
    expect(isBluish(await at(267, CORNER))).toBe(true);
  });

  it('dunkelt mit der Vignette nur das Video ab, nicht ein Bild, das den Zoom mitmacht', async () => {
    // Das Grün des vergrößerten Bildes reicht von 270 bis 470, links daneben scheint das rote Video durch.
    const picture: Region = {x: 280, y: 900, width: 50, height: 120};
    const video: Region = {x: 120, y: 900, width: 100, height: 120};
    const pictureBefore = await at(261, picture);
    const pictureWithin = await at(264, picture);
    expect(isGreenish(pictureWithin)).toBe(true);
    // Läge die Vignette über dem Bild, wäre es an dieser Stelle ein Fünftel dunkler (rund 30 Stufen).
    expect(Math.abs(pictureWithin.g - pictureBefore.g)).toBeLessThan(8);
    expect((await at(264, video)).r).toBeLessThan((await at(261, video)).r - 40);
  });

  it('fährt bei der Zoomfahrt gleichmäßig heran und bleibt am Ende stehen', async () => {
    const farRight: Region = {x: 700, y: 600, width: 80, height: 200};
    // Nach der halben Fahrt liegt die Farbgrenze bei 675, am Ende bei 810.
    expect(isReddish(await at(225, {x: 580, y: 600, width: 70, height: 200}))).toBe(true);
    expect(isBluish(await at(225, farRight))).toBe(true);
    expect(isReddish(await at(245, farRight))).toBe(true);
    expect(isReddish(await at(268, farRight))).toBe(true);
    expect(isBluish(await at(268, {x: 860, y: 600, width: 100, height: 200}))).toBe(true);
  });

  it('zeigt ein Bild an seiner Stelle, solange es dran ist, und lässt das Video durch seine durchsichtigen Stellen scheinen', async () => {
    const opaque: Region = {x: 580, y: 240, width: 120, height: 120};
    const transparent: Region = {x: 380, y: 240, width: 100, height: 120};
    expect(isGreenish(await at(220, opaque))).toBe(false);
    expect(isGreenish(await at(232, opaque))).toBe(true);
    expect(isReddish(await at(232, transparent))).toBe(true);
    expect(isGreenish(await at(258, opaque))).toBe(false);
  });

  it('vergrößert ein Bild mit dem Video, wenn es den Zoom mitmachen soll', async () => {
    // Ohne Zoom endete das Grün bei 370. Mit dem Zoom (2-fach um 270 / 960) reicht es bis 470.
    const grown: Region = {x: 400, y: 900, width: 50, height: 120};
    expect(isGreenish(await at(236, grown))).toBe(false);
    expect(isGreenish(await at(250, grown))).toBe(true);
    expect(isReddish(await at(250, {x: 120, y: 900, width: 100, height: 120}))).toBe(true);
  });

  it('lässt ein Bild von links hereinfahren und zeichnet seinen weißen Rand', async () => {
    const resting: Region = {x: 470, y: 1430, width: 140, height: 140};
    expect(isGreenish(await at(246, resting))).toBe(false);
    expect(isGreenish(await at(260, resting))).toBe(true);
    expect(isWhite(await at(260, {x: 424, y: 1430, width: 12, height: 140}))).toBe(true);
  });

  it('setzt die Untertitel als Schlagzeilen: ganze Blöcke in einer Farbe, mit eigener Farbe für ein Stichwort', async () => {
    const count = async (frame: number, test: (pixel: Pixel) => boolean) => (await region(draft.output, frame, half(CAPTION_AREA))).filter(test).length;
    // „Bis bald.“ auf Blau in der Farbe der Liste.
    expect(await count(300, isYellow)).toBeGreaterThan(150);
    expect(await count(300, isCyan)).toBe(0);
    // „Hallo Welt.“ auf Rot: Das Stichwort färbt den ganzen Block.
    expect(await count(352, isCyan)).toBeGreaterThan(150);
    expect(await count(352, isYellow)).toBe(0);
    // Vor dem ersten Wort steht dort nichts.
    expect(await count(272, isYellow)).toBe(0);
  });

  it('zeigt ein Wort in der Zeitlupe dann, wenn es dort zu hören ist', async () => {
    const count = async (frame: number) => (await region(draft.output, frame, half(CAPTION_AREA))).filter(isYellow).length;
    // „Weg“ beginnt im Clip 1,35 s nach dem Anfang des Ausschnitts. In halbem Tempo ist das im Video bei 2,7 s (Bild 81).
    expect(await count(60)).toBe(0);
    expect(await count(88)).toBeGreaterThan(40);
    // Der Block endet mit seinem Ausschnitt und bleibt nicht im Standbild stehen.
    expect(await count(91)).toBe(0);
  });

  it('hält im Bericht fest, was gezeigt wurde', async () => {
    const stored = exportReportSchema.parse(JSON.parse(await fs.readFile(draft.reportFile, 'utf8')));
    expect(stored.montage!.clips.map(({id, startSec, endSec, speed, still: frozen}) => ({id, startSec, endSec, speed, frozen}))).toEqual([
      {id: 'z1', startSec: 1.5, endSec: 3, speed: 0.5, frozen: undefined},
      {id: 's1', startSec: 4.5, endSec: 4.5, speed: undefined, frozen: true},
      {id: 'e1', startSec: 0, endSec: 2, speed: undefined, frozen: undefined},
      {id: 'e2', startSec: 2, endSec: 4, speed: undefined, frozen: undefined},
      {id: 'u1', startSec: 4, endSec: 6, speed: undefined, frozen: undefined},
      {id: 'u2', startSec: 0, endSec: 2, speed: undefined, frozen: undefined},
    ]);
    expect(stored.montage!.effects!.map((effect) => [effect.id, effect.kind, effect.startSec, effect.durationSec])).toEqual([
      ['sw', 'schwarzweiss', 5, 0.4],
      ['fk', 'farbkraft', 5.4, 0.3],
      ['bl', 'blitz', 5.8, 0.1],
      ['fv', 'farbversatz', 6, 0.2],
      ['zs', 'zoom-schlag', 6.3, 0.4],
      ['vg', 'vignette', 6.7, expect.closeTo(0.3, 5)],
      ['zf', 'zoomfahrt', 7, 1],
      ['vz', 'vignette', expect.closeTo(7 + 53 / 30, 5), expect.closeTo(0.1, 5)],
    ]);
    expect(stored.montage!.images).toEqual([
      {id: 'b1', clip: 'e2', file: `projects/${slug}/material/${MARK}`, startSec: 7.5, durationSec: 1},
      {id: 'b2', clip: 'e2', file: `projects/${slug}/material/${MARK}`, startSec: 8, durationSec: 1},
      {id: 'b3', clip: 'e2', file: `projects/${slug}/material/${SOLID}`, startSec: 8.2, durationSec: expect.closeTo(0.8, 5)},
      {id: 'b4', clip: 'u1', file: `projects/${slug}/material/${MARK}`, startSec: 9, durationSec: 2},
    ]);
    expect(stored.montage!.captions).toBe('schlagzeile');

    // In den Angaben zum Rendern stehen Dateien statt der Adressen, die nur während des Laufs galten.
    const props = montagePropsSchema.parse(JSON.parse(await fs.readFile(draft.report.propsFile, 'utf8')));
    expect(props.clips[3].images!.map((image) => image.src)).toEqual([
      `projects/${slug}/material/${MARK}`,
      `projects/${slug}/material/${MARK}`,
      `projects/${slug}/material/${SOLID}`,
    ]);
    expect(props.clips[0]).toMatchObject({speed: 0.5, sourceFromFrame: 45, sourceDurationInFrames: 45, durationInFrames: 90});
    expect(props.clips[1]).toMatchObject({still: true, sourceFromFrame: 135, durationInFrames: 60});
  });
});

describe('Vorschau einer Montage mit Zeitlupe und Standbild', () => {
  it('spielt in der Komposition denselben Ton: die Zeitlupe verlangsamt und leiser, das Standbild stumm', async () => {
    // Die Vorschau läuft im Browser und stellt die Lautstärke selbst ein. Hier rendert Remotion dieselben Angaben, damit sich messen lässt, was sie spielt.
    const prepared = await prepareMontage(root, testConfig, slug);
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-vorschau-'));
    try {
      expect(prepared.previewProps.clips[0]).toMatchObject({speed: 0.5, volume: expect.closeTo(10 ** (-12 / 20), 5)});
      const core = await renderComposition({
        root,
        config: testConfig,
        compositionId: MONTAGE_COMPOSITION_ID,
        inputProps: prepared.previewProps,
        audio: true,
        draft: true,
        prefix: 'vorschau-probe',
        targetDir: path.join(workDir, 'vorschau'),
        analysisDir: path.join(workDir, 'vorschau'),
        cutPoints: [],
        warnings: [],
        tempDir,
        started: Date.now(),
      });
      const samples = await readMonoSamples(core.output);
      const reference = toneLevel(samples, 5.2, 6.8, TONE);
      const quieter = 10 ** (-12 / 20);

      expect(reference).toBeGreaterThan(2000);
      expect(toneLevel(samples, 0.6, 0.9, TONE) / reference).toBeCloseTo(quieter, 1);
      expect(toneLevel(samples, 1.2, 2.8, LATER_TONE) / reference).toBeCloseTo(quieter, 1);
      expect(toneLevel(samples, 1.2, 2.8, LATER_TONE / 2) / reference).toBeLessThan(0.03);
      expect(rms(samples, 3.1, 4.9)).toBeLessThan(0.005 * rms(samples, 5.2, 6.8));
    } finally {
      await prepared.server.close();
      await fs.rm(tempDir, {recursive: true, force: true});
    }
  });
});

describe('Fertiges Video einer Montage mit Zeitlupe, Standbild, Effekten und Bildern', () => {
  let final: RenderProjectResult;
  let report: QcReport;
  const check = (id: QcCheckId) => report.checks.find((entry) => entry.id === id)!;

  beforeAll(async () => {
    await approveMontageProject(root, testConfig, slug, {now: APPROVED_AT});
    final = await renderMontage(root, testConfig, slug);
    if (final.qc === null) throw new Error(`Die Qualitätsprüfung lief nicht durch: ${final.qcError}`);
    report = final.qc.report;
  });

  it('entsteht in voller Auflösung und besteht die Prüfung der Datei', () => {
    expect(final.output).toBe(path.join(paths.outputDir, `${slug}-v001.mp4`));
    expect(final.report.verification).toEqual({ok: true, problems: []});
    expect(final.report.settings.durationInFrames).toBe(TOTAL_FRAMES);
    expect(final.report.montage).toMatchObject({approved: true, approvedAt: APPROVED_AT, captions: 'schlagzeile'});
    expect(final.qcError).toBeNull();
  });

  it('zeigt Zeitlupe, Standbild, Effekt und Bild auch im fertigen Video', async () => {
    const at = (frame: number, area: Region) => colorAt(final.output, frame, area);
    expect(isReddish(await at(29, LEFT_AREA))).toBe(true);
    expect(isGreenish(await at(30, LEFT_AREA))).toBe(true);
    expect(isBluish(await at(120, LEFT_AREA))).toBe(true);
    expect(isWhite(await at(175, LEFT_AREA))).toBe(true);
    expect(isGreenish(await at(300, {x: 600, y: 420, width: 200, height: 160}))).toBe(true);
  });

  it('hält das Standbild der Schnittliste nicht für einen Fehler und erklärt die Zeitlupe mit ihrem Clip', () => {
    const faults = check('bildfehler');
    expect(faults.status).toBe('ok');
    const findings = faults.findings.join(' | ');
    // Das Standbild liegt von 3 bis 5 s.
    expect(findings).toContain('Standbild von 0:03,0 bis 0:05,0 (2,0 s), steht so in der Schnittliste.');
    // Der grüne Abschnitt steht in der Zeitlupe von 1 s bis zum Untertitel bei 2,7 s still, weil er im Clip stillsteht.
    // Gemessen endet das Standbild bei 2,8 s: Die ersten Bilder des aufspringenden Untertitels zählt FFmpeg noch dazu.
    expect(findings).toMatch(/Standbild von 0:01,0 bis 0:02,[78] \(1,[78] s\), steht im Quellvideo genauso\./);
    expect(faults.summary).toBe('2 ruhige Abschnitte: 1 Standbild der Schnittliste, 1 steht im Quellvideo genauso.');
  });

  it('vergleicht das Bild nur dort mit den Clips, wo kein Effekt es verändert, und nennt den Rest', () => {
    const framing = check('bildausschnitt');
    expect(framing.findings).toEqual([]);
    expect(framing.status).toBe('ok');
    // Effekte liegen auf 51 Bildern von e1 und 59 von e2, das sind 110 von 390.
    expect(framing.summary).toMatch(/Auf 28 % des Videos liegen Effekte: Dort wird das Bild nicht mit dem Quellvideo verglichen, 4 Kontrollbilder blieben deshalb aus\.$/);
    const compared = (framing.values as {frames: {frame: number; sourceFrame: number}[]}).frames;
    // Zeitlupe und Standbild werden mit dem Bild verglichen, das dort wirklich steht.
    expect(compared.find((entry) => entry.frame === 89)!.sourceFrame).toBe(89);
    expect(compared.find((entry) => entry.frame === 149)!.sourceFrame).toBe(135);
    // Unter dem Bild auf u1 gleicht das Video dem Clip nicht: Diese Fläche ist ausgespart.
    expect(compared.some((entry) => entry.frame === 325)).toBe(true);
    expect(compared.some((entry) => entry.frame === 195)).toBe(false);
  });

  it('prüft die Einblendungen außerhalb der Effekte und nennt, was sich nicht prüfen ließ', () => {
    const overlays = check('einblendungen');
    expect(overlays.status).toBe('ok');
    expect(overlays.summary).toBe('Im Bild gefunden: 3 Untertitel, das Logo. 1 weitere Messstelle liegt in einem Effekt oder unter einem Bild und ließ sich nicht prüfen.');
  });

  it('besteht die Qualitätsprüfung insgesamt', () => {
    expect(report.checks.filter((entry) => entry.status === 'fehler').map((entry) => `${entry.id}: ${entry.summary} ${entry.findings.join(' ')}`)).toEqual([]);
    expect(check('format').status).toBe('ok');
    expect(check('ton').status).toBe('ok');
  });
});

describe('Clips und Bildmaterial', () => {
  it('sind nach allen Läufen unverändert', async () => {
    for (const {file, before} of untouched) {
      expect(await fingerprintFile(file), file).toEqual(before);
    }
  });
});
