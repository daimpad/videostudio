import path from 'node:path';
import type {Express, Request, Response} from 'express';
import {z} from 'zod';
import {cardImageFile, changeScene, checkEpisodeRules, PREVIEW_NAME, previewScene, readEditChoices, readEpisodeEdit, undoChange} from '../services/library/edit';
import {findLibraryFolder, saveLibraryFolder} from '../services/library/folder';
import {libraryFilmFile, readLibrary} from '../services/library/library';
import {brandFolder} from '../services/library/brand';
import {playFile} from '../services/library/play';
import {readSyncState} from '../services/library/sync';
import {loadLibraryNotes, updateLibraryNotes} from '../services/library/notes';
import {libraryImageFile, libraryPreviewDir} from '../services/library/paths';
import {addNote, approvalSchema, changeNote, filmGaps, handoverText, newNoteSchema, noteChangeSchema, removeNote, setApproval, type LibraryNotes, type LibraryResponse} from '../shared/library';
import {editRequestSchema, previewRequestSchema, type EditResponse} from '../shared/libraryEdit';
import type {StudioConfig} from '../shared/config';
import type {StudioServices} from './app';
import {HttpError} from './httpError';
import type {JobSpec, JobWork} from './jobs';

/**
 * Die Bibliothek der Erklärfilme in der Schnittstelle der Oberfläche. In den Ordner der Erklärfilme schreibt nur der Editor, und
 * nur die Änderung, die der Nutzer gerade vorgenommen hat.
 * Anmerkungen, Abnahmen, Szenenbilder und der Pfad des Ordners liegen unter analysis/bibliothek/.
 */

export interface LibraryRouteContext {
  root: string;
  /** Ordner des Programms. */
  codeRoot: string;
  services: StudioServices;
  config: () => Promise<StudioConfig>;
  asUserError<T>(status: number, work: Promise<T>): Promise<T>;
  startJob(response: Response, spec: JobSpec, work: JobWork): void;
}

const folderBody = z.strictObject({folder: z.string().min(1).max(1000)});
const imagesBody = z.strictObject({
  /** null: alle Folgen */
  episode: z.string().nullable(),
  again: z.boolean().optional(),
});
const episodeBody = z.strictObject({episode: z.string().min(1)});
const filmBody = z.strictObject({episode: z.string().min(1), draft: z.boolean()});
const playBody = z.strictObject({episode: z.string().min(1), scene: z.string().min(1)});
const NO_FOLDER = 'Der Ordner der Erklärfilme ist nicht eingetragen.';
const NO_NOTE = 'Diese Anmerkung gibt es nicht mehr.';

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export function sendFile(response: Response, dir: string, name: string, cache: string): Promise<void> {
  return new Promise((resolve, reject) => {
    response.sendFile(name, {root: dir, dotfiles: 'deny', headers: {'Cache-Control': cache}}, (error) => {
      // Der Browser bricht Abschnitte beim Springen im Video regelmäßig ab. Das ist kein Fehler.
      if (error && !response.headersSent) reject((error as NodeJS.ErrnoException).code === 'ENOENT' ? new HttpError(404, 'Diese Datei gibt es nicht.') : error);
      else resolve();
    });
  });
}

/** Der Ordner der Erklärfilme, oder die Meldung, dass er fehlt. */
export async function folderOrFail(root: string): Promise<string> {
  const folder = await findLibraryFolder(root);
  if (folder === null) throw new HttpError(409, NO_FOLDER);
  return folder;
}

