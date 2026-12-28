import path from 'node:path';
import type {Express, Request, Response} from 'express';
import {z} from 'zod';
import {findLibraryFolder, saveLibraryFolder} from '../services/library/folder';
import {libraryFilmFile, readLibrary} from '../services/library/library';
import {loadLibraryNotes, updateLibraryNotes} from '../services/library/notes';
import {libraryImageFile} from '../services/library/paths';
import {addNote, approvalSchema, changeNote, handoverText, newNoteSchema, noteChangeSchema, removeNote, setApproval, type LibraryNotes, type LibraryResponse} from '../shared/library';
import type {StudioConfig} from '../shared/config';
import type {StudioServices} from './app';
import {HttpError} from './httpError';
import type {JobSpec, JobWork} from './jobs';

/**
 * Die Bibliothek der Erklärfilme in der Schnittstelle der Oberfläche. Der Ordner der Erklärfilme wird nur gelesen.
 * Anmerkungen, Abnahmen, Szenenbilder und der Pfad des Ordners liegen unter analysis/bibliothek/.
 */

export interface LibraryRouteContext {
  root: string;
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
const NO_FOLDER = 'Der Ordner der Erklärfilme ist nicht eingetragen.';
const NO_NOTE = 'Diese Anmerkung gibt es nicht mehr.';

const text = (value: unknown) => (typeof value === 'string' ? value : '');

function sendFile(response: Response, dir: string, name: string, cache: string): Promise<void> {
  return new Promise((resolve, reject) => {
    response.sendFile(name, {root: dir, dotfiles: 'deny', headers: {'Cache-Control': cache}}, (error) => {
      // Der Browser bricht Abschnitte beim Springen im Video regelmäßig ab. Das ist kein Fehler.
      if (error && !response.headersSent) reject((error as NodeJS.ErrnoException).code === 'ENOENT' ? new HttpError(404, 'Diese Datei gibt es nicht.') : error);
      else resolve();
    });
  });
}

export function registerLibraryRoutes(app: Express, {root, services, config, asUserError, startJob}: LibraryRouteContext): void {
  const folderOrFail = async () => {
    const folder = await findLibraryFolder(root);
    if (folder === null) throw new HttpError(409, NO_FOLDER);
    return folder;
  };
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
    const folder = await folderOrFail();
    const all = await readLibrary(root, folder);
    const episodes = episode === null ? all : all.filter((entry) => entry.key === episode);
    if (episodes.length === 0) throw new HttpError(404, 'Diese Folge gibt es nicht.');
    const studio = await config();
    const label = episode === null ? 'Szenenbilder aller Folgen berechnen' : `Szenenbilder berechnen: ${episodes[0].seriesName}, ${episodes[0].label}`;
    startJob(response, {kind: 'szenenbilder', project: null, label}, (report) => {
      report.progress('Wird vorbereitet', null);
      return services.renderLibraryImages({
        root,
        config: studio,
        folder,
        episodes,
        again,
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
