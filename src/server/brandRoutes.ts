import path from 'node:path';
import type {Express} from 'express';
import {BRAND_PAGE, BrandExistsError, brandFile, brandFolder, hasBrandPage, listBrandProfiles, readBrandProfile, saveBrandProfile} from '../services/library/brand';
import {readLibrary} from '../services/library/library';
import {brandFilmSchema, brandSaveSchema} from '../shared/brand';
import {filmGaps, plainText, type LibraryEpisode} from '../shared/library';
import type {JobManager} from './jobs';
import {HttpError} from './httpError';
import {folderOrFail, sendFile, type LibraryRouteContext} from './libraryRoutes';

/**
 * Der Bereich „Erscheinungsbild“: Er zeigt die Seite zum Einstellen aus dem Repository des Erscheinungsbilds in einem Rahmen und
 * gibt ihr Profile, Folgen und das Rendern. In den Ordner der Erklärfilme schreibt nur „Profil speichern“, und nur unter
 * animationssystem/profile/.
 */

const NO_PAGE = 'Der CI-Editor wurde nicht gefunden. Bitte das Repository „nozilla-ci“ neben den Ordner der Erklärfilme legen und auf den neuesten Stand bringen.';
/** Vier Schriften und eine Wortmarke, als Text verpackt. Größer als die übrigen Anfragen, siehe app.ts. */
export const BRAND_SAVE_LIMIT = '60mb';

const renderable = (episode: LibraryEpisode) => episode.scenes.length > 0 && filmGaps(episode).undrawn.length === 0;

export function registerBrandRoutes(app: Express, {root, services, config, asUserError, jobs}: LibraryRouteContext & {jobs: JobManager}): void {
  /** Der letzte Film von dieser Seite. Nach dem Neuladen folgt sie ihm weiter, solange er läuft. */
  let lastFilm: string | null = null;

  app.get('/nozilla-ci/*name', async (request, response) => {
    const file = await brandFile(brandFolder(await folderOrFail(root)), [request.params.name].flat().join('/'));
    if (file === null) throw new HttpError(404, 'Diese Datei gibt es nicht.');
    await sendFile(response, path.dirname(file), path.basename(file), 'no-cache');
  });

  app.get('/api/brand/page', async (_request, response) => {
    if (!(await hasBrandPage(brandFolder(await folderOrFail(root))))) throw new HttpError(409, NO_PAGE);
    response.json({url: `/nozilla-ci/${BRAND_PAGE}?studio`});
  });

  app.get('/api/brand', async (_request, response) => {
    const folder = await folderOrFail(root);
    const [profile, episodes] = await Promise.all([asUserError(409, listBrandProfiles(folder, services.brandTool)), readLibrary(root, folder)]);
    const current = jobs.current();
    response.json({
      profile,
      folgen: episodes.filter(renderable).map((episode) => ({ordner: episode.key, serie: episode.seriesName, name: `${episode.label} · ${plainText(episode.title)}`})),
      auftrag: current?.id === lastFilm ? current : null,
    });
  });

  app.get('/api/brand/profile', async (request, response) => {
    const id = typeof request.query.id === 'string' ? request.query.id : '';
    const version = typeof request.query.fassung === 'string' ? request.query.fassung : null;
    response.json(await asUserError(409, readBrandProfile(await folderOrFail(root), id, version, services.brandTool)));
  });

  app.post('/api/brand/profile', async (request, response) => {
    const wanted = brandSaveSchema.parse(request.body);
    try {
      response.json(await saveBrandProfile(await folderOrFail(root), wanted, services.brandTool));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error instanceof BrandExistsError) response.status(409).json({error: error.message, vorhanden: error.state});
      else throw new HttpError(400, error instanceof Error ? error.message : String(error));
    }
  });

  app.post('/api/brand/film', async (request, response) => {
    const {profile, episode: key, draft} = brandFilmSchema.parse(request.body);
    const folder = await folderOrFail(root);
    const episode = key === null ? null : (await readLibrary(root, folder)).find((entry) => entry.key === key);
    if (episode === undefined || (episode !== null && !renderable(episode))) throw new HttpError(404, 'Diese Folge gibt es nicht oder ihre Szenen sind noch nicht gezeichnet.');
    const studio = await config();
    const what = episode === null ? 'Probe' : `${episode.seriesName}, ${episode.label}`;
    const job = jobs.start({kind: 'erklaerfilm', project: null, label: `${draft ? 'Entwurf' : 'Film'} im Erscheinungsbild „${profile}“ rendern: ${what}`, cancellable: true}, (report) => {
      report.progress('Wird vorbereitet', null);
      return services.renderEpisodeFilm({root, config: studio, folder, episode: key ?? 'probe', profile, draft, signal: report.signal, onProgress: (stage, percent) => report.progress(stage, percent)});
    });
    lastFilm = job.id;
    response.status(202).json({job});
  });
}
