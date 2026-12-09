import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {run} from '../../src/services/exec';
import {cachedProbe, probeFile} from '../../src/services/ffmpeg/probe';
import {fingerprintFile, writeJsonAtomic} from '../../src/services/files';
import {
  approveMontageProject,
  createMontageProject,
  inspectMontage,
  isMontage,
  listMontages,
  loadMontage,
  readMontage,
} from '../../src/services/montage/montage';
import {projectPaths} from '../../src/services/paths';
import {importVideo} from '../../src/services/projects/importVideo';
import {listProjects} from '../../src/services/projects/store';
import type {Montage} from '../../src/shared/montage';
import type {Transcript} from '../../src/shared/transcript';
import {testConfig} from '../testConfig';

// Die Schnittliste einer Montage vom Anlegen bis zur Freigabe. Echtes FFmpeg, zwei kleine Clips von je 6 s.
// Die Transkripte sind von Hand geschrieben: Wörter bei 0,2 bis 1,8 s und bei 4,2 bis 5,6 s.
const config = testConfig;

const T0 = '2026-12-08T10:00:00.000Z';
const T1 = '2026-12-08T10:05:00.000Z';
const T2 = '2026-12-08T10:10:00.000Z';
const T3 = '2026-12-08T10:15:00.000Z';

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
let clipA: string;
let clipB: string;

const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));

/** Schreibt Ausschnitte in die Schnittliste, so wie es der Nutzer oder Claude in einem Video-Thread von Hand tut. */
async function writeClips(slug: string, clips: Montage['clips'], extra: Partial<Montage> = {}): Promise<void> {
  const file = projectPaths(root, slug).montageFile;
  await writeJsonAtomic(file, {...(await readJson(file)), clips, ...extra});
}

const twoClips: Montage['clips'] = [
  {id: 'c01', project: 'clip-a', startSec: 0, endSec: 2, note: 'Begrüßung'},
  {id: 'c02', project: 'clip-b', startSec: 4, endSec: 6, note: ''},
];

async function newMontage(name: string, clips: Montage['clips'] = twoClips): Promise<string> {
  const montage = await createMontageProject(root, name, {now: T0});
  await writeClips(montage.id, clips);
  return montage.id;
}

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio montage ü-'));
  root = path.join(workDir, 'studio');
  await fs.mkdir(root, {recursive: true});
  const clip = path.join(workDir, 'Clip mit Ton.mp4');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    clip,
  ]);
  clipA = (await importVideo(root, config, {sourcePath: clip, name: 'Clip A'})).id;
  clipB = (await importVideo(root, config, {sourcePath: clip, name: 'Clip B'})).id;
  await writeJsonAtomic(projectPaths(root, clipA).transcriptJson, transcriptAt(T0));
  await writeJsonAtomic(projectPaths(root, clipB).transcriptJson, transcriptAt(T0));
});

afterAll(async () => {
  await fs.rm(workDir, {recursive: true, force: true});
});

describe('createMontageProject', () => {
  it('legt eine leere, nicht freigegebene Schnittliste an, die kein gewöhnliches Projekt ist', async () => {
    const montage = await createMontageProject(root, 'Mein Zusammenschnitt', {now: T0});
    const paths = projectPaths(root, montage.id);

    expect(montage).toMatchObject({id: 'mein-zusammenschnitt', name: 'Mein Zusammenschnitt', createdAt: T0, clips: []});
    expect(montage.approval.status).toBe('offen');
    expect(await readJson(paths.montageFile)).toEqual(montage);
    await expect(fs.access(paths.projectFile)).rejects.toThrow();
    expect(await isMontage(root, montage.id)).toBe(true);
    expect(await isMontage(root, clipA)).toBe(false);
    expect((await listProjects(root)).map((project) => project.id).sort()).toEqual(['clip-a', 'clip-b']);
  });

  it('ersetzt nie eine vorhandene Schnittliste: Ein vergebener Name wird durchnummeriert', async () => {
    const first = await createMontageProject(root, 'Doppelt', {now: T0});
    await writeClips(first.id, twoClips);

    const second = await createMontageProject(root, 'Doppelt', {now: T1});

    expect(second.id).toBe('doppelt-2');
    expect((await loadMontage(root, first.id)).clips).toHaveLength(2);
  });

  it('vergibt keinen Namen, den schon ein Clip-Projekt trägt', async () => {
    const montage = await createMontageProject(root, 'Clip A', {now: T0});
    expect(montage.id).toBe('clip-a-2');
  });
});

