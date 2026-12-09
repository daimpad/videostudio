import fs from 'node:fs/promises';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {StudioServices} from '../../src/server/app';
import {run} from '../../src/services/exec';
import {writeJsonAtomic} from '../../src/services/files';
import {inspectMontage} from '../../src/services/montage/montage';
import {projectPaths} from '../../src/services/paths';
import type {RenderProjectResult} from '../../src/services/render/renderProject';
import type {JobState, MontageBundle, MontageContent, MontageResponse, MontageSourceBundle, MontageSummary, ProjectSummary} from '../../src/shared/api';
import type {Montage} from '../../src/shared/montage';
import {buildMontagePreview} from '../../src/ui/montagePreview';
import {testConfig} from '../testConfig';
import {createTestProject, startTestStudio, type TestStudio} from './serverHelpers';

// Montagen über die Schnittstelle der Oberfläche: anlegen, Schnittliste speichern, Material hochladen, freigeben, rendern.
// Zwei kleine Clips mit echtem FFmpeg, der Renderer ist eine Attrappe. Die Transkripte: "Hallo und willkommen." von 0,2 bis 1,4 s,
// "Jetzt geht es los." von 4,2 bis 5,8 s, jedes Wort 0,4 s lang.

let studio: TestStudio;
const renderCalls: {slug: string; draft: boolean}[] = [];

const twoClips: Montage['clips'] = [
  {id: 'c01', project: 'clip-a', startSec: 0, endSec: 2, note: 'Begrüßung'},
  {id: 'c02', project: 'clip-b', startSec: 4, endSec: 6, note: ''},
];
/** Beginnt bei 0,4 s mitten im Wort "Hallo" (0,2 bis 0,6 s). */
const cutInWord: Montage['clips'] = [{id: 'c01', project: 'clip-a', startSec: 0.4, endSec: 2, note: ''}];

const content = (clips: Montage['clips'], extra: Partial<MontageContent> = {}): MontageContent => ({
  clips,
  lowerThirds: [],
  textOverlays: [],
  audio: [],
  effects: [],
  images: [],
  ...extra,
});

const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));
const montageFile = (slug: string) => projectPaths(studio.root, slug).montageFile;
const bundleOf = async (slug: string) => (await studio.json<MontageResponse>(`/api/montages/${slug}`)).bundle;

async function newMontage(name: string): Promise<MontageBundle> {
  const response = await studio.request('/api/montages', {json: {name}});
  expect(response.status).toBe(201);
  return ((await response.json()) as MontageResponse).bundle;
}

/** Speichert die Schnittliste so, wie die Oberfläche es tut: mit dem Stand, auf dem die Änderung beruht. */
const save = (bundle: MontageBundle, next: MontageContent) =>
  studio.request(`/api/montages/${bundle.montage.id}/list`, {method: 'PUT', json: {base: bundle.fingerprint, content: next}});

async function saved(bundle: MontageBundle, next: MontageContent): Promise<MontageBundle> {
  const response = await save(bundle, next);
  const body = await response.json();
  if (response.status !== 200) throw new Error(`${response.status}: ${JSON.stringify(body)}`);
  return (body as MontageResponse).bundle;
}

async function withClips(name: string, clips: Montage['clips'] = twoClips): Promise<MontageBundle> {
  return saved(await newMontage(name), content(clips));
}

const startJob = async (pathname: string, json: unknown = {}): Promise<JobState> => {
  const response = await studio.request(pathname, {json});
  const body = await response.json();
  if (response.status !== 202) throw new Error(`${response.status} ${pathname}: ${JSON.stringify(body)}`);
  return body.job;
};

/** Ein Sinuston als WAV-Datei, wie ihn der Nutzer als Geräusch hochladen würde. */
async function toneBytes(name: string, frequency: number, seconds: number): Promise<Buffer> {
  const file = path.join(studio.root, 'quelle', name);
  await fs.mkdir(path.dirname(file), {recursive: true});
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=48000`, '-t', String(seconds), file]);
  return fs.readFile(file);
}

const upload = (slug: string, name: string, bytes: Buffer) =>
  studio.request(`/api/montages/${slug}/material?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/octet-stream'},
    body: new Uint8Array(bytes),
  });

