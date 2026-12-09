import fs from 'node:fs/promises';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {StudioServices} from '../../src/server/app';
import {fingerprintFile, writeJsonAtomic} from '../../src/services/files';
import {projectPaths} from '../../src/services/paths';
import type {RunQcResult} from '../../src/services/qc/runQc';
import type {RenderProjectResult} from '../../src/services/render/renderProject';
import type {BundleResponse, JobState, ProjectBundle, ProjectSummary} from '../../src/shared/api';
import type {Project} from '../../src/shared/project';
import type {QcReport} from '../../src/shared/qc';
import {createSpokenClip, createTestProject, startTestStudio, writeTestTranscript, type TestStudio} from './serverHelpers';

// Der ganze Ablauf über die Schnittstelle: hochladen, importieren, transkribieren, Schnitte vorschlagen, entscheiden,
// freigeben, exportieren. Import, Stille-Messung und Schnittplan laufen echt (FFmpeg, kleines synthetisches Material).
// Spracherkennung, Claude und der Renderer sind Attrappen: Sie sind an anderer Stelle getestet und hier zu langsam.

type Services = StudioServices;

let studio: TestStudio;
let clip: string;

/** Was die Attrappen gerade tun sollen. Jeder Test setzt, was er braucht. */
let transcribe: Services['transcribeProject'];
let render: Services['renderProject'];
let claudeAnswer: string;
const claudePrompts: string[] = [];
const renderCalls: {slug: string; draft: boolean; cuts: string}[] = [];
const qcCalls: {slug: string; exportVersion: number | undefined}[] = [];

/** Legt einen Prüfbericht so ab, wie die Qualitätsprüfung es tut: ein Hinweis zum Ton, sonst alles in Ordnung. */
async function writeQcReport(root: string, slug: string, exportVersion: number): Promise<RunQcResult> {
  const name = `${slug}-v${String(exportVersion).padStart(3, '0')}`;
  const report: QcReport = {
    version: 1,
    project: slug,
    exportFile: `${name}.mp4`,
    exportVersion,
    createdAt: '2026-12-08T09:00:00.000Z',
    durationMs: 1500,
    status: 'warnung',
    checks: [
      {id: 'format', label: 'Dateiformat', status: 'ok', summary: 'MP4 mit H.264 und AAC.', findings: [], values: {width: 1080}},
      {id: 'ton', label: 'Ton', status: 'warnung', summary: 'Lautheit −16 LUFS (Ziel −14).', findings: ['Die Lautheit ist 2,0 LU leiser als das Ziel.'], values: {}},
    ],
  };
  const reportFile = path.join(projectPaths(root, slug).analysisDir, `${name}.qc.json`);
  await writeJsonAtomic(reportFile, report);
  return {reportFile, report};
}

const quickTranscribe: Services['transcribeProject'] = async (root, _config, slug, options) => {
  options?.onProgress?.(50);
  return writeTestTranscript(root, slug);
};

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return {promise, resolve};
}

const startJob = async (pathname: string, json: unknown = {}): Promise<JobState> => {
  const response = await studio.request(pathname, {json});
  const body = await response.json();
  if (response.status !== 202) throw new Error(`${response.status} ${pathname}: ${JSON.stringify(body)}`);
  return body.job;
};

const bundleOf = (slug: string) => studio.json<ProjectBundle>(`/api/projects/${slug}`);

beforeAll(async () => {
  transcribe = quickTranscribe;
  render = async () => {
    throw new Error('In diesem Test wird nicht gerendert.');
  };
  claudeAnswer = '';
  studio = await startTestStudio({
    transcribeProject: (...args) => transcribe(...args),
    renderProject: (...args) => render(...args),
    runQc: async (root, _config, slug, options) => {
      qcCalls.push({slug, exportVersion: options?.exportVersion});
      options?.onProgress?.(50);
      return writeQcReport(root, slug, options?.exportVersion ?? 1);
    },
    claudeAvailable: async () => true,
    claudeInvoker: () => async (prompt) => {
      claudePrompts.push(prompt);
      return claudeAnswer;
    },
  });
  clip = path.join(studio.root, 'quelle', 'Aufnahme vom Küchentisch.mp4');
  await createSpokenClip(clip);
});

afterAll(async () => {
  await studio.close();
});

