import fs from 'node:fs/promises';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {EpisodeFilmRequest} from '../../src/services/library/film';
import type {LibraryImagesRequest} from '../../src/services/library/images';
import type {JobState} from '../../src/shared/api';
import type {LibraryNotes, LibraryResponse} from '../../src/shared/library';
import type {EditResponse} from '../../src/shared/libraryEdit';
import {EPISODE, writeFilm, writeLibraryFolder} from './libraryHelpers';
import {startTestStudio, type TestStudio} from './serverHelpers';

let studio: TestStudio;
let folder: string;
const requests: LibraryImagesRequest[] = [];
const films: EpisodeFilmRequest[] = [];
const plays: string[] = [];
const saves: string[] = [];

beforeAll(async () => {
  studio = await startTestStudio({
    renderLibraryImages: async (request) => {
      requests.push(request);
      request.onProgress?.(1, 2, request.episodes[0]);
      return {rendered: 2, failed: 0, missing: []};
    },
    renderEpisodeFilm: async (request) => {
      films.push(request);
      request.onProgress?.('Film rendern: 40 %', 51);
      // Der Entwurf wartet auf den Abbruch, der fertige Film nicht.
      if (request.draft) await new Promise((_, reject) => request.signal?.addEventListener('abort', () => reject(new Error('beendet'))));
      return {episode: request.episode, profile: null, draft: request.draft, file: 'output/fluss/a.mp4', durationSec: 11, check: null, checkProblem: null, warnings: []};
    },
    saveChanges: async (request) => {
      saves.push(request.folder);
      return {episodes: [EPISODE], profiles: []};
    },
    updateStudio: async ({parts}) => ({parts: parts.map(({name}) => ({name, news: 0})), restart: 'nein'}),
    prepareScenePlay: async ({episode, scene}) => {
      plays.push(scene);
      return {episode, scene, props: {} as never, sound: null, voice: false};
    },
    libraryEditTool: async (dir, command) => {
      if (command === 'lesen') return [{szenen: {}, vorschaubild: null}];
      if (command === 'auswahl') return [{ungueltig: 'Die Auswahl fehlt'}];
      const datei = `${EPISODE}/szenen/s01a.json`;
      const vorher = await fs.readFile(path.join(dir, datei), 'utf8');
      return [{dateien: [{datei, vorher, nachher: vorher.replace('gestern', 'heute')}], nachziehen: ['Bitte ansehen.']}];
    },
  });
  folder = path.join(studio.root, 'filme');
  await writeLibraryFolder(folder);
  await writeFilm(studio.root, 'v001', {createdAt: '2026-12-01T10:00:00.000Z'});
});
afterAll(() => studio.close());

