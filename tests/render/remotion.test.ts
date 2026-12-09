import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {loadDesign} from '../../src/services/design';
import {probeFile} from '../../src/services/ffmpeg/probe';
import {startMediaServer, type MediaServer} from '../../src/services/media/server';
import {defaultEdit} from '../../src/shared/edit';
import {buildRenderProps, type TalkingHeadProps} from '../../src/shared/renderProps';
import type {Transcript} from '../../src/shared/transcript';
import {average, createTestClip, isAccent, isBluish, isDark, isReddish, isWhite, readRegion} from './helpers';

// Prüft die Komposition von Anfang bis Ende: bündeln, Angaben übergeben, Bilder rendern und an Bildpunkten nachmessen.
const repoRoot = path.resolve(__dirname, '..', '..');
const SLUG = 'testclip';

let root: string;
let serveUrl: string;
let server: MediaServer;
let props: TalkingHeadProps;

const transcript: Transcript = {
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 2,
  model: 'test',
  computeType: 'int8',
  createdAt: '2026-12-07T00:00:00.000Z',
  timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
  words: [
    {index: 0, start: 0.2, end: 0.9, text: 'Hallo', probability: 1},
    {index: 1, start: 0.9, end: 1.3, text: 'Welt', probability: 1},
  ],
  sentences: [{id: 1, start: 0.2, end: 1.3, text: 'Hallo Welt', firstWord: 0, lastWord: 1}],
  segments: [],
};

async function still(frame: number, inputProps: Record<string, unknown>, name: string): Promise<string> {
  const composition = await selectComposition({serveUrl, id: 'TalkingHead', inputProps});
  const output = path.join(root, `${name}.png`);
  await renderStill({composition, serveUrl, output, inputProps, frame});
  return output;
}

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio render ü-'));
  const clip = path.join(root, 'projects', SLUG, 'media', 'working.mp4');
  await createTestClip(clip, 2);
  server = await startMediaServer(root);

  const edit = defaultEdit();
  edit.lowerThirds = [{id: 'name', title: 'Erika Muster', subtitle: 'Testerin', startSec: 0, durationSec: 2}];
  edit.textOverlays = [{id: 'hinweis', text: 'Kurz gesagt', startSec: 0, durationSec: 2}];
  // Ab 1,2 s: doppelte Vergrößerung auf die Mitte der linken (roten) Bildhälfte, ohne Übergang.
  edit.framing.zooms = [{id: 'links', startSec: 1.2, endSec: 2, scale: 2, focusX: 0.25, focusY: 0.5, easeSec: 0}];

  const {info} = await probeFile(clip);
  props = buildRenderProps({
    working: info,
    transcript,
    design: await loadDesign(repoRoot),
    edit,
    videoSrc: server.workingVideoUrl(SLUG),
    fps: 30,
  }).props;

  serveUrl = await bundle({entryPoint: path.join(repoRoot, 'src', 'index.ts'), publicDir: path.join(repoRoot, 'assets')});
});

afterAll(async () => {
  await server?.close();
  await fs.rm(root, {recursive: true, force: true});
});

describe('Komposition TalkingHead', () => {
  it('hat das Zielformat 1080x1920 mit 30 fps und übernimmt die Länge des Videos', async () => {
    const composition = await selectComposition({serveUrl, id: 'TalkingHead', inputProps: props});
    expect(composition).toMatchObject({width: 1080, height: 1920, fps: 30, durationInFrames: 60});
  });

  it('zeigt ohne Angaben eine Gestaltungsvorschau in voller Auflösung', async () => {
    const output = await still(30, {}, 'vorschau');
    const {info} = await probeFile(output);
    expect(info.video).toMatchObject({displayWidth: 1080, displayHeight: 1920});
  });

  describe('mit Video, Untertitel, Bauchbinde und Logo', () => {
    let image: string;

    beforeAll(async () => {
      // 0,67 s: "Hallo" wird gesprochen, Bauchbinde und Logo sind fertig eingeblendet, noch kein Zoom.
      image = await still(20, props, 'bild-020');
    });

    it('zeigt das Video formatfüllend', async () => {
      const left = await readRegion(image, {x: 100, y: 600, width: 200, height: 200});
      const right = await readRegion(image, {x: 780, y: 600, width: 200, height: 200});
      expect(isReddish(average(left))).toBe(true);
      expect(isBluish(average(right))).toBe(true);
    });

    it('zeigt den Untertitel und hebt das gesprochene Wort in der Akzentfarbe hervor', async () => {
      const captionArea = await readRegion(image, {x: 240, y: 1170, width: 600, height: 120});
      expect(captionArea.filter(isAccent).length).toBeGreaterThan(300);
      expect(captionArea.filter(isWhite).length).toBeGreaterThan(300);
    });

    it('zeigt die Bauchbinde mit Akzentbalken unten links über dem unteren Rand', async () => {
      const bar = await readRegion(image, {x: 66, y: 1440, width: 6, height: 60});
      const panel = await readRegion(image, {x: 100, y: 1506, width: 200, height: 10});
      const below = await readRegion(image, {x: 100, y: 1530, width: 200, height: 40});
      expect(isAccent(average(bar))).toBe(true);
      expect(isDark(average(panel))).toBe(true);
      expect(isReddish(average(below))).toBe(true);
    });

    it('zeigt die Texteinblendung als dunkle Fläche mit heller Schrift mittig im oberen Bildteil', async () => {
      // Vorgabe: senkrechte Mitte bei 20 % der Bildhöhe (384 px), Fläche in der Farbe der Bauchbinde.
      const box = await readRegion(image, {x: 400, y: 354, width: 280, height: 60});
      const leftOfBox = await readRegion(image, {x: 80, y: 354, width: 120, height: 60});
      const belowBox = await readRegion(image, {x: 400, y: 470, width: 280, height: 40});
      expect(box.filter(isDark).length).toBeGreaterThan(box.length * 0.4);
      expect(box.filter(isWhite).length).toBeGreaterThan(300);
      expect(leftOfBox.filter(isDark).length).toBe(0);
      expect(belowBox.filter(isDark).length).toBe(0);
    });

    it('zeigt das Logo oben rechts innerhalb des sicheren Bereichs', async () => {
      const logoBox = await readRegion(image, {x: 826, y: 200, width: 190, height: 70});
      const aboveLogo = await readRegion(image, {x: 826, y: 100, width: 190, height: 80});
      expect(logoBox.filter(isAccent).length).toBeGreaterThan(400);
      expect(aboveLogo.filter(isAccent).length).toBe(0);
    });
  });

  it('fährt beim Zoom auf den gewählten Bildpunkt', async () => {
    const image = await still(45, props, 'bild-045');
    const right = await readRegion(image, {x: 780, y: 600, width: 200, height: 200});
    expect(isReddish(average(right))).toBe(true);
  });
});
