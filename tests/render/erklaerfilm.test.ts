import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import {renderStill, selectComposition} from '@remotion/renderer';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {loadExplainerDesign} from '../../src/services/explainerDesign';
import type {ExplainerProps} from '../../src/shared/explainerProps';
import {EXPLAINER_COMPOSITION_ID} from '../../src/shared/format';
import {average, readRegion} from './helpers';

// Stufe 8a: Format und Gestaltung des Erklärfilms, gemessen an Bildpunkten eines Kontrollbilds.
const repoRoot = path.resolve(__dirname, '..', '..');

let root: string;
let serveUrl: string;
let props: ExplainerProps;
let still: string;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'erklaerfilm render ü-'));
  props = {
    design: await loadExplainerDesign(repoRoot),
    durationInFrames: 30,
    probe: {label: 'Probe', title: 'Gute digitale Dienste.', body: 'Ein Satz auf Weiß.'},
    scenes: [],
  };
  serveUrl = await bundle({entryPoint: path.join(repoRoot, 'src', 'index.ts'), publicDir: path.join(repoRoot, 'assets')});
  const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps: props});
  still = path.join(root, 'probe.png');
  await renderStill({composition, serveUrl, output: still, inputProps: props, frame: 0});
});

afterAll(async () => {
  await fs.rm(root, {recursive: true, force: true});
});

describe('Komposition Erklaerfilm', () => {
  it('hat das Format 1920 x 1080 mit 30 fps und die Länge aus den Angaben', async () => {
    const composition = await selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps: props});
    expect(composition.width).toBe(1920);
    expect(composition.height).toBe(1080);
    expect(composition.fps).toBe(30);
    expect(composition.durationInFrames).toBe(30);
  });

  it('zeigt Papiergrund, ein weißes Blatt mit hartem schwarzen Schatten und den grünen Punkt', async () => {
    const paper = average(await readRegion(still, {x: 40, y: 40, width: 40, height: 40}));
    expect(paper.r).toBeGreaterThan(250);
    expect(paper.g).toBeGreaterThan(250);
    expect(paper.b).toBeGreaterThan(220);
    expect(paper.b).toBeLessThan(235);

    // Innenfläche des Blatts unterhalb des Texts, rechts von den Zeilen.
    const sheet = average(await readRegion(still, {x: 1150, y: 230, width: 40, height: 20}));
    expect(sheet.r).toBeGreaterThan(250);
    expect(sheet.b).toBeGreaterThan(250);

    // Mitte des Punkts.
    const dot = average(await readRegion(still, {x: 1550, y: 470, width: 20, height: 20}));
    expect(dot.g).toBeGreaterThan(240);
    expect(dot.r).toBeLessThan(20);
    expect(dot.b).toBeGreaterThan(140);
    expect(dot.b).toBeLessThan(170);
  });
});