beforeAll(async () => {
  const renderMontage: StudioServices['renderMontage'] = async (root, _config, slug, options) => {
    renderCalls.push({slug, draft: options?.draft ?? false});
    options?.onProgress?.('rendern', 50);
    const paths = projectPaths(root, slug);
    const output = path.join(options?.draft ? paths.rendersDir : paths.outputDir, `${slug}${options?.draft ? '-entwurf' : ''}-v001.mp4`);
    await fs.mkdir(path.dirname(output), {recursive: true});
    await fs.writeFile(output, 'video');
    return {output, subtitles: null, reportFile: '', report: {verification: {ok: true, problems: []}, warnings: ['Hinweis']}, qc: null, qcError: null} as unknown as RenderProjectResult;
  };
  studio = await startTestStudio({renderMontage});
  await createTestProject(studio.root, 'Clip A');
  await createTestProject(studio.root, 'Clip B');
});

afterAll(async () => {
  await studio.close();
});

describe('Montagen in der Übersicht', () => {
  it('legt eine Montage an und listet sie getrennt von den Projekten', async () => {
    const bundle = await newMontage('Mein Zusammenschnitt');
    expect(bundle.montage).toMatchObject({id: 'mein-zusammenschnitt', name: 'Mein Zusammenschnitt', clips: [], approval: {status: 'offen'}});
    expect(bundle.approval).toMatchObject({approved: false, reason: 'offen'});
    expect(bundle.file).toBe(montageFile('mein-zusammenschnitt'));

    const montages = await studio.json<MontageSummary[]>('/api/montages');
    expect(montages.find((entry) => entry.id === 'mein-zusammenschnitt')).toMatchObject({name: 'Mein Zusammenschnitt', clips: 0, exports: 0, problem: null});
    const projects = await studio.json<ProjectSummary[]>('/api/projects');
    expect(projects.map((project) => project.id).sort()).toEqual(['clip-a', 'clip-b']);
  });

  it('verlangt einen Namen', async () => {
    const response = await studio.request('/api/montages', {json: {name: '   '}});
    expect(response.status).toBe(400);
  });

  it('zeigt eine unlesbare Schnittliste in der Liste und sagt beim Öffnen, was nicht stimmt', async () => {
    const bundle = await newMontage('Kaputt');
    await fs.writeFile(montageFile(bundle.montage.id), '{"version": 1, ', 'utf8');
    const entry = (await studio.json<MontageSummary[]>('/api/montages')).find((candidate) => candidate.id === 'kaputt');
    expect(entry).toMatchObject({name: 'kaputt', clips: null});
    expect(entry!.problem).toMatch(/kein gültiges JSON/);
    const response = await studio.request('/api/montages/kaputt');
    expect(response.status).toBe(422);
    expect((await response.json()).error).toMatch(/kein gültiges JSON/);
  });

  it('kennt nur Montagen: Ein Clip-Projekt ist unter dieser Adresse nicht zu finden, und umgekehrt', async () => {
    await newMontage('Getrennt');
    expect((await studio.request('/api/montages/clip-a')).status).toBe(404);
    expect((await studio.request('/api/montages/gibt-es-nicht')).status).toBe(404);
    expect((await studio.request('/api/projects/getrennt')).status).toBe(404);
  });
});

