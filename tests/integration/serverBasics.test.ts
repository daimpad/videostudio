import fs from 'node:fs/promises';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {writeJsonAtomic} from '../../src/services/files';
import {projectPaths} from '../../src/services/paths';
import type {AssetList, BundleResponse, JobState, OutputFile, ProjectBundle, ProjectSummary, StudioStatus} from '../../src/shared/api';
import type {Design} from '../../src/shared/design';
import {defaultEdit} from '../../src/shared/edit';
import type {ExportReport} from '../../src/shared/exportReport';
import type {Project} from '../../src/shared/project';
import {createTestProject, rawRequest, startTestStudio, type TestStudio} from './serverHelpers';

// Der Server läuft auf einem leeren Datenordner mit einem importierten Testclip (echtes FFmpeg).
// Schwere Dienste (Transkription, Export) kommen hier nicht vor, der Ordner-Öffner ist eine Attrappe.
let studio: TestStudio;
let project: Project;
const opened: string[] = [];

beforeAll(async () => {
  studio = await startTestStudio({
    openFolder: async (dir) => {
      opened.push(dir);
    },
  });
  project = await createTestProject(studio.root, 'Erstes Video');
});

afterAll(async () => {
  await studio.close();
});

const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));

describe('Schutz', () => {
  it('weist Anfragen mit fremder Host-Angabe ab', async () => {
    const response = await rawRequest(`${studio.server.url}/api/status`, {headers: {Host: 'boese.example'}});
    expect(response.status).toBe(403);
  });

  it('verlangt bei schreibenden Anfragen die Kopfzeile der Oberfläche', async () => {
    const response = await fetch(`${studio.server.url}/api/projects/${project.id}/open-folder`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({target: 'projekt'}),
    });
    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/Oberfläche/);
    expect(opened).toEqual([]);
  });

  it('weist schreibende Anfragen ab, die von einer fremden Seite kommen', async () => {
    const response = await studio.request(`/api/projects/${project.id}/open-folder`, {
      json: {target: 'projekt'},
      headers: {Origin: 'http://boese.example'},
    });
    expect(response.status).toBe(403);
    expect(opened).toEqual([]);
  });

  it('verbietet fremden Seiten, Antworten einzubetten', async () => {
    const response = await studio.request('/api/status');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('antwortet auf unbekannte Adressen der Schnittstelle mit 404 als JSON', async () => {
    const response = await studio.request('/api/gibt-es-nicht');
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({error: expect.any(String)});
  });
});

describe('Status und Projekte', () => {
  it('nennt Datenordner, Ausgabeformat und ob Claude Code eingerichtet ist', async () => {
    const status = await studio.json<StudioStatus>('/api/status');
    expect(status).toEqual({name: 'VideoStudio', root: studio.root, format: {width: 1080, height: 1920, fps: 30}, claudeAvailable: false});
  });

  it('listet die Projekte mit ihrem Stand', async () => {
    const projects = await studio.json<ProjectSummary[]>('/api/projects');
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({
      id: project.id,
      name: 'Erstes Video',
      sourceFileName: 'Erstes Video.mp4',
      transcribed: true,
      cutPlan: null,
      exports: 0,
    });
    expect(projects[0].durationSec).toBeCloseTo(6, 1);
  });

  it('liefert alles zu einem Projekt in einer Antwort', async () => {
    const bundle = await studio.json<ProjectBundle>(`/api/projects/${project.id}`);
    expect(bundle.project.id).toBe(project.id);
    expect(bundle.working.video).toMatchObject({displayWidth: 360, displayHeight: 640, nominalFps: 30});
    expect(bundle.working.video?.durationSec).toBeCloseTo(6, 1);
    expect(bundle.transcript?.sentences.map((sentence) => sentence.text)).toEqual(['Hallo und willkommen.', 'Jetzt geht es los.']);
    expect(bundle.corrections).toEqual([]);
    expect(bundle.edit).toEqual(defaultEdit());
    expect(bundle.design.version).toBe(1);
    expect(bundle.cutPlan).toBeNull();
    expect(bundle.outputs).toEqual([]);
    expect(bundle.missingAssets).toEqual([]);
  });

  it('gibt die Adresse der Arbeitskopie mit, die abschnittsweise lesbar ist', async () => {
    const bundle = await studio.json<ProjectBundle>(`/api/projects/${project.id}`);
    const response = await fetch(bundle.videoUrl, {headers: {Range: 'bytes=0-99'}});
    expect(response.status).toBe(206);
    expect((await response.arrayBuffer()).byteLength).toBe(100);
  });

  it('meldet ein unbekanntes Projekt mit 404 und eine ungültige Kennung mit 400', async () => {
    expect((await studio.request('/api/projects/gibt-es-nicht')).status).toBe(404);
    expect((await studio.request('/api/projects/Nicht%20Erlaubt')).status).toBe(400);
  });
});

