import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {importVideo} from '../../src/services/projects/importVideo';
import {prepareRender} from '../../src/services/render/prepare';
import {renderComposition} from '../../src/services/render/renderCore';
import {renderStillFrames} from '../../src/services/render/renderStills';
import {COMPOSITION_ID} from '../../src/shared/format';
import {testConfig} from '../testConfig';
import {createTestClip, meanBrightness, pictureHash, readMonoSamples, startFaultyProxy} from './helpers';

// Scheitert beim Rendern der Abruf des Videos, zeichnete @remotion/media dieses Video danach still auf einem anderen Weg:
// Das Bild wurde eine Stufe dunkler, der Ton anders (gemessen am 9. Dezember 2026: Helligkeit 70,56 statt 71,56).
// Der Export bricht stattdessen ab und rendert noch einmal. Ein Zwischenserver vor dem Medienserver stellt den Fehler nach.
const repoRoot = path.resolve(__dirname, '..', '..');
const CLIP_SECONDS = 2;

interface Run {
  output: string;
  warnings: string[];
  /** Abrufe des Videos, die am Zwischenserver angekommen sind. */
  requests: number;
}

let workDir: string;
let root: string;
let slug: string;
let clean: Run;
let disturbed: Run;

type Fails = (requestNumber: number) => boolean;

/** Bereitet das Projekt vor und stellt einen Zwischenserver vor sein Video, der die Abrufe abbricht, für die `fails` wahr liefert. */
async function withFaultyVideo<T>(fails: Fails, work: (inputProps: Record<string, unknown>, requests: () => number) => Promise<T>): Promise<T> {
  const prepared = await prepareRender(root, testConfig, slug, {cuts: 'ohne', strict: true});
  const proxy = await startFaultyProxy(prepared.server.origin, fails);
  try {
    return await work(JSON.parse(JSON.stringify(prepared.props).split(prepared.server.origin).join(proxy.origin)), proxy.requests);
  } finally {
    await proxy.close();
    await prepared.server.close();
  }
}

/** Rendert das Projekt als fertiges Video. */
function renderThrough(prefix: string, fails: Fails): Promise<Run> {
  return withFaultyVideo(fails, async (inputProps, requests) => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-netzfehler-'));
    const warnings: string[] = [];
    try {
      const core = await renderComposition({
        root,
        config: testConfig,
        compositionId: COMPOSITION_ID,
        inputProps,
        audio: true,
        draft: false,
        prefix,
        targetDir: path.join(workDir, 'fertig'),
        analysisDir: path.join(workDir, 'berichte'),
        cutPoints: [],
        warnings,
        tempDir,
        started: Date.now(),
      });
      return {output: core.output, warnings, requests: requests()};
    } finally {
      await fs.rm(tempDir, {recursive: true, force: true});
    }
  });
}

/** Rendert ein Kontrollbild aus der Mitte des Clips. */
function stillThrough(prefix: string, fails: Fails): Promise<{image: string; requests: number}> {
  return withFaultyVideo(fails, async (inputProps, requests) => {
    const request = {root, config: testConfig, compositionId: COMPOSITION_ID, inputProps, rendersDir: path.join(workDir, 'bilder'), prefixFor: () => prefix};
    return {image: (await renderStillFrames(request, [CLIP_SECONDS / 2]))[0], requests: requests()};
  });
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio netzfehler ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(path.join(root, 'config'), {recursive: true});
  await fs.copyFile(path.join(repoRoot, 'config', 'design.json'), path.join(root, 'config', 'design.json'));
  await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});

  const source = path.join(workDir, 'Clip.mp4');
  await createTestClip(source, CLIP_SECONDS);
  slug = (await importVideo(root, testConfig, {sourcePath: source, name: 'Netzfehler Test'})).id;

  clean = await renderThrough('ungestoert', () => false);
  disturbed = await renderThrough('gestoert', (requestNumber) => requestNumber === 1);
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('Gestörter Abruf des Videos beim Rendern', () => {
  it('lässt einen ungestörten Lauf ohne Hinweis', () => {
    expect(clean.warnings).toEqual([]);
  });

  it('rendert noch einmal und vermerkt das als Hinweis', () => {
    const retries = disturbed.warnings.filter((warning) => warning.includes('wiederholt'));
    expect(retries).toHaveLength(1);
    expect(retries[0]).toMatch(/"Rendern"/);
    expect(retries[0]).toMatch(/Versuch 1 von 3/);
    // Der erste Abruf scheiterte, der zweite Lauf hat das Video noch einmal geholt.
    expect(disturbed.requests).toBeGreaterThan(1);
  });

  it('liefert danach dasselbe Bild wie der ungestörte Lauf', async () => {
    // Zwei ungestörte Läufe sind gleich hell (gemessen: beide 71,555). Auf dem anderen Weg war das Bild 0,99 dunkler.
    expect(Math.abs((await meanBrightness(disturbed.output)) - (await meanBrightness(clean.output)))).toBeLessThan(0.1);
  });

  it('liefert danach denselben Ton wie der ungestörte Lauf', async () => {
    const expected = await readMonoSamples(clean.output);
    const actual = await readMonoSamples(disturbed.output);
    expect(actual.length).toBe(expected.length);
    let different = 0;
    for (let index = 0; index < expected.length; index++) if (actual[index] !== expected[index]) different++;
    expect(different).toBe(0);
  });

  it('bricht ab, statt ein anderes Video zu liefern, wenn der Abruf jedes Mal scheitert', async () => {
    await expect(renderThrough('hoffnungslos', () => true)).rejects.toThrow(/Netzwerkfehler[\s\S]*noch einmal rendern/);
    const written = await fs.readdir(path.join(workDir, 'fertig'));
    expect(written.filter((name) => name.startsWith('hoffnungslos'))).toEqual([]);
  });
});

describe('Gestörter Abruf des Videos beim Kontrollbild', () => {
  it('rendert das Bild noch einmal und liefert dasselbe wie ungestört', async () => {
    const expected = await stillThrough('bild-ungestoert', () => false);
    const actual = await stillThrough('bild-gestoert', (requestNumber) => requestNumber === 1);
    expect(expected.requests).toBe(1);
    expect(actual.requests).toBe(2);
    // Auf dem anderen Weg war das Kontrollbild nur 0,009 Stufen dunkler (78,0467 statt 78,0559). Deshalb zählt hier jeder Bildpunkt.
    expect(await pictureHash(actual.image)).toBe(await pictureHash(expected.image));
  });
});
