import fs from 'node:fs/promises';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {EpisodeFilmRequest} from '../../src/services/library/film';
import type {ToolCall} from '../../src/services/library/python';
import type {JobState} from '../../src/shared/api';
import {EPISODE, writeLibraryFolder} from './libraryHelpers';
import {startTestStudio, type TestStudio} from './serverHelpers';

const PROFILE = {id: 'stadtwerk', name: 'Stadtwerk Beispiel', stand: 'abc'};
let studio: TestStudio;
let answer: object = {};
const calls: ToolCall[] = [];
const films: EpisodeFilmRequest[] = [];
let finishFilm = () => {};

beforeAll(async () => {
  studio = await startTestStudio({
    brandTool: async (call) => {
      calls.push(call);
      return [JSON.stringify(answer)];
    },
    renderEpisodeFilm: async (request) => {
      films.push(request);
      await new Promise<void>((resolve) => (finishFilm = resolve));
      return {episode: request.episode, profile: request.profile ?? null, draft: request.draft, file: 'output/a/b.mp4', durationSec: 47, check: null, checkProblem: null, warnings: []};
    },
  });
  const folder = path.join(studio.root, 'erklaervideos');
  await writeLibraryFolder(folder);
  await studio.json('/api/library/folder', {method: 'PUT', json: {folder}});
});
afterAll(() => studio.close());

const errorOf = async (response: Response) => [response.status, ((await response.json()) as {error: string}).error] as const;

describe('Erscheinungsbild in der Schnittstelle', () => {
  it('nennt den fehlenden Ordner und liefert sonst nur die Dateien der Seite', async () => {
    const [status, message] = await errorOf(await studio.request('/api/brand/page'));
    expect([status, message]).toEqual([409, expect.stringContaining('nozilla-ci')]);

    const ci = path.join(studio.root, 'nozilla-ci');
    for (const file of ['ci/ci-editor.html', 'ci/editor/editor.js', 'scripts/geheim.py', 'design-system.css']) {
      await fs.mkdir(path.dirname(path.join(ci, file)), {recursive: true});
      await fs.writeFile(path.join(ci, file), file);
    }
    const {url} = await studio.json<{url: string}>('/api/brand/page');
    const page = await studio.request(url);
    expect([page.status, page.headers.get('content-type'), await page.text()]).toEqual([200, expect.stringContaining('text/html'), 'ci/ci-editor.html']);
    expect((await studio.request('/nozilla-ci/ci/editor/editor.js')).headers.get('content-type')).toContain('javascript');
    expect((await studio.request('/nozilla-ci/design-system.css')).status).toBe(200);
    for (const other of ['scripts/geheim.py', 'ci/%2e%2e/scripts/geheim.py', 'ci/..%2Fscripts/geheim.py', 'ci/..%5Cscripts/geheim.py', 'ci/fehlt.js', 'ci']) {
      expect([other, (await studio.request(`/nozilla-ci/${other}`)).status]).toEqual([other, 404]);
    }
  });

  it('nennt Profile und die Folgen, die sich rendern lassen', async () => {
    answer = {profile: [PROFILE]};
    expect(await studio.json('/api/brand')).toEqual({profile: [PROFILE], folgen: [{ordner: EPISODE, serie: 'Brückenbauen', name: 'Teil 1 · Der Fluss.'}], auftrag: null});
  });

  it('liest und speichert ein Profil, auch ein großes', async () => {
    answer = {stand: 'abc', dateien: {'profil.json': 'e30='}};
    expect(await studio.json('/api/brand/profile?id=stadtwerk')).toEqual(answer);
    expect(calls.at(-1)?.args).toEqual(['hole', '--', 'stadtwerk']);
    answer = {...answer, frueher: [{id: '20261228-140000', zeit: '2026-12-28T14:00:00Z'}]};
    expect(await studio.json('/api/brand/profile?id=stadtwerk&fassung=20261228-140000')).toEqual(answer);
    expect(calls.at(-1)?.args).toEqual(['hole', '--', 'stadtwerk', '20261228-140000']);

    answer = {id: 'stadtwerk', stand: 'def', ordner: 'animationssystem/profile/stadtwerk', profile: [PROFILE]};
    const body = {id: 'stadtwerk', stand: 'abc', dateien: {'schriften/a.ttf': 'A'.repeat(5_000_000)}};
    expect(await studio.json('/api/brand/profile', {json: body})).toEqual(answer);
    expect(JSON.parse(calls.at(-1)?.input ?? '')).toEqual(body);
  });

  it('reicht Gründe weiter und nennt den Stand, der schon da ist', async () => {
    const save = () => studio.request('/api/brand/profile', {json: {id: 'stadtwerk', stand: null, dateien: {}}});
    answer = {ungueltig: 'Dort liegt schon ein anderes Profil.', vorhanden: 'xyz'};
    const response = await save();
    expect([response.status, await response.json()]).toEqual([409, {error: 'Dort liegt schon ein anderes Profil.', vorhanden: 'xyz'}]);
    answer = {ungueltig: 'Der Grund ist zu dunkel.'};
    expect(await errorOf(await save())).toEqual([400, 'Der Grund ist zu dunkel.']);
    answer = {fehlt: 'pip install fonttools'};
    expect(await errorOf(await studio.request('/api/brand'))).toEqual([409, expect.stringContaining('pip install fonttools')]);
    answer = {anders: 1};
    expect(await errorOf(await studio.request('/api/brand'))).toEqual([409, expect.stringContaining('neuesten Stand')]);
  });

  it('rendert Probe oder Folge und findet den laufenden Auftrag wieder', async () => {
    answer = {profile: []};
    const {job} = await studio.json<{job: JobState}>('/api/brand/film', {json: {profile: 'stadtwerk', episode: null, draft: true}});
    expect(job).toMatchObject({kind: 'erklaerfilm', cancellable: true, label: 'Entwurf im Erscheinungsbild „stadtwerk“ rendern: Probe'});
    expect((await studio.json<{auftrag: JobState}>('/api/brand')).auftrag.id).toBe(job.id);
    finishFilm();
    expect((await studio.finished(job)).result).toMatchObject({profile: 'stadtwerk'});
    expect((await studio.json<{auftrag: JobState | null}>('/api/brand')).auftrag).toBeNull();
    expect(films[0]).toMatchObject({episode: 'probe', profile: 'stadtwerk', draft: true});

    const wanted = (episode: string, profile = 'stadtwerk') => studio.request('/api/brand/film', {json: {profile, episode, draft: false}});
    expect((await wanted('fluss-bruecke/clips/clip-02')).status).toBe(404);
    expect((await wanted(EPISODE, '../x')).status).toBe(400);
    expect((await wanted(EPISODE)).status).toBe(202);
    finishFilm();
    expect(films[1]).toMatchObject({episode: EPISODE, profile: 'stadtwerk', draft: false});
  });
});