describe('Video aufnehmen', () => {
  it('legt ein hochgeladenes Video in input/ ab, ohne Vorhandenes zu ersetzen', async () => {
    const body = await fs.readFile(clip);
    const upload = (name: string) =>
      studio.request(`/api/uploads?name=${encodeURIComponent(name)}`, {method: 'POST', body, headers: {'Content-Type': 'application/octet-stream'}});

    const first = await upload('Mein Clip.mp4');
    expect(first.status).toBe(200);
    const saved = await first.json();
    expect(saved).toEqual({fileName: 'Mein Clip.mp4', path: path.join(studio.root, 'input', 'Mein Clip.mp4'), sizeBytes: body.length});
    expect((await fingerprintFile(saved.path)).sha256).toBe((await fingerprintFile(clip)).sha256);

    expect((await (await upload('Mein Clip.mp4')).json()).fileName).toBe('Mein Clip-2.mp4');
    expect((await (await upload('C:\\Fremd\\..\\Mein Clip.mp4')).json()).fileName).toBe('Mein Clip-3.mp4');

    const rejected = await upload('notizen.txt');
    expect(rejected.status).toBe(400);
    expect((await rejected.json()).error).toMatch(/\.mp4/);

    const inputs = await studio.json<{fileName: string; path: string; sizeBytes: number}[]>('/api/inputs');
    expect(inputs.map((input) => input.fileName).sort()).toEqual(['Mein Clip-2.mp4', 'Mein Clip-3.mp4', 'Mein Clip.mp4']);
    // Zwischendateien bleiben nicht liegen.
    expect((await fs.readdir(path.join(studio.root, 'input'))).filter((name) => name.includes('.partial'))).toEqual([]);
  });

  it('importiert das Video als Auftrag und meldet das neue Projekt', async () => {
    const source = path.join(studio.root, 'input', 'Mein Clip.mp4');
    const before = await fingerprintFile(source);

    const job = await startJob('/api/projects/import', {sourcePath: source, name: 'Küchentisch'});
    expect(job).toMatchObject({kind: 'import', status: 'laeuft', project: null});
    const done = await studio.finished(job);

    expect(done).toMatchObject({status: 'fertig', percent: 100, error: null, project: 'kuechentisch', result: {project: 'kuechentisch'}});
    const projects = await studio.json<ProjectSummary[]>('/api/projects');
    expect(projects.map((project) => project.id)).toContain('kuechentisch');
    expect(await fingerprintFile(source)).toEqual(before);
    expect((await studio.json<{recent: JobState[]}>('/api/jobs')).recent[0].id).toBe(job.id);
  });

  it('lehnt den Import einer Datei ab, die es nicht gibt, bevor ein Auftrag entsteht', async () => {
    const response = await studio.request('/api/projects/import', {json: {sourcePath: path.join(studio.root, 'input', 'fehlt.mp4')}});
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/nicht gefunden/);
  });
});

