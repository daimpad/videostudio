import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {approveCutPlan, decideCuts, proposeCuts} from '../../src/services/cutting/cutPlan';
import {run} from '../../src/services/exec';
import {writeJsonAtomic} from '../../src/services/files';
import {projectPaths, type ProjectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import {prepareRender, type PrepareOptions} from '../../src/services/render/prepare';
import {REVIEW_LABEL} from '../../src/shared/renderProps';
import type {Transcript} from '../../src/shared/transcript';
import {testConfig} from '../testConfig';

// Welche Schnitte ein Lauf zu sehen bekommt. Echtes FFmpeg, kleines Material: 2 s Ton, 2 s Stille, 2 s Ton.
const repoRoot = path.resolve(__dirname, '..', '..');
const config = testConfig;
const FULL_FRAMES = 180;
const APPROVED_AT = '2026-12-07T11:00:00.000Z';

const transcriptAt = (createdAt: string): Transcript => ({
  version: 1,
  language: 'de',
  languageProbability: 1,
  durationSec: 6,
  model: 'test',
  computeType: 'int8',
  createdAt,
  timing: {modelLoadSec: 0, transcribeSec: 0, realtimeFactor: 1},
  words: [
    {index: 0, start: 0.2, end: 0.8, text: 'Hallo', probability: 1},
    {index: 1, start: 0.9, end: 1.8, text: 'zusammen.', probability: 1},
    {index: 2, start: 4.2, end: 4.6, text: 'Das', probability: 1},
    {index: 3, start: 4.7, end: 5.6, text: "war's.", probability: 1},
  ],
  sentences: [
    {id: 1, start: 0.2, end: 1.8, text: 'Hallo zusammen.', firstWord: 0, lastWord: 1},
    {id: 2, start: 4.2, end: 5.6, text: "Das war's.", firstWord: 2, lastWord: 3},
  ],
  segments: [],
});

let workDir: string;
let root: string;
let clip: string;

async function newProject(name: string): Promise<{slug: string; paths: ProjectPaths}> {
  const project = await importVideo(root, config, {sourcePath: clip, name});
  const paths = projectPaths(root, project.id);
  await writeJsonAtomic(paths.transcriptJson, transcriptAt('2026-12-07T09:00:00.000Z'));
  return {slug: project.id, paths};
}

/** Projekt mit einem Vorschlag (der stillen Pause), wahlweise entschieden und freigegeben. */
async function projectWithPlan(name: string, state: 'offen' | 'freigegeben' | 'alles behalten'): Promise<{slug: string; paths: ProjectPaths}> {
  const project = await newProject(name);
  await proposeCuts(root, config, project.slug);
  if (state !== 'offen') {
    await decideCuts(root, config, project.slug, 'alle', state === 'freigegeben' ? 'entfernt' : 'behalten');
    await approveCutPlan(root, config, project.slug, {now: APPROVED_AT});
  }
  return project;
}

/** Bereitet vor, liest das Ergebnis und schließt den Videoserver wieder. */
async function prepared(slug: string, options?: PrepareOptions) {
  const result = await prepareRender(root, config, slug, options);
  await result.server.close();
  return result;
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio vorbereiten ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(path.join(root, 'config'), {recursive: true});
  await fs.copyFile(path.join(repoRoot, 'config', 'design.json'), path.join(root, 'config', 'design.json'));
  await fs.cp(path.join(repoRoot, 'assets'), path.join(root, 'assets'), {recursive: true});
  clip = path.join(workDir, 'Ton mit Pause.mp4');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-af', "volume='if(between(t,2,4),0,1)':eval=frame",
    '-t', '6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    clip,
  ]);
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('prepareRender ohne Schnittplan', () => {
  it('zeigt das ganze Video', async () => {
    const {slug} = await newProject('Ohne Plan');
    const result = await prepared(slug, {strict: true});
    expect(result.cuts).toMatchObject({mode: 'ohne', cuts: [], review: false});
    expect(result.approvedAt).toBeNull();
    expect(result.props.durationInFrames).toBe(FULL_FRAMES);
    expect(result.props.segments).toEqual([{fromFrame: 0, sourceFromFrame: 0, durationInFrames: FULL_FRAMES}]);
    expect(result.props.review).toBeNull();
    expect(result.timeline.cuts).toEqual([]);
  });

  it('verlangt für die Schnittvorschau einen Schnittplan', async () => {
    const {slug} = await newProject('Vorschau ohne Plan');
    await expect(prepareRender(root, config, slug, {cuts: 'vorschau'})).rejects.toThrow(/keinen Schnittplan/);
  });
});