describe('Schnittliste speichern', () => {
  it('speichert die Ausschnitte und liefert, was die Vorschau braucht', async () => {
    const bundle = await withClips('Speichern');
    expect(bundle.montage.clips).toEqual(twoClips);
    expect(bundle.sources.map((source) => source.project)).toEqual(['clip-a', 'clip-b']);
    const source = bundle.sources[0];
    expect(source).toMatchObject({exists: true, sourceFrames: 180});
    // Der Testclip ist 360 × 640 groß, die Arbeitskopie behält das.
    expect(source.working?.video).toMatchObject({displayWidth: 360, displayHeight: 640});
    expect(source.transcript?.sentences.map((sentence) => sentence.text)).toEqual(['Hallo und willkommen.', 'Jetzt geht es los.']);
    // Die Arbeitskopie kommt vom Medienserver, der sie auch dem Export liefert.
    const video = await fetch(source.videoUrl!, {headers: {Range: 'bytes=0-15'}});
    expect(video.status).toBe(206);
    await video.arrayBuffer();
    expect(bundle.design.captions.fontFamily).toBeTruthy();
    expect(bundle.edit.captions.enabled).toBe(true);

    const onDisk = await readJson(montageFile('speichern'));
    expect(onDisk.clips).toEqual(twoClips);
  });

  it('lässt Kennung, Name, Anlagezeit und Freigabe, wie sie sind', async () => {
    const created = await newMontage('Unberührt');
    const before = await readJson(montageFile('unberuehrt'));
    await saved(created, content(twoClips));
    const after = await readJson(montageFile('unberuehrt'));
    expect({id: after.id, name: after.name, createdAt: after.createdAt, version: after.version, approval: after.approval}).toEqual({
      id: before.id,
      name: before.name,
      createdAt: before.createdAt,
      version: before.version,
      approval: before.approval,
    });
  });

  it('nimmt mit der Schnittliste keine Freigabe und keinen neuen Namen an', async () => {
    const created = await newMontage('Nur Inhalt');
    const before = await fs.readFile(montageFile('nur-inhalt'), 'utf8');
    const approval = {status: 'freigegeben', approvedAt: '2026-12-09T10:00:00.000Z', fingerprint: 'x', basis: [], material: []};
    for (const extra of [{approval}, {name: 'Anders'}, {id: 'anders'}]) {
      const response = await save(created, {...content(twoClips), ...extra} as MontageContent);
      expect(response.status).toBe(400);
    }
    expect(await fs.readFile(montageFile('nur-inhalt'), 'utf8')).toBe(before);
  });

  it('weist eine ungültige Schnittliste ab und nennt, was nicht stimmt', async () => {
    const created = await newMontage('Ungültig');
    const before = await fs.readFile(montageFile('ungueltig'), 'utf8');
    const backwards = await save(created, content([{id: 'c01', project: 'clip-a', startSec: 3, endSec: 2, note: ''}]));
    expect(backwards.status).toBe(400);
    expect((await backwards.json()).error).toMatch(/muss nach seinem Beginn enden/);
    const orphan = await save(created, content(twoClips, {textOverlays: [{id: 't1', clip: 'c09', offsetSec: 0, durationSec: 1, text: 'Hallo'}]}));
    expect(orphan.status).toBe(400);
    expect((await orphan.json()).error).toMatch(/Den Ausschnitt c09 gibt es in der Schnittliste nicht/);
    expect(await fs.readFile(montageFile('ungueltig'), 'utf8')).toBe(before);
  });

  it('überschreibt nichts, was inzwischen von Hand geändert wurde', async () => {
    const opened = await withClips('Von Hand');
    const file = montageFile('von-hand');
    // Jemand ändert die Datei, während die Oberfläche noch den alten Stand zeigt.
    await writeJsonAtomic(file, {...(await readJson(file)), clips: [twoClips[1]]});
    const response = await save(opened, content([twoClips[0]]));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/außerhalb der Oberfläche geändert/);
    expect((await readJson(file)).clips).toEqual([twoClips[1]]);
    // Mit dem neu geladenen Stand geht es weiter.
    const reloaded = await bundleOf('von-hand');
    expect((await saved(reloaded, content(twoClips))).montage.clips).toEqual(twoClips);
  });

  it('hebt einen Stand auf, den die Oberfläche nicht selbst geschrieben hat, bevor sie ihn ersetzt', async () => {
    const dir = projectPaths(studio.root, 'sicherung').analysisDir;
    const kept = async () => (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => name.startsWith('schnittliste-vor-aenderung')).sort();
    // Eine neue, noch leere Schnittliste zu füllen und weiter zu ändern, ersetzt nichts, was nicht aus der Oberfläche kam.
    const filled = await withClips('Sicherung');
    await saved(filled, content([twoClips[0]]));
    expect(await kept()).toEqual([]);

    // Jemand schreibt die Datei von Hand. Die nächste Änderung aus der Oberfläche hebt diesen Stand vorher auf.
    const file = montageFile('sicherung');
    await writeJsonAtomic(file, {...(await readJson(file)), clips: [twoClips[1]]});
    const byHand = await fs.readFile(file, 'utf8');
    const changed = await saved(await bundleOf('sicherung'), content(twoClips));
    expect(await kept()).toEqual(['schnittliste-vor-aenderung-v001.json']);
    expect(await fs.readFile(path.join(dir, 'schnittliste-vor-aenderung-v001.json'), 'utf8')).toBe(byHand);

    // Was die Oberfläche selbst geschrieben hat, ersetzt sie danach ohne weitere Kopie.
    await saved(changed, content([twoClips[0]]));
    expect(await kept()).toEqual(['schnittliste-vor-aenderung-v001.json']);
  });

  it('hebt nichts auf, wenn sich am Inhalt nichts ändert', async () => {
    const dir = projectPaths(studio.root, 'unveraendert').analysisDir;
    await withClips('Unveraendert');
    const file = montageFile('unveraendert');
    await writeJsonAtomic(file, {...(await readJson(file)), clips: [twoClips[1]]});
    await saved(await bundleOf('unveraendert'), content([twoClips[1]]));
    expect((await fs.readdir(dir).catch(() => [] as string[])).filter((name) => name.startsWith('schnittliste-vor-aenderung'))).toEqual([]);
  });

  it('rechnet in der Oberfläche dieselbe Prüfung wie der Dienst', async () => {
    const bundle = await saved(await newMontage('Gleiche Prüfung'), content([...cutInWord, twoClips[1]]));
    const state = await inspectMontage(studio.root, testConfig, 'gleiche-pruefung');
    const preview = buildMontagePreview(bundle, bundle.montage, [], 30);
    expect(preview.check.findings).toEqual(state.check.findings);
    expect(preview.check.errors).toBe(1);
    expect(preview.check.timeline).toEqual(state.check.timeline);
    expect(preview.props?.clips.map((clip) => clip.videoSrc)).toEqual(bundle.sources.map((source) => source.videoUrl));
  });
});