describe('Bibliothek in der Schnittstelle', () => {
  it('trägt den Ordner ein und liefert die Folgen', async () => {
    const wrong = await studio.request('/api/library/folder', {method: 'PUT', json: {folder: path.join(folder, 'fehlt')}});
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as {error: string}).error).toContain('gibt es nicht');
    await studio.json('/api/library/folder', {method: 'PUT', json: {folder}});
    const library = await studio.json<LibraryResponse>('/api/library');
    expect(library.folder).toBe(folder);
    expect(library.episodes.map((episode) => episode.key)).toEqual([EPISODE, 'fluss-bruecke/clips/clip-02']);
  });

  it('spielt den Film mit Sprüngen ab und gibt sonst nichts heraus', async () => {
    const url = '/api/library/film/fluss/fluss-vorschau-v001.mp4';
    const part = await studio.request(url, {headers: {Range: 'bytes=0-3'}});
    expect([part.status, await part.text()]).toEqual([206, 'film']);
    for (const other of ['fluss/fluss-vorschau-v009.mp4', 'fluss/..%2F..%2Fconfig%2Fstudio.json', '..%2Fconfig/studio.json']) {
      expect((await studio.request(`/api/library/film/${other}`)).status).toBe(404);
    }
    expect((await studio.request(`/api/library/image?episode=${encodeURIComponent('../..')}&name=x`)).status).toBe(404);
    expect((await studio.request(`/api/library/image?episode=${encodeURIComponent(EPISODE)}&name=s01a`)).status).toBe(404);
  });

  it('schreibt Anmerkungen, erledigt und löscht sie und gibt sie als Text heraus', async () => {
    const add = (scene: string, text: string) => studio.json<{notes: LibraryNotes}>('/api/library/notes', {json: {episode: EPISODE, scene, point: {x: 20, y: 30}, text}});
    await add('01b', 'Das Boot kommt zu früh.');
    const {notes} = await add('01a', 'Mehr Wasser.');
    expect(notes.notes.map((note) => note.number)).toEqual([1, 2]);
    await studio.json('/api/library/notes/1', {method: 'PATCH', json: {done: true}});
    const text = await (await studio.request('/api/library/anmerkungen.md')).text();
    expect(text).toBe(`# Brückenbauen, Teil 1: Der Fluss.\nOrdner: ${EPISODE}\n\n- [2] Szene 01a, Stelle 20 % / 30 %: Mehr Wasser.\n`);
    await studio.json('/api/library/notes/2', {method: 'DELETE'});
    expect((await studio.request('/api/library/notes/2', {method: 'DELETE'})).status).toBe(404);
    expect((await studio.request('/api/library/notes', {json: {episode: EPISODE, scene: '01a', point: null, text: ' '}})).status).toBe(400);
  });

  it('merkt sich eine Abnahme', async () => {
    const {notes} = await studio.json<{notes: LibraryNotes}>('/api/library/approval', {method: 'PUT', json: {episode: EPISODE, scene: '01a', state: 'abc'}});
    expect(notes.approvals).toEqual({[EPISODE]: {'01a': 'abc'}});
  });

  it('berechnet Bilder einer Folge oder aller Folgen als Auftrag', async () => {
    const {job} = await studio.json<{job: JobState}>('/api/library/images', {json: {episode: EPISODE}});
    expect(job).toMatchObject({kind: 'szenenbilder', label: 'Szenenbilder berechnen: Brückenbauen, Teil 1', cancellable: true});
    expect((await studio.finished(job)).result).toEqual({rendered: 2, failed: 0, missing: []});
    await studio.finished((await studio.json<{job: JobState}>('/api/library/images', {json: {episode: null, again: true}})).job);
    expect(requests[0].signal).toBeInstanceOf(AbortSignal);
    expect(requests.map(({episodes, again}) => [episodes.length, again])).toEqual([[1, undefined], [2, true]]);
    expect((await studio.request('/api/library/images', {json: {episode: 'weg'}})).status).toBe(404);
  });

  it('sichert und holt als Auftrag, und nur auf Anfrage', async () => {
    expect(await studio.json('/api/library/sync')).toMatchObject({possible: false, restart: 'nein'});
    const save = await studio.json<{job: JobState}>('/api/library/sync/save', {json: {}});
    expect((await studio.finished(save.job)).result).toEqual({episodes: [EPISODE], profiles: []});
    expect(saves).toHaveLength(1);
    const update = await studio.json<{job: JobState}>('/api/library/sync/update', {json: {}});
    expect((await studio.finished(update.job)).result).toMatchObject({parts: [{name: 'Erklärfilme'}, {name: 'Erscheinungsbild'}, {name: 'Programm'}]});
  });

  it('bereitet eine Szene zum Abspielen vor und gibt nur ihre Dateien heraus', async () => {
    const {job} = await studio.json<{job: JobState}>('/api/library/play', {json: {episode: EPISODE, scene: '01a'}});
    expect(job).toMatchObject({kind: 'szene', label: 'Szene 01a zum Abspielen vorbereiten', cancellable: true});
    expect((await studio.finished(job)).result).toMatchObject({episode: EPISODE, scene: '01a', sound: null});
    expect(plays).toEqual(['01a']);
    expect((await studio.request('/api/library/play', {json: {episode: EPISODE, scene: '99'}})).status).toBe(404);

    const work = path.join(studio.root, 'analysis', 'bibliothek', 'film', ...EPISODE.split('/'));
    await fs.mkdir(path.join(work, 'szenen'), {recursive: true});
    await fs.writeFile(path.join(work, 'szenen', 's01a.szene.json'), '{"frames": []}');
    await fs.writeFile(path.join(work, 'szenenliste.tsv'), 'szene');
    const file = (episode: string, name: string) => studio.request(`/api/library/play-file?${new URLSearchParams({episode, name}).toString()}`);
    expect(await (await file(EPISODE, 'szenen/s01a.szene.json')).json()).toEqual({frames: []});
    for (const [episode, name] of [[EPISODE, 'szenenliste.tsv'], [EPISODE, 'szenen/../szenenliste.tsv'], [EPISODE, 'abspielen/01a.wav'], ['../..', 'szenen/s01a.szene.json']]) {
      expect((await file(episode, name)).status).toBe(404);
    }
  });

  it('rendert den Film einer Folge als Auftrag und bricht ihn auf Wunsch ab', async () => {
    const start = (json: unknown) => studio.json<{job: JobState}>('/api/library/film', {json});
    const {job} = await start({episode: EPISODE, draft: false});
    expect(job).toMatchObject({kind: 'erklaerfilm', label: 'Film rendern: Brückenbauen, Teil 1', cancellable: true});
    expect(await studio.finished(job)).toMatchObject({status: 'fertig', result: {episode: EPISODE, file: 'output/fluss/a.mp4'}});
    expect((await studio.request(`/api/jobs/${job.id}/cancel`, {method: 'POST'})).status).toBe(409);

    const draft = await start({episode: EPISODE, draft: true});
    expect((await studio.request(`/api/jobs/${draft.job.id}/cancel`, {method: 'POST'})).status).toBe(200);
    expect(await studio.finished(draft.job)).toMatchObject({status: 'abgebrochen', error: null});
    expect(films.map((film) => [film.folder, film.episode, film.draft])).toEqual([[folder, EPISODE, false], [folder, EPISODE, true]]);
  });

  it('rendert keine geplante und keine unvollständig gezeichnete Folge', async () => {
    const attempt = async (episode: string) => {
      const response = await studio.request('/api/library/film', {json: {episode, draft: true}});
      return [response.status, ((await response.json()) as {error: string}).error];
    };
    expect((await attempt('fehlt'))[0]).toBe(404);
    expect(await attempt('fluss-bruecke/clips/clip-02')).toEqual([409, expect.stringContaining('geplant')]);
    const description = path.join(folder, ...EPISODE.split('/'), 'szenen', 's01b.json');
    const before = await fs.readFile(description, 'utf8');
    await fs.rm(description);
    expect(await attempt(EPISODE)).toEqual([409, 'Diese Szenen sind noch nicht gezeichnet: 01b.']);
    await fs.writeFile(description, before);
  });

  it('verändert den Ordner der Erklärfilme nicht', async () => {
    const files = await fs.readdir(path.join(folder, ...EPISODE.split('/')), {recursive: true});
    expect(files.sort()).toEqual(['szenen', path.join('szenen', 's01a.json'), path.join('szenen', 's01b.json'), 'szenenliste.tsv'].sort());
  });

  it('ändert eine Szene, nimmt die Änderung zurück und liefert jeweils den neuen Stand', async () => {
    const textOf = ({library}: EditResponse) => library.episodes[0].scenes.find((scene) => scene.id === '01a')?.text;
    const change = {episode: EPISODE, scene: '01a', stand: 'eins', change: {stimmung: 'abend'}, label: 'Tageszeit gewählt'};
    const changed = await studio.json<EditResponse>('/api/library/edit', {json: change});
    expect([textOf(changed), changed.notes, changed.edit.undo?.label]).toEqual(['Das Wasser steigt. Seit heute.', ['Bitte ansehen.'], 'Tageszeit gewählt']);
    const undone = await studio.json<EditResponse>('/api/library/edit/undo', {json: {episode: EPISODE}});
    expect([textOf(undone), undone.scene, undone.edit.undo]).toEqual(['Das Wasser steigt. Seit gestern.', '01a', null]);

    expect((await studio.request('/api/library/edit', {json: {...change, change: {stimme: {}}}})).status).toBe(400);
    const refused = await studio.request('/api/library/edit/choices');
    expect([refused.status, ((await refused.json()) as {error: string}).error]).toEqual([409, 'Die Auswahl fehlt.']);
    for (const name of ['..%2Fanmerkungen.json', 'anmerkungen.json']) expect((await studio.request(`/api/library/preview/${name}`)).status).toBe(404);
  });
});