describe('Transkription und Analyse', () => {
  let project: Project;

  beforeAll(async () => {
    project = await createTestProject(studio.root, 'Analyse', {transcript: false});
  });

  it('transkribiert als Auftrag, zeigt den Fortschritt und lässt keinen zweiten Auftrag daneben zu', async () => {
    const started = deferred();
    const release = deferred();
    transcribe = async (root, _config, slug, options) => {
      options?.onProgress?.(40);
      started.resolve();
      await release.promise;
      return writeTestTranscript(root, slug);
    };

    const job = await startJob(`/api/projects/${project.id}/transcribe`);
    await started.promise;
    const running = await studio.json<{job: JobState}>(`/api/jobs/${job.id}`);
    expect(running.job).toMatchObject({kind: 'transkription', project: project.id, status: 'laeuft', stage: 'Sprache erkennen', percent: 40});
    expect((await studio.json<{current: JobState}>('/api/jobs')).current.id).toBe(job.id);

    const second = await studio.request(`/api/projects/${project.id}/transcribe`, {json: {}});
    expect(second.status).toBe(409);
    expect((await second.json()).error).toMatch(/läuft bereits/);

    release.resolve();
    expect(await studio.finished(job)).toMatchObject({status: 'fertig', result: {words: 7, sentences: 2, language: 'de'}});
    expect((await bundleOf(project.id)).transcript?.words).toHaveLength(7);
    transcribe = quickTranscribe;
  });

  it('meldet einen gescheiterten Auftrag mit der Fehlermeldung', async () => {
    transcribe = async () => {
      throw new Error('Transkription fehlgeschlagen: Das Modell fehlt.');
    };
    const job = await startJob(`/api/projects/${project.id}/transcribe`);
    expect(await studio.finished(job)).toMatchObject({status: 'fehler', error: 'Transkription fehlgeschlagen: Das Modell fehlt.'});
    transcribe = quickTranscribe;
  });

  it('die Analyse transkribiert bei Bedarf und schlägt die stille Pause als Schnitt vor', async () => {
    const fresh = await createTestProject(studio.root, 'Frisch', {transcript: false});
    const job = await startJob(`/api/projects/${fresh.id}/analyze`, {claude: false});
    const done = await studio.finished(job);

    expect(done).toMatchObject({kind: 'analyse', status: 'fertig', result: {proposals: 1, claude: null}});
    const bundle = await bundleOf(fresh.id);
    expect(bundle.transcript).not.toBeNull();
    expect(bundle.cutPlan?.outdated).toBe(false);
    expect(bundle.cutPlan?.plan.proposals).toMatchObject([{id: 's01', kind: 'pause', source: 'regel', decision: 'vorgeschlagen'}]);
    expect(bundle.cutPlan?.summary).toMatchObject({total: 1, open: 1, remove: 0, keep: 0});
    expect(bundle.cutPlan?.summary.sourceSec).toBeCloseTo(6, 1);
    expect(bundle.cutPlan?.plan.approval.status).toBe('offen');
  });

  it('meldet beim Neuberechnen, wo der Schnittplan zum alten Transkript aufgehoben ist', async () => {
    const fresh = await createTestProject(studio.root, 'Veraltet', {transcript: false});
    const first = await studio.finished(await startJob(`/api/projects/${fresh.id}/analyze`, {claude: false}));
    expect(first.result).toMatchObject({archivedTo: null});

    // Eine neue Spracherkennung: Das Transkript bekommt einen neuen Zeitstempel, der Plan gehört damit zum alten.
    transcribe = (root, _config, slug) => writeTestTranscript(root, slug, '2026-12-02T10:00:00+00:00');
    await studio.finished(await startJob(`/api/projects/${fresh.id}/transcribe`));
    transcribe = quickTranscribe;
    expect((await bundleOf(fresh.id)).cutPlan?.outdated).toBe(true);

    const again = await studio.finished(await startJob(`/api/projects/${fresh.id}/cuts/propose`, {claude: false}));
    expect(again).toMatchObject({
      status: 'fertig',
      result: {archivedTo: path.join(projectPaths(studio.root, fresh.id).analysisDir, 'schnittplan-veraltet-v001.json')},
    });
    expect((await bundleOf(fresh.id)).cutPlan?.outdated).toBe(false);
  });

  it('fragt Claude nur auf Wunsch und schickt dabei nichts als die Sätze', async () => {
    claudePrompts.length = 0;
    claudeAnswer = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: '',
      structured_output: {
        dramaturgie: 'Kurzer Einstieg, dann geht es los.',
        unnoetig: [],
        staerkste: [{satz: 2, grund: 'Klare Ansage'}],
        einblendungen: [{satz: 2, text: 'Los geht’s', grund: 'Betont den Start'}],
      },
    });

    const withoutClaude = await startJob(`/api/projects/${project.id}/cuts/propose`, {claude: false});
    expect(await studio.finished(withoutClaude)).toMatchObject({kind: 'schnittvorschlag', status: 'fertig'});
    expect(claudePrompts).toEqual([]);

    const withClaude = await startJob(`/api/projects/${project.id}/cuts/propose`, {claude: true});
    const done = await studio.finished(withClaude);
    expect(done).toMatchObject({status: 'fertig', result: {claude: {ok: true}}});
    expect(claudePrompts).toHaveLength(1);
    expect(claudePrompts[0]).toContain('Hallo und willkommen.');
    expect(claudePrompts[0]).not.toContain(studio.root);
    expect(claudePrompts[0]).not.toContain(project.id);

    const {cutPlan} = await bundleOf(project.id);
    expect(cutPlan?.plan.analysis).toMatchObject({status: 'ok', dramaturgy: 'Kurzer Einstieg, dann geht es los.'});
    expect(cutPlan?.plan.analysis.overlays).toMatchObject([{sentenceId: 2, text: 'Los geht’s'}]);
  });

  it('verlangt für Schnittvorschläge ein Transkript', async () => {
    const empty = await createTestProject(studio.root, 'Ohne Text', {transcript: false});
    const response = await studio.request(`/api/projects/${empty.id}/cuts/propose`, {json: {claude: false}});
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/transkribier/i);
  });
});