describe('Clips zur Auswahl', () => {
  it('liefert zu einem Clip-Projekt, was die Montage von ihm braucht', async () => {
    const source = await studio.json<MontageSourceBundle>('/api/montage-sources/clip-b');
    expect(source).toMatchObject({project: 'clip-b', exists: true, sourceFrames: 180});
    expect(source.videoUrl).toMatch(/^http:\/\/127\.0\.0\.1:/);
    expect(source.transcript?.words).toHaveLength(7);
  });

  it('kennt nur Clip-Projekte', async () => {
    await newMontage('Kein Clip');
    expect((await studio.request('/api/montage-sources/kein-clip')).status).toBe(404);
    expect((await studio.request('/api/montage-sources/gibt-es-nicht')).status).toBe(404);
  });
});

describe('Freigabe', () => {
  it('gibt den Stand frei, der zu sehen war, und legt ihn ab', async () => {
    const bundle = await withClips('Freigabe');
    const response = await studio.json<MontageResponse & {archivedTo: string}>('/api/montages/freigabe/approve', {json: {fingerprint: bundle.fingerprint}});
    expect(response.bundle.approval).toMatchObject({approved: true});
    expect((await readJson(montageFile('freigabe'))).approval).toMatchObject({status: 'freigegeben', fingerprint: bundle.fingerprint});
    expect(path.basename(response.archivedTo)).toBe('schnittliste-freigabe-v001.json');
    await fs.access(response.archivedTo);
  });

  it('nimmt die Freigabe mit jeder Änderung zurück und kennt den freigegebenen Stand wieder', async () => {
    const bundle = await withClips('Zurück');
    const approved = (await studio.json<MontageResponse>('/api/montages/zurueck/approve', {json: {fingerprint: bundle.fingerprint}})).bundle;
    const changed = await saved(approved, content([twoClips[1], twoClips[0]]));
    expect(changed.approval).toMatchObject({approved: false, reason: 'geaendert'});
    const back = await saved(changed, content(twoClips));
    expect(back.approval).toMatchObject({approved: true});
  });

  it('gibt nichts frei, was die Prüfung als Fehler meldet', async () => {
    const bundle = await withClips('Im Wort', cutInWord);
    const response = await studio.request('/api/montages/im-wort/approve', {json: {fingerprint: bundle.fingerprint}});
    expect(response.status).toBe(409);
    const message = (await response.json()).error as string;
    expect(message).toMatch(/Prüfung meldet einen Fehler/);
    expect(message).toMatch(/Hallo/);
    expect((await readJson(montageFile('im-wort'))).approval.status).toBe('offen');
  });

  it('gibt nicht frei, wenn die Datei inzwischen etwas anderes enthält als die Oberfläche zeigt', async () => {
    const bundle = await withClips('Anderer Stand');
    const file = montageFile('anderer-stand');
    await writeJsonAtomic(file, {...(await readJson(file)), clips: [twoClips[0]]});
    const response = await studio.request('/api/montages/anderer-stand/approve', {json: {fingerprint: bundle.fingerprint}});
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/außerhalb der Oberfläche geändert/);
    expect((await readJson(file)).approval.status).toBe('offen');
  });
});