describe('Gestaltung', () => {
  it('speichert die Entscheidungen zu einem Video in edit.json', async () => {
    const edit = {
      ...defaultEdit(),
      framing: {scale: 1.3, focusX: 0.4, focusY: 0.2, zooms: []},
      lowerThirds: [{id: 'name', title: 'Ada Beispiel', subtitle: 'Brückenbauerin', startSec: 0.5, durationSec: 3}],
      textOverlays: [{id: 't1', text: 'Kurz gesagt', startSec: 1, durationSec: 2}],
      designOverrides: {captions: {fontSize: 80}},
    };
    const {bundle} = await studio.json<BundleResponse>(`/api/projects/${project.id}/edit`, {method: 'PUT', json: edit});
    expect(bundle.edit).toEqual(edit);
    expect(await readJson(projectPaths(studio.root, project.id).editFile)).toEqual(edit);
  });

  it('lehnt unbekannte Felder und ungültige Gestaltungsabweichungen ab und lässt die Datei, wie sie ist', async () => {
    const file = projectPaths(studio.root, project.id).editFile;
    const before = await fs.readFile(file, 'utf8');

    const unknownField = await studio.request(`/api/projects/${project.id}/edit`, {method: 'PUT', json: {...defaultEdit(), musik: 'laut'}});
    expect(unknownField.status).toBe(400);
    expect((await unknownField.json()).error).toMatch(/musik/);

    const badOverride = await studio.request(`/api/projects/${project.id}/edit`, {
      method: 'PUT',
      json: {...defaultEdit(), designOverrides: {captions: {fontSize: 'riesig'}}},
    });
    expect(badOverride.status).toBe(400);
    expect((await badOverride.json()).error).toMatch(/fontSize/);

    expect(await fs.readFile(file, 'utf8')).toBe(before);
  });

  it('speichert die Vorgabe für alle Videos und hebt den vorigen Stand nummeriert auf', async () => {
    const file = path.join(studio.root, 'config', 'design.json');
    const original = await fs.readFile(file, 'utf8');
    const design = await studio.json<Design>('/api/design');
    expect(design).toEqual(JSON.parse(original));

    const changed: Design = {...design, colors: {...design.colors, accent: '#00AA88'}};
    const saved = await studio.json<{design: Design; archivedTo: string | null}>('/api/design', {method: 'PUT', json: changed});
    expect(saved.design.colors.accent).toBe('#00AA88');
    expect((await readJson(file)).colors.accent).toBe('#00AA88');
    const archive = path.join(studio.root, 'analysis', 'gestaltung', 'design-v001.json');
    expect(saved.archivedTo).toBe(archive);
    expect(await fs.readFile(archive, 'utf8')).toBe(original);

    // Ein zweiter Stand ersetzt die erste Sicherung nicht.
    await studio.json('/api/design', {method: 'PUT', json: design});
    expect(await fs.readFile(archive, 'utf8')).toBe(original);
    expect((await readJson(path.join(studio.root, 'analysis', 'gestaltung', 'design-v002.json'))).colors.accent).toBe('#00AA88');
  });

  it('lehnt eine ungültige Vorgabe ab', async () => {
    const file = path.join(studio.root, 'config', 'design.json');
    const before = await fs.readFile(file, 'utf8');
    const design = await studio.json<Design>('/api/design');
    const response = await studio.request('/api/design', {method: 'PUT', json: {...design, colors: {...design.colors, accent: 'rot'}}});
    expect(response.status).toBe(400);
    expect(await fs.readFile(file, 'utf8')).toBe(before);
  });

  it('nennt die vorhandenen Logos und Schriften', async () => {
    const assets = await studio.json<AssetList>('/api/assets');
    expect(assets.logos).toContain('platzhalter-logo.svg');
    expect(assets.fonts).toEqual(expect.arrayContaining(['Inter', 'Segoe UI', 'Georgia']));
    expect(new Set(assets.fonts).size).toBe(assets.fonts.length);
  });

  it('nimmt ein neues Logo auf, ohne ein vorhandenes zu ersetzen', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    const upload = (name: string, body: Buffer) =>
      studio.request(`/api/assets/logos?name=${encodeURIComponent(name)}`, {method: 'POST', body: new Uint8Array(body), headers: {'Content-Type': 'application/octet-stream'}});

    const first = await upload('Mein Logo.png', png);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({file: 'Mein Logo.png'});
    const second = await upload('Mein Logo.png', Buffer.from('anderes'));
    expect(await second.json()).toMatchObject({file: 'Mein Logo-2.png'});
    expect(await fs.readFile(path.join(studio.root, 'assets', 'logos', 'Mein Logo.png'))).toEqual(png);

    expect((await upload('programm.exe', png)).status).toBe(400);
    expect((await upload('..\\..\\config\\design.png', png)).status).toBe(200);
    await expect(fs.access(path.join(studio.root, 'config', 'design.png'))).rejects.toThrow();
    expect((await studio.json<AssetList>('/api/assets')).logos).toEqual(expect.arrayContaining(['Mein Logo.png', 'Mein Logo-2.png', 'design.png']));
  });

  it('liefert Schriften und Logos dort aus, wo die Komposition sie erwartet', async () => {
    const font = await studio.request('/fonts/Inter-latin-wght-normal.woff2');
    expect(font.status).toBe(200);
    const logo = await studio.request('/logos/platzhalter-logo.svg');
    expect(logo.status).toBe(200);
    expect(logo.headers.get('content-type')).toMatch(/svg/);
    // Ein hochgeladenes SVG darf im Browser keine Skripte ausführen.
    expect(logo.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
  });
});