describe('Transkript korrigieren', () => {
  let project: Project;

  beforeAll(async () => {
    project = await createTestProject(studio.root, 'Korrektur');
  });

  it('speichert eine Korrektur getrennt vom Erkannten und nimmt sie wieder zurück', async () => {
    const paths = projectPaths(studio.root, project.id);
    const corrected = await studio.json<BundleResponse>(`/api/projects/${project.id}/transcript/sentences/1`, {
      method: 'PUT',
      json: {text: 'Hallo und herzlich willkommen.'},
    });
    expect(corrected.bundle.transcript?.sentences[0].text).toBe('Hallo und herzlich willkommen.');
    expect(corrected.bundle.corrections).toMatchObject([{sentenceId: 1, text: 'Hallo und herzlich willkommen.', original: 'Hallo und willkommen.'}]);
    expect(JSON.parse(await fs.readFile(paths.transcriptRawJson, 'utf8')).sentences[0].text).toBe('Hallo und willkommen.');
    expect(await fs.readFile(paths.transcriptSrt, 'utf8')).toContain('herzlich');

    const reverted = await studio.json<BundleResponse>(`/api/projects/${project.id}/transcript/sentences/1`, {method: 'DELETE'});
    expect(reverted.bundle.transcript?.sentences[0].text).toBe('Hallo und willkommen.');
    expect(reverted.bundle.corrections).toEqual([]);
  });

  it('lehnt einen leeren Satz und eine unbekannte Satznummer ab', async () => {
    const empty = await studio.request(`/api/projects/${project.id}/transcript/sentences/1`, {method: 'PUT', json: {text: '   '}});
    expect(empty.status).toBe(400);
    expect((await empty.json()).error).toMatch(/leer/);
    const unknown = await studio.request(`/api/projects/${project.id}/transcript/sentences/9`, {method: 'PUT', json: {text: 'Neu.'}});
    expect(unknown.status).toBe(400);
    expect((await studio.request(`/api/projects/${project.id}/transcript/sentences/abc`, {method: 'PUT', json: {text: 'Neu.'}})).status).toBe(400);
  });
});