describe('prepareRender mit freigegebenem Schnittplan', () => {
  it('wendet die freigegebenen Schnitte an und verschiebt das Transkript', async () => {
    const {slug} = await projectWithPlan('Freigegeben', 'freigegeben');
    const result = await prepared(slug, {strict: true});

    expect(result.cuts.mode).toBe('freigegeben');
    expect(result.cuts.cuts).toHaveLength(1);
    expect(result.cuts.cuts[0]).toMatchObject({id: 's01', kind: 'pause'});
    expect(result.approvedAt).toBe(APPROVED_AT);
    expect(result.props.segments).toHaveLength(2);
    expect(result.props.durationInFrames).toBeLessThan(FULL_FRAMES - 40);
    expect(result.props.durationInFrames).toBe(result.timeline.durationInFrames);
    expect(result.props.review).toBeNull();

    const removedSec = (FULL_FRAMES - result.props.durationInFrames) / 30;
    expect(result.transcript!.words).toHaveLength(4);
    expect(result.transcript!.words[0].start).toBe(0.2);
    expect(result.transcript!.words[2].start).toBeCloseTo(4.2 - removedSec, 6);
  });

  it('rendert auf Wunsch trotzdem ungeschnitten', async () => {
    const {slug} = await projectWithPlan('Freigegeben, aber ohne', 'freigegeben');
    const result = await prepared(slug, {cuts: 'ohne', strict: true});
    expect(result.cuts.mode).toBe('ohne');
    expect(result.approvedAt).toBeNull();
    expect(result.props.durationInFrames).toBe(FULL_FRAMES);
  });
});

describe('prepareRender mit nicht freigegebenem Schnittplan', () => {
  it('bricht für einen Export ab, statt etwas Ungeprüftes zu schneiden', async () => {
    const {slug} = await projectWithPlan('Offen streng', 'offen');
    await expect(prepareRender(root, config, slug, {strict: true})).rejects.toThrow(/nicht freigegeben/);
  });

  it('zeigt sonst das ungeschnittene Video und sagt das dazu', async () => {
    const {slug} = await projectWithPlan('Offen nachsichtig', 'offen');
    const result = await prepared(slug);
    expect(result.cuts.mode).toBe('ohne');
    expect(result.props.durationInFrames).toBe(FULL_FRAMES);
    expect(result.warnings.join('\n')).toMatch(/nicht freigegeben.*ungeschnittene Video/s);
  });

  it('zeigt in der Schnittvorschau die geplanten Schnitte und kennzeichnet das Bild', async () => {
    const {slug} = await projectWithPlan('Offen Vorschau', 'offen');
    const result = await prepared(slug, {cuts: 'vorschau', strict: true});
    expect(result.cuts).toMatchObject({mode: 'vorschau', review: true});
    expect(result.approvedAt).toBeNull();
    expect(result.props.durationInFrames).toBeLessThan(FULL_FRAMES - 40);
    expect(result.props.review).toMatchObject({label: REVIEW_LABEL});
    expect(result.props.review!.cuts).toHaveLength(1);
    expect(result.props.review!.cuts[0].ids).toEqual(['s01']);
  });
});

describe('prepareRender mit einem Schnittplan zu einem älteren Transkript', () => {
  async function outdated(name: string, state: 'freigegeben' | 'alles behalten') {
    const project = await projectWithPlan(name, state);
    await writeJsonAtomic(project.paths.transcriptJson, transcriptAt('2026-12-07T12:00:00.000Z'));
    return project;
  }

  it('bricht für einen Export ab und nennt den Ausweg', async () => {
    const {slug} = await outdated('Veraltet streng', 'freigegeben');
    const attempt = prepareRender(root, config, slug, {strict: true});
    await expect(attempt).rejects.toThrow(/älteren Transkript/);
    await expect(attempt).rejects.toThrow(new RegExp(`studio cut propose ${slug}`));
    await expect(attempt).rejects.toThrow(/--uncut/);
  });

  it('bricht auch für die Schnittvorschau ab', async () => {
    const {slug} = await outdated('Veraltet Vorschau', 'freigegeben');
    await expect(prepareRender(root, config, slug, {cuts: 'vorschau'})).rejects.toThrow(/älteren Transkript/);
  });

  it('zeigt sonst das ungeschnittene Video und sagt das dazu', async () => {
    const {slug} = await outdated('Veraltet nachsichtig', 'freigegeben');
    const result = await prepared(slug);
    expect(result.cuts.mode).toBe('ohne');
    expect(result.props.durationInFrames).toBe(FULL_FRAMES);
    expect(result.warnings.join('\n')).toMatch(/älteren Transkript.*ungeschnittene Video/s);
  });

  it('lässt sich ungeschnitten rendern', async () => {
    const {slug} = await outdated('Veraltet ohne', 'freigegeben');
    const result = await prepared(slug, {cuts: 'ohne', strict: true});
    expect(result.props.durationInFrames).toBe(FULL_FRAMES);
    expect(result.warnings.join('\n')).not.toMatch(/Transkript/);
  });

  it('stört nicht, wenn der Plan ohnehin nichts schneiden wollte', async () => {
    const {slug} = await outdated('Veraltet behalten', 'alles behalten');
    const result = await prepared(slug, {strict: true});
    expect(result.cuts.mode).toBe('ohne');
    expect(result.props.durationInFrames).toBe(FULL_FRAMES);
  });
});