describe('loadMontage', () => {
  it('sagt, wenn es die Montage nicht gibt oder der Name ein Clip-Projekt ist', async () => {
    await expect(loadMontage(root, 'gibt-es-nicht')).rejects.toThrow(/Montage nicht gefunden: gibt-es-nicht/);
    await expect(loadMontage(root, clipA)).rejects.toThrow(/Montage nicht gefunden/);
  });

  it('nennt bei einer von Hand beschädigten Schnittliste die Stelle', async () => {
    const slug = await newMontage('Kaputt');
    const file = projectPaths(root, slug).montageFile;

    await fs.writeFile(file, '{"version": 1,', 'utf8');
    await expect(loadMontage(root, slug)).rejects.toThrow(/montage\.json von "kaputt" ist kein gültiges JSON/);

    await writeJsonAtomic(file, {...createEmpty(slug), clips: [{id: 'c01', project: 'clip-a', startSec: 3, endSec: 2}]});
    await expect(loadMontage(root, slug)).rejects.toThrow(/montage\.json von "kaputt" ist ungültig[\s\S]*clips[\s\S]*nach seinem Beginn enden/);

    await writeJsonAtomic(file, {...createEmpty('anders')});
    await expect(loadMontage(root, slug)).rejects.toThrow(/Kennung "anders"[\s\S]*Ordner "kaputt"/);
  });

  it('glaubt einer von Hand eingetragenen Freigabe ohne Fingerabdruck nicht', async () => {
    const slug = await newMontage('Geschummelt');
    const file = projectPaths(root, slug).montageFile;
    await writeJsonAtomic(file, {...(await readJson(file)), approval: {status: 'freigegeben'}});

    await expect(loadMontage(root, slug)).rejects.toThrow(/studio montage approve/);
  });
});

const createEmpty = (id: string) => ({version: 1, id, name: 'Kaputt', createdAt: T0, clips: [], approval: {status: 'offen'}});