export function registerLibraryRoutes(app: Express, {root, codeRoot, services, config, asUserError, startJob}: LibraryRouteContext): void {
  const libraryNow = async (): Promise<LibraryResponse> => {
    const folder = await findLibraryFolder(root);
    const notes = await loadLibraryNotes(root);
    return {folder, episodes: folder === null ? [] : await readLibrary(root, folder), notes};
  };
  const change = async (response: Response, update: (notes: LibraryNotes) => LibraryNotes | null) => {
    const notes = await updateLibraryNotes(root, update);
    if (notes === null) throw new HttpError(404, NO_NOTE);
    response.json({notes});
  };
  const numberOf = (request: Request) => Number(request.params.number);

  app.get('/api/library', async (_request, response) => {
    response.json(await libraryNow());
  });

  app.put('/api/library/folder', async (request, response) => {
    await asUserError(400, saveLibraryFolder(root, folderBody.parse(request.body).folder));
    response.json(await libraryNow());
  });

  app.post('/api/library/images', async (request, response) => {
    const {episode, again} = imagesBody.parse(request.body);
    const folder = await folderOrFail(root);
    const all = await readLibrary(root, folder);
    const episodes = episode === null ? all : all.filter((entry) => entry.key === episode);
    if (episodes.length === 0) throw new HttpError(404, 'Diese Folge gibt es nicht.');
    const studio = await config();
    const label = episode === null ? 'Szenenbilder aller Folgen berechnen' : `Szenenbilder berechnen: ${episodes[0].seriesName}, ${episodes[0].label}`;
    startJob(response, {kind: 'szenenbilder', project: null, label, cancellable: true}, (report) => {
      report.progress('Wird vorbereitet', null);
      return services.renderLibraryImages({
        root,
        config: studio,
        folder,
        episodes,
        again,
        signal: report.signal,
        onProgress: (done, total, entry) => report.progress(`${entry.seriesName}, ${entry.label}: ${done} von ${total}`, (done / total) * 100),
      });
    });
  });

  app.get('/api/library/image', async (request, response) => {
    let file: string;
    try {
      file = libraryImageFile(root, text(request.query.episode), text(request.query.name));
    } catch {
      throw new HttpError(404, 'Dieses Bild gibt es nicht.');
    }
    // Die Adresse trägt den Stand der Szene. Nach erneutem Berechnen desselben Stands muss der Browser nachfragen.
    await sendFile(response, path.dirname(file), path.basename(file), 'no-cache');
  });

  // ---- Editor ----

  const editor = async () => ({root, folder: await folderOrFail(root), tool: services.libraryEditTool});
  const answer = async (episode: string, scene: string, notes: string[]): Promise<EditResponse> => {
    const [edit, library] = await Promise.all([readEpisodeEdit(await editor(), episode), libraryNow()]);
    return {edit, library, scene, notes};
  };

  app.get('/api/library/edit', async (request, response) => {
    response.json(await asUserError(409, readEpisodeEdit(await editor(), text(request.query.episode))));
  });

  app.get('/api/library/edit/choices', async (_request, response) => {
    response.json(await asUserError(409, readEditChoices(await editor())));
  });

  app.post('/api/library/edit', async (request, response) => {
    const wanted = editRequestSchema.parse(request.body);
    const {notes} = await asUserError(409, changeScene(await editor(), wanted));
    response.json(await answer(wanted.episode, wanted.scene, notes));
  });

  app.post('/api/library/edit/undo', async (request, response) => {
    const {episode} = episodeBody.parse(request.body);
    const {scene} = await asUserError(409, undoChange(await editor(), episode));
    response.json(await answer(episode, scene, []));
  });

  app.post('/api/library/edit/preview', async (request, response) => {
    response.json(await asUserError(409, previewScene(await editor(), previewRequestSchema.parse(request.body))));
  });

  app.post('/api/library/edit/check', async (request, response) => {
    const {episode} = episodeBody.parse(request.body);
    const context = await editor();
    startJob(response, {kind: 'regelpruefung', project: null, label: 'Regeln der Szenen prüfen'}, (report) => {
      report.progress('Wird vorbereitet', null);
      return checkEpisodeRules(context, episode, (done, total) => report.progress(`${done} von ${total} Szenen geprüft`, total === 0 ? 100 : (done / total) * 100));
    });
  });

  app.get('/api/library/preview/:name', async (request, response) => {
    if (!PREVIEW_NAME.test(request.params.name)) throw new HttpError(404, 'Diese Vorschau gibt es nicht.');
    await sendFile(response, libraryPreviewDir(root), request.params.name, 'private, max-age=3600');
  });

  app.get('/api/library/card-image', async (request, response) => {
    const file = await cardImageFile(await folderOrFail(root), text(request.query.episode), text(request.query.name));
    if (file === null) throw new HttpError(404, 'Dieses Bild gibt es nicht.');
    await sendFile(response, path.dirname(file), path.basename(file), 'no-cache');
  });

  app.post('/api/library/film', async (request, response) => {
    const {episode: key, draft} = filmBody.parse(request.body);
    const folder = await folderOrFail(root);
    const episode = (await readLibrary(root, folder)).find((entry) => entry.key === key);
    if (episode === undefined) throw new HttpError(404, 'Diese Folge gibt es nicht.');
    const {undrawn} = filmGaps(episode);
    if (episode.scenes.length === 0) throw new HttpError(409, episode.problem ?? 'Diese Folge ist geplant. Es gibt noch keine Szenen.');
    if (undrawn.length > 0) throw new HttpError(409, `Diese Szenen sind noch nicht gezeichnet: ${undrawn.join(', ')}.`);
    const studio = await config();
    startJob(response, {kind: 'erklaerfilm', project: null, label: `${draft ? 'Entwurf' : 'Film'} rendern: ${episode.seriesName}, ${episode.label}`, cancellable: true}, (report) => {
      report.progress('Wird vorbereitet', null);
      return services.renderEpisodeFilm({root, config: studio, folder, episode: key, draft, signal: report.signal, onProgress: (stage, percent) => report.progress(stage, percent)});
    });
  });

  app.post('/api/library/play', async (request, response) => {
    const {episode: key, scene: id} = playBody.parse(request.body);
    const folder = await folderOrFail(root);
    const episode = (await readLibrary(root, folder)).find((entry) => entry.key === key);
    const scene = episode?.scenes.find((entry) => entry.id === id);
    if (episode === undefined || scene === undefined) throw new HttpError(404, 'Diese Szene gibt es nicht.');
    if (scene.kind === 'gezeichnet' && !scene.drawable) throw new HttpError(409, 'Diese Szene ist noch nicht gezeichnet.');
    const studio = await config();
    startJob(response, {kind: 'szene', project: null, label: `Szene ${id} zum Abspielen vorbereiten`, cancellable: true}, (report) => {
      report.progress('Wird vorbereitet', null);
      return services.prepareScenePlay({root, config: studio, folder, episode: key, scene: id, signal: report.signal, onProgress: (stage) => report.progress(stage, null)});
    });
  });

  app.get('/api/library/play-file', async (request, response) => {
    const file = playFile(root, text(request.query.episode), text(request.query.name));
    if (file === null) throw new HttpError(404, 'Diese Datei gibt es nicht.');
    await sendFile(response, path.dirname(file), path.basename(file), 'no-store');
  });

  app.get('/api/library/sync', async (_request, response) => {
    response.json(await readSyncState({root, folder: await folderOrFail(root)}));
  });

  app.post('/api/library/sync/save', async (_request, response) => {
    const folder = await folderOrFail(root);
    startJob(response, {kind: 'sichern', project: null, label: 'Änderungen sichern'}, (report) => {
      report.progress('Wird zu GitHub übertragen', null);
      return services.saveChanges({root, folder});
    });
  });

  app.post('/api/library/sync/update', async (_request, response) => {
    const folder = await folderOrFail(root);
    const parts = [
      {name: 'Erklärfilme', dir: folder},
      {name: 'Erscheinungsbild', dir: brandFolder(folder)},
      {name: 'Programm', dir: codeRoot, program: true},
    ];
    startJob(response, {kind: 'aktualisieren', project: null, label: 'Neuesten Stand holen', cancellable: true}, (report) =>
      services.updateStudio({parts, signal: report.signal, onProgress: (stage) => report.progress(stage, null)}),
    );
  });

  app.get('/api/library/film/:slug/:name', async (request, response) => {
    const file = libraryFilmFile(root, request.params.slug, request.params.name);
    if (file === null) throw new HttpError(404, 'Diesen Film gibt es nicht.');
    await sendFile(response, file.dir, file.name, 'no-cache');
  });

  app.post('/api/library/notes', async (request, response) => {
    const note = newNoteSchema.parse(request.body);
    await change(response, (notes) => addNote(notes, note, new Date().toISOString()));
  });

  app.patch('/api/library/notes/:number', async (request, response) => {
    const wanted = noteChangeSchema.parse(request.body);
    await change(response, (notes) => changeNote(notes, numberOf(request), wanted, new Date().toISOString()));
  });

  app.delete('/api/library/notes/:number', async (request, response) => {
    await change(response, (notes) => removeNote(notes, numberOf(request)));
  });

  app.put('/api/library/approval', async (request, response) => {
    const approval = approvalSchema.parse(request.body);
    await change(response, (notes) => setApproval(notes, approval));
  });

  app.get('/api/library/anmerkungen.md', async (_request, response) => {
    const {notes, episodes} = await libraryNow();
    response.set('Content-Disposition', 'attachment; filename="anmerkungen.md"').type('text/markdown; charset=utf-8').send(handoverText(notes, episodes));
  });
}
