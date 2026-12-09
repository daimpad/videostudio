import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {
  addManualCut,
  approveCutPlan,
  decideCuts,
  loadCutPlan,
  proposeCuts,
  readCutPlan,
  setCutRange,
} from '../../src/services/cutting/cutPlan';
import {run} from '../../src/services/exec';
import {fingerprintFile, writeJsonAtomic} from '../../src/services/files';
import {projectPaths, type ProjectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import type {Transcript} from '../../src/shared/transcript';
import {testConfig} from '../testConfig';

// Echtes FFmpeg, kleines synthetisches Material: 2 s Ton, 2 s Stille, 2 s Ton.
// Das Transkript ist von Hand geschrieben, Claude ist durch eine Attrappe ersetzt.
const config = testConfig;

const T0 = '2026-12-07T10:00:00.000Z';
const T1 = '2026-12-07T10:05:00.000Z';
const T2 = '2026-12-07T10:10:00.000Z';
const T3 = '2026-12-07T10:15:00.000Z';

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

/** So antwortet Claude Code mit --output-format json. */
const claudeAnswer = (structured: unknown) => JSON.stringify({type: 'result', subtype: 'success', is_error: false, result: '', structured_output: structured});

let workDir: string;
let root: string;
let clip: string;

async function newProject(name: string, withTranscript = true): Promise<{slug: string; paths: ProjectPaths}> {
  const project = await importVideo(root, config, {sourcePath: clip, name});
  const paths = projectPaths(root, project.id);
  if (withTranscript) await writeJsonAtomic(paths.transcriptJson, transcriptAt('2026-12-07T09:00:00.000Z'));
  return {slug: project.id, paths};
}

const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio schnitt ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(root, {recursive: true});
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

describe('proposeCuts', () => {
  it('verlangt ein Transkript', async () => {
    const {slug} = await newProject('Ohne Transkript', false);
    await expect(proposeCuts(root, config, slug)).rejects.toThrow(/transkribier/i);
  });

  it('misst die Stille, schlägt die stille Pause vor und speichert Plan, Messung und Prüfansicht', async () => {
    const {slug, paths} = await newProject('Vorschlag');
    const before = await fingerprintFile(paths.workingVideo);

    const result = await proposeCuts(root, config, slug, {now: T0});

    expect(result.created).toBe(true);
    expect(result.plan.proposals).toHaveLength(1);
    const [pause] = result.plan.proposals;
    expect(pause).toMatchObject({id: 's01', kind: 'pause', source: 'regel', decision: 'vorgeschlagen', text: '', sentenceIds: []});
    // Stille von etwa 2 bis 4 s, je 0,2 s Restpause zu den Wörtern bei 1,8 und 4,2 s und 0,05 s Abstand zum Rand der Stille.
    expect(pause.startSec).toBeGreaterThan(1.99);
    expect(pause.startSec).toBeLessThan(2.2);
    expect(pause.endSec).toBeGreaterThan(3.8);
    expect(pause.endSec).toBeLessThan(4.01);
    expect(result.plan.approval).toEqual({status: 'offen', approvedAt: null});
    expect(result.plan.analysis.status).toBe('nicht-angefragt');
    expect(result.plan.settings).toEqual({silenceThresholdDb: -30, silenceMinSec: 0.3, keepPauseSec: 0.4, minCutSec: 0.4});

    expect(await readJson(paths.cutPlanFile)).toEqual(result.plan);
    const quiet = await readJson(paths.quietJson);
    expect(quiet.ranges).toHaveLength(1);
    expect(quiet.ranges[0].startSec).toBeCloseTo(2, 0);
    expect(quiet.ranges[0].endSec).toBeCloseTo(4, 0);
    const review = await fs.readFile(paths.cutReviewFile, 'utf8');
    expect(review).toContain('s01');
    expect(review.trimEnd()).toBe(result.text);

    // Die Arbeitskopie wird nur gelesen.
    expect(await fingerprintFile(paths.workingVideo)).toEqual(before);
    expect((await fs.readdir(paths.mediaDir)).sort()).toEqual(['audio_16k.wav', 'working.mp4']);
  });

  it('behält bei einem erneuten Lauf Nummern, Entscheidungen und die Freigabe', async () => {
    const {slug} = await newProject('Erneut');
    await proposeCuts(root, config, slug, {now: T0});
    await decideCuts(root, config, slug, ['s01'], 'entfernt', {now: T1});
    await approveCutPlan(root, config, slug, {now: T2});

    const again = await proposeCuts(root, config, slug, {now: T3});

    expect(again.created).toBe(false);
    expect(again.archivedTo).toBeNull();
    expect(again.plan.proposals.map((proposal) => [proposal.id, proposal.decision])).toEqual([['s01', 'entfernt']]);
    expect(again.plan.approval).toEqual({status: 'freigegeben', approvedAt: T2});
  });

  it('trägt die Vorschläge von Claude ein und gibt nur den Text der Sätze weiter', async () => {
    const {slug} = await newProject('Mit Claude');
    const prompts: string[] = [];
    const analyze = async (prompt: string) => {
      prompts.push(prompt);
      return claudeAnswer({
        unnoetig: [{saetze: [2], grund: 'Floskel am Ende.'}],
        staerkste: [{satz: 1, grund: 'Freundlicher Einstieg.'}],
        dramaturgie: 'Begrüßung, Abschied.',
        einblendungen: [{satz: 1, text: 'Hallo!', grund: 'Betont den Einstieg.'}],
      });
    };

    const result = await proposeCuts(root, config, slug, {analyze, now: T0});

    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('1: Hallo zusammen.');
    expect(prompts[0]).not.toMatch(/\d[.,]\d/);
    expect(result.analysis).toMatchObject({ok: true, attempts: 1});
    expect(result.plan.analysis).toMatchObject({status: 'ok', at: T0, dramaturgy: 'Begrüßung, Abschied.'});
    expect(result.plan.analysis.overlays[0]).toMatchObject({sentenceId: 1, text: 'Hallo!', startSec: 0.2});
    const fromClaude = result.plan.proposals.filter((proposal) => proposal.source === 'claude');
    expect(fromClaude).toHaveLength(1);
    expect(fromClaude[0]).toMatchObject({kind: 'unnoetig', sentenceIds: [2], text: "Das war's.", reason: 'Floskel am Ende.', decision: 'vorgeschlagen'});
    // Der Schnitt beginnt in der Pause vor dem Satz und reicht nicht ins vorige Wort.
    expect(fromClaude[0].startSec).toBeGreaterThan(1.8);
    expect(fromClaude[0].startSec).toBeLessThanOrEqual(4.2);
    expect(result.plan.proposals.some((proposal) => proposal.source === 'regel')).toBe(true);
  });

  it('bleibt bei den lokalen Regeln, wenn die Claude-Analyse scheitert, und vermerkt den Grund', async () => {
    const {slug, paths} = await newProject('Claude scheitert');
    const analyze = async () => {
      throw new Error('Zeitlimit überschritten');
    };

    const result = await proposeCuts(root, config, slug, {analyze, now: T0});

    expect(result.analysis).toMatchObject({ok: false});
    expect(result.plan.analysis.status).toBe('fehlgeschlagen');
    expect(result.plan.analysis.message).toMatch(/Zeitlimit überschritten/);
    expect(result.plan.proposals.map((proposal) => proposal.source)).toEqual(['regel']);
    expect((await readJson(paths.cutPlanFile)).analysis.status).toBe('fehlgeschlagen');
  });

  it('legt einen Plan zu einem älteren Transkript beiseite und beginnt neu', async () => {
    const {slug, paths} = await newProject('Veraltet');
    await proposeCuts(root, config, slug, {now: T0});
    await decideCuts(root, config, slug, ['s01'], 'entfernt', {now: T1});
    await writeJsonAtomic(paths.transcriptJson, transcriptAt('2026-12-07T12:00:00.000Z'));

    await expect(decideCuts(root, config, slug, ['s01'], 'behalten', {now: T2})).rejects.toThrow(/älteren Transkript/);
    expect((await readCutPlan(root, config, slug)).outdated).toBe(true);

    const result = await proposeCuts(root, config, slug, {now: T3});

    expect(result.created).toBe(true);
    expect(result.archivedTo).toBe(path.join(paths.analysisDir, 'schnittplan-veraltet-v001.json'));
    expect((await readJson(result.archivedTo!)).proposals[0].decision).toBe('entfernt');
    expect(result.plan.proposals.map((proposal) => [proposal.id, proposal.decision])).toEqual([['s01', 'vorgeschlagen']]);
    expect(result.plan.basis.transcriptCreatedAt).toBe('2026-12-07T12:00:00.000Z');
  });
});

describe('Schnittplan bearbeiten', () => {
  it('meldet, wenn es noch keinen Schnittplan gibt', async () => {
    const {slug} = await newProject('Kein Plan');
    expect(await loadCutPlan(root, slug)).toBeNull();
    await expect(decideCuts(root, config, slug, 'alle', 'entfernt')).rejects.toThrow(/cut propose/);
    await expect(readCutPlan(root, config, slug)).rejects.toThrow(/cut propose/);
  });

  it('lässt die Datei unverändert, wenn eine Nummer unbekannt ist', async () => {
    const {slug, paths} = await newProject('Unbekannt');
    await proposeCuts(root, config, slug, {now: T0});
    const before = await fs.readFile(paths.cutPlanFile, 'utf8');
    await expect(decideCuts(root, config, slug, ['s01', 's07'], 'entfernt', {now: T1})).rejects.toThrow(/s07/);
    expect(await fs.readFile(paths.cutPlanFile, 'utf8')).toBe(before);
  });

  it('speichert Entscheidungen und hält die Prüfansicht aktuell', async () => {
    const {slug, paths} = await newProject('Entscheiden');
    await proposeCuts(root, config, slug, {now: T0});
    const state = await decideCuts(root, config, slug, 'alle', 'entfernt', {now: T1});
    expect(state.summary).toMatchObject({total: 1, open: 0, remove: 1, keep: 0});
    expect(state.summary.markedSec).toBeLessThan(state.summary.sourceSec);
    expect((await loadCutPlan(root, slug))!.proposals[0].decision).toBe('entfernt');
    expect(await fs.readFile(paths.cutReviewFile, 'utf8')).toMatch(/1 entfernen/);
  });

  it('lehnt neue Grenzen mitten in einem Wort ab und ändert dann nichts', async () => {
    const {slug, paths} = await newProject('Grenze im Wort');
    await proposeCuts(root, config, slug, {now: T0});
    const before = await fs.readFile(paths.cutPlanFile, 'utf8');
    await expect(setCutRange(root, config, slug, 's01', {startSec: 1.5, endSec: 3.9}, {now: T1})).rejects.toThrow(/mitten im Wort „zusammen\.“/);
    expect(await fs.readFile(paths.cutPlanFile, 'utf8')).toBe(before);
  });

  it('übernimmt neue Grenzen in Sprechpausen und nimmt die Freigabe zurück', async () => {
    const {slug} = await newProject('Grenzen');
    await proposeCuts(root, config, slug, {now: T0});
    await decideCuts(root, config, slug, 'alle', 'entfernt', {now: T1});
    await approveCutPlan(root, config, slug, {now: T2});

    const state = await setCutRange(root, config, slug, 's01', {startSec: 2.5, endSec: 3.5}, {now: T3});

    expect(state.warnings).toEqual([]);
    expect(state.plan.proposals[0]).toMatchObject({startSec: 2.5, endSec: 3.5, decision: 'entfernt'});
    expect(state.plan.approval.status).toBe('offen');
  });

  it('warnt, wenn neue Grenzen nur einen Teil eines Satzes entfernen, und nennt den Wortlaut', async () => {
    const {slug} = await newProject('Teilsatz');
    await proposeCuts(root, config, slug, {now: T0});
    const state = await setCutRange(root, config, slug, 's01', {startSec: 0.85, endSec: 3.9}, {now: T1});
    expect(state.warnings).toHaveLength(1);
    expect(state.warnings[0]).toMatch(/Satz 1/);
    expect(state.plan.proposals[0]).toMatchObject({text: 'zusammen.', sentenceIds: []});
  });

  it('nimmt einen eigenen Schnitt auf, der gleich zum Entfernen vorgemerkt ist', async () => {
    const {slug} = await newProject('Eigener Schnitt');
    await proposeCuts(root, config, slug, {now: T0});
    const state = await addManualCut(root, config, slug, {startSec: 4.0, endSec: 5.8, reason: 'Abschied weglassen'}, {now: T1});
    expect(state.id).toBe('s02');
    expect(state.plan.proposals.find((proposal) => proposal.id === 's02')).toMatchObject({
      kind: 'manuell',
      source: 'nutzer',
      decision: 'entfernt',
      reason: 'Abschied weglassen',
      text: "Das war's.",
      sentenceIds: [2],
    });
    await expect(addManualCut(root, config, slug, {startSec: 5, endSec: 5.8, reason: 'x'}, {now: T2})).rejects.toThrow(/mitten im Wort/);
    await expect(addManualCut(root, config, slug, {startSec: 5.8, endSec: 9, reason: 'x'}, {now: T2})).rejects.toThrow(/nicht ganz im Video/);
  });
});

describe('approveCutPlan', () => {
  it('verweigert die Freigabe, solange Vorschläge offen sind', async () => {
    const {slug} = await newProject('Offen');
    await proposeCuts(root, config, slug, {now: T0});
    await expect(approveCutPlan(root, config, slug, {now: T1})).rejects.toThrow(/s01/);
    expect((await loadCutPlan(root, slug))!.approval.status).toBe('offen');
  });

  it('gibt frei und legt den freigegebenen Stand nummeriert ab', async () => {
    const {slug, paths} = await newProject('Freigabe');
    await proposeCuts(root, config, slug, {now: T0});
    await decideCuts(root, config, slug, 'alle', 'entfernt', {now: T1});

    const first = await approveCutPlan(root, config, slug, {now: T2});

    expect(first.plan.approval).toEqual({status: 'freigegeben', approvedAt: T2});
    expect(first.snapshot).toBe(path.join(paths.analysisDir, 'schnittplan-freigabe-v001.json'));
    expect(await readJson(first.snapshot)).toEqual(first.plan);
    expect(await fs.readFile(path.join(paths.analysisDir, 'schnittplan-freigabe-v001.txt'), 'utf8')).toMatch(/freigegeben am 07\.12\.2026/);

    await decideCuts(root, config, slug, ['s01'], 'behalten', {now: T3});
    const second = await approveCutPlan(root, config, slug, {now: T3});
    expect(second.snapshot).toBe(path.join(paths.analysisDir, 'schnittplan-freigabe-v002.json'));
    expect((await readJson(first.snapshot)).proposals[0].decision).toBe('entfernt');
  });

  it('verweigert die Freigabe, wenn die Schnitte das ganze Video entfernen würden', async () => {
    const {slug} = await newProject('Alles weg');
    await proposeCuts(root, config, slug, {now: T0});
    await addManualCut(root, config, slug, {startSec: 0, endSec: 6, reason: 'alles'}, {now: T1});
    await decideCuts(root, config, slug, 'alle', 'entfernt', {now: T1});
    await expect(approveCutPlan(root, config, slug, {now: T2})).rejects.toThrow(/ganze Video/);
    expect((await loadCutPlan(root, slug))!.approval.status).toBe('offen');
  });
});