describe('Ton und Bilder', () => {
  it('legt eine hochgeladene Tondatei als Kopie ins Material und nennt Länge und Adresse', async () => {
    const bundle = await withClips('Material');
    const bytes = await toneBytes('ton.wav', 440, 1);
    const response = await upload('material', 'Mein Ton.wav', bytes);
    expect(response.status).toBe(200);
    const body = (await response.json()) as MontageResponse & {file: string};
    expect(body.file).toBe('Mein Ton.wav');
    const entry = body.bundle.material.find((candidate) => candidate.file === 'Mein Ton.wav')!;
    expect(entry).toMatchObject({kind: 'ton', picture: null, sizeBytes: bytes.length});
    expect(entry.durationSec).toBeCloseTo(1, 1);
    const fetched = await fetch(entry.url);
    expect(fetched.status).toBe(200);
    expect(Buffer.from(await fetched.arrayBuffer()).equals(bytes)).toBe(true);
    expect(await fs.readFile(path.join(projectPaths(studio.root, 'material').materialDir, 'Mein Ton.wav'))).toEqual(bytes);

    // Die Tonspur lässt sich danach eintragen, die Freigabe gilt dann auch für diese Datei.
    const withSound = await saved(body.bundle, content(twoClips, {audio: [{id: 'a1', clip: 'c01', offsetSec: 0, file: 'Mein Ton.wav', fromSec: 0, gainDb: -6, fadeInSec: 0, fadeOutSec: 0, note: ''}]}));
    const approved = (await studio.json<MontageResponse>('/api/montages/material/approve', {json: {fingerprint: withSound.fingerprint}})).bundle;
    expect(approved.montage.approval.material).toEqual([{file: 'Mein Ton.wav', sizeBytes: bytes.length, sha256: expect.any(String)}]);
    expect(bundle.material).toEqual([]);
  });

  it('ersetzt nie eine vorhandene Datei: Dieselbe bleibt, eine andere bekommt eine Nummer', async () => {
    await newMontage('Nie ersetzen');
    const first = await toneBytes('erst.wav', 440, 1);
    const other = await toneBytes('anders.wav', 880, 1);
    expect(((await (await upload('nie-ersetzen', 'klang.wav', first)).json()) as {file: string}).file).toBe('klang.wav');
    expect(((await (await upload('nie-ersetzen', 'klang.wav', first)).json()) as {file: string}).file).toBe('klang.wav');
    const second = (await (await upload('nie-ersetzen', 'klang.wav', other)).json()) as MontageResponse & {file: string};
    expect(second.file).toBe('klang-2.wav');
    expect(second.bundle.material.map((entry) => entry.file)).toEqual(['klang-2.wav', 'klang.wav']);
    const dir = projectPaths(studio.root, 'nie-ersetzen').materialDir;
    expect(await fs.readFile(path.join(dir, 'klang.wav'))).toEqual(first);
    expect((await fs.readdir(dir)).sort()).toEqual(['klang-2.wav', 'klang.wav']);
  });

  it('nimmt nur Ton und Bilder an, die sich lesen lassen', async () => {
    await newMontage('Nur Lesbares');
    const text = await upload('nur-lesbares', 'notiz.txt', Buffer.from('Hallo'));
    expect(text.status).toBe(400);
    const broken = await upload('nur-lesbares', 'kaputt.wav', Buffer.from('das ist kein Ton'));
    expect(broken.status).toBe(400);
    expect((await broken.json()).error).toMatch(/lässt sich nicht als Ton lesen/);
    expect(await fs.readdir(projectPaths(studio.root, 'nur-lesbares').materialDir).catch(() => [])).toEqual([]);
  });
});