describe('Schnittplan', () => {
  let project: Project;
  const cuts = (suffix: string) => `/api/projects/${project.id}/cuts${suffix}`;

  beforeAll(async () => {
    project = await createTestProject(studio.root, 'Schnitt');
    await studio.finished(await startJob(cuts('/propose'), {claude: false}));
  });

  it('gibt nicht frei, solange ein Vorschlag offen ist', async () => {
    const response = await studio.request(cuts('/approve'), {json: {}});
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/noch nicht entschieden/);
    expect((await bundleOf(project.id)).cutPlan?.plan.approval.status).toBe('offen');
  });

  it('merkt Vorschläge zum Entfernen oder Behalten vor', async () => {
    const kept = await studio.json<BundleResponse>(cuts('/decide'), {json: {ids: ['s01'], decision: 'behalten'}});
    expect(kept.bundle.cutPlan?.summary).toMatchObject({open: 0, keep: 1, remove: 0});
    const removed = await studio.json<BundleResponse>(cuts('/decide'), {json: {ids: ['s01'], decision: 'entfernt'}});
    expect(removed.bundle.cutPlan?.summary).toMatchObject({open: 0, keep: 0, remove: 1});
    expect(removed.bundle.cutPlan?.summary.markedSec).toBeLessThan(5);

    const unknown = await studio.request(cuts('/decide'), {json: {ids: ['s77'], decision: 'entfernt'}});
    expect(unknown.status).toBe(409);
    expect((await unknown.json()).error).toMatch(/s77/);
    expect((await studio.request(cuts('/decide'), {json: {ids: ['s01'], decision: 'vielleicht'}})).status).toBe(400);
  });

  it('ändert die Grenzen eines Vorschlags, aber nicht mitten in ein Wort', async () => {
    const changed = await studio.json<BundleResponse>(cuts('/s01'), {method: 'PUT', json: {startSec: 2.5, endSec: 3.5}});
    expect(changed.bundle.cutPlan?.plan.proposals[0]).toMatchObject({id: 's01', startSec: 2.5, endSec: 3.5});
    expect(changed.warnings).toEqual(expect.any(Array));

    const insideWord = await studio.request(cuts('/s01'), {method: 'PUT', json: {startSec: 0.5, endSec: 3.5}});
    expect(insideWord.status).toBe(409);
    expect((await insideWord.json()).error).toMatch(/So lässt sich nicht schneiden/);
    expect((await bundleOf(project.id)).cutPlan?.plan.proposals[0]).toMatchObject({startSec: 2.5, endSec: 3.5});
  });

  it('nimmt einen eigenen Schnitt auf und gibt den Plan frei', async () => {
    const added = await studio.json<BundleResponse & {id: string}>(cuts(''), {json: {startSec: 1.6, endSec: 2.2, reason: 'Atempause'}});
    expect(added.id).toBe('s02');
    expect(added.bundle.cutPlan?.plan.proposals.find((proposal) => proposal.id === 's02')).toMatchObject({
      kind: 'manuell',
      source: 'nutzer',
      decision: 'entfernt',
      reason: 'Atempause',
    });

    const approved = await studio.json<BundleResponse>(cuts('/approve'), {json: {}});
    expect(approved.bundle.cutPlan?.plan.approval.status).toBe('freigegeben');
    expect((await studio.json<ProjectSummary[]>('/api/projects')).find((entry) => entry.id === project.id)?.cutPlan).toEqual({approved: true, open: 0, total: 2});

    // Jede Änderung nimmt die Freigabe zurück.
    const again = await studio.json<BundleResponse>(cuts('/decide'), {json: {ids: 'alle', decision: 'behalten'}});
    expect(again.bundle.cutPlan?.plan.approval.status).toBe('offen');
  });

  it('lässt einen Plan zu einem älteren Transkript nicht mehr ändern und sagt, was zu tun ist', async () => {
    await writeTestTranscript(studio.root, project.id, '2026-12-05T08:00:00+00:00');
    expect((await bundleOf(project.id)).cutPlan?.outdated).toBe(true);
    const response = await studio.request(cuts('/decide'), {json: {ids: ['s01'], decision: 'entfernt'}});
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/neu berechnen/);
  });

  it('meldet fehlenden Plan verständlich', async () => {
    const bare = await createTestProject(studio.root, 'Ohne Plan');
    const response = await studio.request(`/api/projects/${bare.id}/cuts/decide`, {json: {ids: 'alle', decision: 'entfernt'}});
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/noch keinen Schnittplan/);
  });
});