describe('Ergebnisse', () => {
  it('listet Exporte und Entwürfe mit ihrem Prüfbericht und spielt sie abschnittsweise aus', async () => {
    const paths = projectPaths(studio.root, project.id);
    const content = Buffer.from('0123456789');
    await fs.mkdir(paths.outputDir, {recursive: true});
    await fs.mkdir(paths.rendersDir, {recursive: true});
    await fs.writeFile(path.join(paths.outputDir, `${project.id}-v001.mp4`), content);
    await fs.writeFile(path.join(paths.outputDir, `${project.id}-v001.srt`), 'Untertitel');
    await fs.writeFile(path.join(paths.rendersDir, `${project.id}-entwurf-v001.mp4`), content);
    await fs.writeFile(path.join(paths.rendersDir, `${project.id}-schnittvorschau-v002.mp4`), content);
    await fs.writeFile(path.join(paths.rendersDir, 'standbild-v001.png'), content);
    const report: ExportReport = {
      version: 1,
      project: project.id,
      kind: 'final',
      exportVersion: 1,
      createdAt: '2026-12-07T10:00:00.000Z',
      output: path.join(paths.outputDir, `${project.id}-v001.mp4`),
      subtitles: null,
      propsFile: 'props.json',
      settings: {width: 1080, height: 1920, fps: 30, durationInFrames: 180, crf: 18, preset: 'slow', jpegQuality: 90, scale: 1, audioBitrateKbps: 192, concurrency: null},
      timing: {prepareMs: 1, bundleMs: 2, renderMs: 3000, audioMs: 4, totalMs: 4200, renderFps: 60},
      loudness: null,
      cuts: {mode: 'freigegeben', approvedAt: '2026-12-07T09:00:00.000Z', applied: [], sourceDurationInFrames: 180, removedSec: 0, cutPointsSec: [], fadeMs: null},
      verification: {ok: false, problems: ['Die Tonspur fehlt.']},
      outputInfo: project.workingInfo!,
      warnings: ['Nur ein Test.'],
      remotionVersion: '4.0.549',
    };
    await writeJsonAtomic(path.join(paths.analysisDir, `${project.id}-v001.export.json`), report);

    const {outputs} = await studio.json<ProjectBundle>(`/api/projects/${project.id}`);
    expect(outputs.map((output) => [output.kind, output.fileName]).sort()).toEqual([
      ['entwurf', `${project.id}-entwurf-v001.mp4`],
      ['final', `${project.id}-v001.mp4`],
      ['schnittvorschau', `${project.id}-schnittvorschau-v002.mp4`],
    ]);
    const final = outputs.find((output) => output.kind === 'final') as OutputFile;
    expect(final.sizeBytes).toBe(10);
    expect(final.report).toEqual({
      width: 1080,
      height: 1920,
      durationSec: 6,
      totalSec: 4.2,
      verified: false,
      problems: ['Die Tonspur fehlt.'],
      cuts: 'freigegeben',
      warnings: ['Nur ein Test.'],
    });
    expect(outputs.find((output) => output.kind === 'entwurf')?.report).toBeNull();

    const part = await studio.request(final.url, {headers: {Range: 'bytes=2-5'}});
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('2345');
    expect(part.headers.get('content-type')).toBe('video/mp4');

    expect((await studio.json<ProjectSummary[]>('/api/projects'))[0].exports).toBe(1);
  });

  it('gibt nur gelistete Dateien heraus', async () => {
    const base = `/api/projects/${project.id}/files`;
    expect((await studio.request(`${base}/final/${project.id}-v001.srt`)).status).toBe(404);
    expect((await studio.request(`${base}/final/${encodeURIComponent('..\\..\\config\\studio.json')}`)).status).toBe(404);
    expect((await studio.request(`${base}/entwurf/standbild-v001.png`)).status).toBe(404);
    expect((await studio.request(`${base}/geheim/${project.id}-v001.mp4`)).status).toBe(404);
  });

  it('öffnet den Ergebnisordner im Explorer', async () => {
    const paths = projectPaths(studio.root, project.id);
    opened.length = 0;
    for (const target of ['output', 'entwuerfe', 'projekt']) {
      expect((await studio.request(`/api/projects/${project.id}/open-folder`, {json: {target}})).status).toBe(200);
    }
    expect(opened).toEqual([paths.outputDir, paths.rendersDir, paths.dir]);
    expect((await studio.request(`/api/projects/${project.id}/open-folder`, {json: {target: 'C:\\Windows'}})).status).toBe(400);
    expect(opened).toHaveLength(3);
  });
});

describe('Aufträge', () => {
  it('zeigt an, dass nichts läuft, und kennt keine fremden Nummern', async () => {
    expect(await studio.json<{current: JobState | null; recent: JobState[]}>('/api/jobs')).toEqual({current: null, recent: []});
    expect((await studio.request('/api/jobs/a99-unbekannt')).status).toBe(404);
  });
});