describe('Entwurf und fertiges Video', () => {
  it('rendert einen Entwurf auch ohne Freigabe, als Auftrag mit Fortschritt', async () => {
    renderCalls.length = 0;
    await withClips('Entwurf');
    const job = await studio.finished(await startJob('/api/montages/entwurf/render', {quality: 'entwurf'}));
    expect(job).toMatchObject({kind: 'export', project: 'entwurf', status: 'fertig', result: {fileName: 'entwurf-entwurf-v001.mp4', verified: true, warnings: ['Hinweis'], qc: null}});
    expect(job.label).toMatch(/Entwurf rendern: Entwurf/);
    expect(renderCalls).toEqual([{slug: 'entwurf', draft: true}]);

    const outputs = (await bundleOf('entwurf')).outputs;
    expect(outputs.map((output) => output.kind)).toEqual(['entwurf']);
    const file = await studio.request(outputs[0].url);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe('video');
  });

  it('exportiert das fertige Video erst nach der Freigabe', async () => {
    renderCalls.length = 0;
    const bundle = await withClips('Fertig');
    const early = await studio.request('/api/montages/fertig/render', {json: {quality: 'final'}});
    expect(early.status).toBe(409);
    expect((await early.json()).error).toMatch(/nicht freigegeben/);
    expect(renderCalls).toEqual([]);

    await studio.json('/api/montages/fertig/approve', {json: {fingerprint: bundle.fingerprint}});
    const job = await studio.finished(await startJob('/api/montages/fertig/render', {quality: 'final'}));
    expect(job).toMatchObject({status: 'fertig', label: 'Video exportieren: Fertig'});
    expect(renderCalls).toEqual([{slug: 'fertig', draft: false}]);
    expect((await studio.json<MontageSummary[]>('/api/montages')).find((entry) => entry.id === 'fertig')).toMatchObject({clips: 2, exports: 1});
  });

  it('rendert nichts, was sich nicht zeigen lässt', async () => {
    renderCalls.length = 0;
    await newMontage('Leer');
    const empty = await studio.request('/api/montages/leer/render', {json: {quality: 'entwurf'}});
    expect(empty.status).toBe(409);
    expect((await empty.json()).error).toMatch(/noch keinen Ausschnitt/);
    expect((await studio.request('/api/montages/leer/render', {json: {quality: '4k'}})).status).toBe(400);
    expect(renderCalls).toEqual([]);
  });

  it('gibt nur Dateien heraus, die zur Montage gehören', async () => {
    await withClips('Dateien');
    expect((await studio.request('/api/montages/dateien/files/final/dateien-v001.mp4')).status).toBe(404);
    expect((await studio.request('/api/montages/dateien/files/final/..%2Fmontage.json')).status).toBe(404);
    expect((await studio.request('/api/montages/dateien/qc', {json: {fileName: 'dateien-v001.mp4'}})).status).toBe(404);
  });
});