describe('readMontage', () => {
  it('prüft die Schnittliste gegen Arbeitskopien und Transkripte und schreibt die lesbare Ansicht', async () => {
    const slug = await newMontage('Lesen');
    const paths = projectPaths(root, slug);
    const before = await fingerprintFile(projectPaths(root, clipA).workingVideo);

    const state = await readMontage(root, config, slug);

    expect(state.check.errors).toBe(0);
    expect(state.check.renderable).toBe(true);
    expect(state.check.timeline?.durationInFrames).toBe(120);
    expect(state.check.clips.map((clip) => clip.text)).toEqual(['Hallo zusammen.', "Das war's."]);
    expect(state.approval).toMatchObject({approved: false, reason: 'offen'});
    expect(state.current.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(state.current.basis).toEqual([
      {project: 'clip-a', projectCreatedAt: expect.any(String), transcriptCreatedAt: T0, wordCount: 4},
      {project: 'clip-b', projectCreatedAt: expect.any(String), transcriptCreatedAt: T0, wordCount: 4},
    ]);
    expect(state.text).toContain('Schnittliste "Lesen" (lesen)');
    expect(state.text).toContain('c01');
    expect((await fs.readFile(paths.montageReviewFile, 'utf8')).trimEnd()).toBe(state.text);

    // Gelesen wird nur: Die Arbeitskopie bleibt, wie sie ist, und im Clip-Projekt entsteht nichts Neues.
    expect(await fingerprintFile(projectPaths(root, clipA).workingVideo)).toEqual(before);
    expect((await fs.readdir(projectPaths(root, clipA).dir)).sort()).toEqual(['media', 'project.json', 'transcript.json']);
  });

  it('meldet eine Grenze mitten im Wort als Fehler und zeigt die Liste trotzdem', async () => {
    const slug = await newMontage('Im Wort', [{id: 'c01', project: 'clip-a', startSec: 0.5, endSec: 2, note: ''}]);

    const state = await readMontage(root, config, slug);

    expect(state.check.errors).toBe(1);
    expect(state.check.renderable).toBe(true);
    expect(state.check.findings[0]).toMatchObject({level: 'fehler', code: 'wort', clipId: 'c01'});
    expect(state.text).toContain('FEHLER');
    expect(state.text).toContain('„Hallo“');
  });

  it('meldet ein unbekanntes Projekt und einen Clip ohne Transkript', async () => {
    const clip = path.join(workDir, 'Clip mit Ton.mp4');
    const silent = (await importVideo(root, config, {sourcePath: clip, name: 'Ohne Text'})).id;
    const slug = await newMontage('Lücken', [
      {id: 'c01', project: 'gibt-es-nicht', startSec: 0, endSec: 2, note: ''},
      {id: 'c02', project: silent, startSec: 0, endSec: 2, note: ''},
    ]);

    const state = await readMontage(root, config, slug);

    expect(state.check.renderable).toBe(false);
    expect(state.check.findings.map((finding) => [finding.level, finding.code])).toEqual([
      ['fehler', 'projekt-fehlt'],
      ['hinweis', 'kein-transkript'],
    ]);
    expect(state.current.basis.map((entry) => [entry.project, entry.transcriptCreatedAt, entry.wordCount])).toEqual([[silent, null, 0]]);
  });

  it('lehnt eine Montage als Clip ab: Eine Montage setzt Clips zusammen, keine Montagen', async () => {
    const inner = await newMontage('Innen');
    const slug = await newMontage('Außen', [{id: 'c01', project: inner, startSec: 0, endSec: 2, note: ''}]);

    const state = await readMontage(root, config, slug);

    expect(state.check.findings[0]).toMatchObject({level: 'fehler', code: 'projekt-fehlt'});
  });
});

describe('approveMontageProject', () => {
  it('gibt den jetzigen Stand frei, hält fest, worauf sich die Freigabe bezieht, und legt ihn nummeriert ab', async () => {
    const slug = await newMontage('Freigabe');
    const paths = projectPaths(root, slug);

    const state = await approveMontageProject(root, config, slug, {now: T1});

    expect(state.approval).toEqual({approved: true, approvedAt: T1});
    const saved = await loadMontage(root, slug);
    expect(saved.approval).toEqual({status: 'freigegeben', approvedAt: T1, fingerprint: state.current.fingerprint, basis: state.current.basis, material: []});
    expect(saved.clips).toEqual(twoClips);
    expect(state.archivedTo).toBe(path.join(paths.analysisDir, 'schnittliste-freigabe-v001.json'));
    expect(await readJson(state.archivedTo)).toEqual(saved);
    const archivedText = await fs.readFile(path.join(paths.analysisDir, 'schnittliste-freigabe-v001.txt'), 'utf8');
    expect(archivedText).toContain('freigegeben');
    expect((await fs.readFile(paths.montageReviewFile, 'utf8')).trimEnd()).toBe(state.text);
    expect((await readMontage(root, config, slug)).approval).toEqual({approved: true, approvedAt: T1});
  });

  it('gibt nichts frei, solange die Prüfung einen Fehler meldet', async () => {
    const slug = await newMontage('Mit Fehler', [{id: 'c01', project: 'clip-a', startSec: 0.5, endSec: 2, note: ''}]);

    await expect(approveMontageProject(root, config, slug, {now: T1})).rejects.toThrow(/nicht freigegeben[\s\S]*mitten im Wort „Hallo“/);

    expect((await loadMontage(root, slug)).approval.status).toBe('offen');
    expect(await fs.readdir(projectPaths(root, slug).analysisDir)).toEqual(['schnittliste.txt']);
  });

  it('gibt eine leere Schnittliste nicht frei', async () => {
    const slug = await newMontage('Leer', []);
    await expect(approveMontageProject(root, config, slug, {now: T1})).rejects.toThrow(/keinen Ausschnitt/);
  });

  it('gilt nur für den freigegebenen Stand: Eine Änderung von Hand nimmt die Freigabe zurück', async () => {
    const slug = await newMontage('Geändert');
    await approveMontageProject(root, config, slug, {now: T1});

    await writeClips(slug, [twoClips[0], {...twoClips[1], endSec: 5.8}]);
    const changed = await readMontage(root, config, slug);

    expect(changed.approval).toMatchObject({approved: false, reason: 'geaendert'});
    expect(changed.text).toContain('geändert');

    // Die erneute Freigabe bekommt die nächste Nummer, die erste bleibt liegen.
    const again = await approveMontageProject(root, config, slug, {now: T2});
    expect(path.basename(again.archivedTo)).toBe('schnittliste-freigabe-v002.json');
    expect((await readJson(path.join(projectPaths(root, slug).analysisDir, 'schnittliste-freigabe-v001.json'))).approval.approvedAt).toBe(T1);
  });

  it('gilt nicht mehr, wenn ein Clip neu transkribiert wurde', async () => {
    const clip = path.join(workDir, 'Clip mit Ton.mp4');
    const own = (await importVideo(root, config, {sourcePath: clip, name: 'Eigener Clip'})).id;
    await writeJsonAtomic(projectPaths(root, own).transcriptJson, transcriptAt(T0));
    const slug = await newMontage('Veraltet', [{id: 'c01', project: own, startSec: 0, endSec: 2, note: ''}]);
    await approveMontageProject(root, config, slug, {now: T1});

    await writeJsonAtomic(projectPaths(root, own).transcriptJson, transcriptAt(T3));
    const state = await readMontage(root, config, slug);

    expect(state.approval).toMatchObject({approved: false, reason: 'veraltet'});
    expect(state.approval.approved === false && state.approval.message).toContain(own);
  });
});

describe('Messungen der Dateien', () => {
  it('misst über die mitgegebene Messung: Mit Gedächtnis wird eine unveränderte Arbeitskopie nur einmal gemessen', async () => {
    const slug = await newMontage('Gedächtnis');
    const measured: string[] = [];
    const probe = cachedProbe(async (file, ffprobe) => {
      // projects/<clip>/media/working.mp4
      measured.push(path.basename(path.dirname(path.dirname(file))));
      return probeFile(file, ffprobe);
    });
    const first = await inspectMontage(root, config, slug, {probe});
    const second = await inspectMontage(root, config, slug, {probe});

    expect(measured).toEqual(['clip-a', 'clip-b']);
    expect(second.check).toEqual(first.check);
    expect(second.sources.get('clip-a')!.working).toEqual(first.sources.get('clip-a')!.working);
  });
});

describe('listMontages', () => {
  it('listet alle Montagen, neueste zuerst, und keine Clip-Projekte', async () => {
    const montages = await listMontages(root);
    const ids = montages.map((montage) => montage.id);

    expect(ids).toContain('freigabe');
    expect(ids).not.toContain('clip-a');
    expect(ids).not.toContain('kaputt');
    expect([...montages].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((montage) => montage.id)).toEqual(ids);
  });
});