describe('Export', () => {
  let project: Project;
  const renderUrl = () => `/api/projects/${project.id}/render`;

  beforeAll(async () => {
    project = await createTestProject(studio.root, 'Export');
    await studio.finished(await startJob(`/api/projects/${project.id}/cuts/propose`, {claude: false}));
    render = async (root, _config, slug, options) => {
      renderCalls.push({slug, draft: options?.draft ?? false, cuts: options?.cuts ?? 'freigegeben'});
      options?.onProgress?.('rendern', 50);
      const paths = projectPaths(root, slug);
      const output = path.join(options?.draft ? paths.rendersDir : paths.outputDir, `${slug}${options?.draft ? '-entwurf' : ''}-v001.mp4`);
      await fs.mkdir(path.dirname(output), {recursive: true});
      await fs.writeFile(output, 'video');
      const qc = options?.draft ? null : await writeQcReport(root, slug, 1);
      return {output, subtitles: null, reportFile: '', report: {verification: {ok: true, problems: []}, warnings: ['Hinweis']}, qc, qcError: null} as unknown as RenderProjectResult;
    };
  });

  it('exportiert nichts Geschnittenes ohne Freigabe', async () => {
    const response = await studio.request(renderUrl(), {json: {quality: 'final', cuts: 'freigegeben'}});
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/nicht freigegeben/);
    expect(renderCalls).toEqual([]);
  });

  it('gibt die Schnittvorschau nur als Entwurf heraus', async () => {
    const response = await studio.request(renderUrl(), {json: {quality: 'final', cuts: 'vorschau'}});
    expect(response.status).toBe(400);
    expect((await studio.request(renderUrl(), {json: {quality: '4k', cuts: 'ohne'}})).status).toBe(400);
    expect(renderCalls).toEqual([]);
  });

  it('rendert Entwurf, Schnittvorschau und fertiges Video als Auftrag mit Fortschritt', async () => {
    const draft = await studio.finished(await startJob(renderUrl(), {quality: 'entwurf', cuts: 'ohne'}));
    expect(draft).toMatchObject({kind: 'export', status: 'fertig', result: {fileName: `${project.id}-entwurf-v001.mp4`, verified: true, warnings: ['Hinweis']}});
    const preview = await studio.finished(await startJob(renderUrl(), {quality: 'entwurf', cuts: 'vorschau'}));
    expect(preview.status).toBe('fertig');
    const final = await studio.finished(await startJob(renderUrl(), {quality: 'final', cuts: 'ohne'}));
    expect(final).toMatchObject({status: 'fertig', label: expect.stringMatching(/exportieren/i)});

    expect(renderCalls).toEqual([
      {slug: project.id, draft: true, cuts: 'ohne'},
      {slug: project.id, draft: true, cuts: 'vorschau'},
      {slug: project.id, draft: false, cuts: 'ohne'},
    ]);
    expect((await bundleOf(project.id)).outputs.map((output) => output.kind).sort()).toEqual(['entwurf', 'final']);
  });

  it('meldet mit dem fertigen Video das Ergebnis der Qualitätsprüfung', async () => {
    const final = await studio.finished(await startJob(renderUrl(), {quality: 'final', cuts: 'ohne'}));
    expect(final.result).toMatchObject({qc: {status: 'warnung', headline: '1 Hinweis (Ton), 1 Prüfung bestanden.'}, qcError: null});
    const draft = await studio.finished(await startJob(renderUrl(), {quality: 'entwurf', cuts: 'ohne'}));
    expect(draft.result).toMatchObject({qc: null});
  });

  it('zeigt den Prüfbericht beim fertigen Video, ohne die Messwerte mitzuschicken', async () => {
    const outputs = (await bundleOf(project.id)).outputs;
    expect(outputs.find((output) => output.kind === 'final')!.qc).toEqual({
      status: 'warnung',
      headline: '1 Hinweis (Ton), 1 Prüfung bestanden.',
      createdAt: '2026-12-08T09:00:00.000Z',
      checks: [
        {id: 'format', label: 'Dateiformat', status: 'ok', summary: 'MP4 mit H.264 und AAC.', findings: []},
        {id: 'ton', label: 'Ton', status: 'warnung', summary: 'Lautheit −16 LUFS (Ziel −14).', findings: ['Die Lautheit ist 2,0 LU leiser als das Ziel.']},
      ],
    });
    expect(outputs.find((output) => output.kind === 'entwurf')!.qc).toBeNull();
  });

  it('prüft ein fertiges Video auf Wunsch erneut, als Auftrag', async () => {
    qcCalls.length = 0;
    const job = await studio.finished(await startJob(`/api/projects/${project.id}/qc`, {fileName: `${project.id}-v001.mp4`}));
    expect(job).toMatchObject({kind: 'pruefung', status: 'fertig', result: {fileName: `${project.id}-v001.mp4`, qc: {status: 'warnung'}}});
    expect(qcCalls).toEqual([{slug: project.id, exportVersion: 1}]);
  });

  it('prüft nur fertige Videos, die es gibt', async () => {
    qcCalls.length = 0;
    const unknown = await studio.request(`/api/projects/${project.id}/qc`, {json: {fileName: `${project.id}-v099.mp4`}});
    expect(unknown.status).toBe(404);
    const draft = await studio.request(`/api/projects/${project.id}/qc`, {json: {fileName: `${project.id}-entwurf-v001.mp4`}});
    expect(draft.status).toBe(404);
    expect((await studio.request(`/api/projects/${project.id}/qc`, {json: {}})).status).toBe(400);
    expect(qcCalls).toEqual([]);
  });

  it('exportiert den freigegebenen Schnittplan', async () => {
    renderCalls.length = 0;
    await studio.json(`/api/projects/${project.id}/cuts/decide`, {json: {ids: 'alle', decision: 'entfernt'}});
    await studio.json(`/api/projects/${project.id}/cuts/approve`, {json: {}});
    const job = await studio.finished(await startJob(renderUrl(), {quality: 'final', cuts: 'freigegeben'}));
    expect(job.status).toBe('fertig');
    expect(renderCalls).toEqual([{slug: project.id, draft: false, cuts: 'freigegeben'}]);
  });
});
