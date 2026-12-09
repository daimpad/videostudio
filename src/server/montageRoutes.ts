import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {Express, Request, Response} from 'express';
import {z} from 'zod';
import {findMissingAssets, loadDesign} from '../services/design';
import {cachedProbe} from '../services/ffmpeg/probe';
import type {MediaServer} from '../services/media/server';
import {importMaterial, listMaterial, MaterialNameTakenError, type ImportedMaterial} from '../services/montage/material';
import {
  approveMontageProject,
  createMontageProject,
  inspectMontage,
  isMontage,
  loadMontage,
  MontageConflictError,
  montageFingerprint,
  readMontageSource,
  saveMontageContent,
  type MontageProjectSource,
  type MontageState,
} from '../services/montage/montage';
import {projectPaths} from '../services/paths';
import {loadEdit} from '../services/projects/edit';
import {listOutputs, type OutputEntry} from '../services/projects/outputs';
import type {RunQcResult} from '../services/qc/runQc';
import type {RenderStage} from '../services/render/renderCore';
import type {MontageBundle, MontageResponse, MontageSourceBundle, MontageSummary, OutputFile, RenderJobResult} from '../shared/api';
import type {StudioConfig} from '../shared/config';
import {resolveDesign} from '../shared/design';
import {MONTAGE_AUDIO_EXTENSIONS, MONTAGE_IMAGE_EXTENSIONS} from '../shared/montage';
import type {MontageFinding} from '../shared/montageCheck';
import {SLUG_PATTERN} from '../shared/slug';
import type {StudioServices} from './app';
import {HttpError} from './httpError';
import type {JobSpec, JobWork} from './jobs';
import {receiveUpload, safeFileName, tooLargeMessage} from './uploads';

/**
 * Die Montagen in der Schnittstelle der Oberfläche. Wie bei den Projekten entscheidet hier nichts selbst:
 * Jede Route prüft die Eingabe, ruft den Dienst hinter "studio montage …" auf und gibt den neuen Stand zurück (MontageBundle).
 * Eine Montage hat ihre eigenen Adressen unter /api/montages. Die Routen der Projekte kennen sie nicht, und umgekehrt.
 *
 * Zwei Dinge schützen, was dem Nutzer gehört:
 * - Speichern und Freigeben nennen die Prüfsumme des Stands, den die Oberfläche zeigt. Steht in der Datei inzwischen
 *   etwas anderes (die Schnittliste lässt sich auch von Hand ändern), wird nichts überschrieben und nichts freigegeben.
 * - Die Freigabe kommt nie mit der Schnittliste herein. Sie entsteht nur über die Route "approve", die der Nutzer auslöst.
 */

/** Was die Routen der Montagen vom Server brauchen. */
export interface MontageRouteContext {
  root: string;
  pythonDir: string;
  assetsDir: string;
  media: MediaServer;
  services: StudioServices;
  config: () => Promise<StudioConfig>;
  /** Macht aus einem Fachfehler eines Dienstes eine Antwort mit diesem Status. */
  asUserError<T>(status: number, work: Promise<T>): Promise<T>;
  startJob(response: Response, spec: JobSpec, work: JobWork): void;
  toOutputFile(slug: string, entry: OutputEntry, area: 'projects' | 'montages'): OutputFile;
  qcResult(qc: RunQcResult | null): RenderJobResult['qc'];
  /** Schickt eine gerenderte Datei aus der Liste der Ergebnisse. */
  sendOutput(response: Response, slug: string, kind: string, name: string): Promise<void>;
  renderStages: Record<RenderStage, string>;
  qcStage: string;
}

const MATERIAL_EXTENSIONS = [...MONTAGE_AUDIO_EXTENSIONS, ...MONTAGE_IMAGE_EXTENSIONS].map((extension) => `.${extension}`);
/** Größte Datei, die als Material angenommen wird. Ein unkomprimiertes Musikstück von zehn Minuten hat rund 100 MB. */
const MAX_MATERIAL_BYTES = 300_000_000;
/** So viele Namen werden durchprobiert, wenn der Name einer hochgeladenen Datei schon vergeben ist. */
const MAX_NAME_ATTEMPTS = 100;

const createBody = z.strictObject({name: z.string().trim().min(1, 'Die Montage braucht einen Namen.').max(120)});
const list = z.array(z.unknown());
const saveBody = z.strictObject({
  base: z.string().min(1),
  // Nur der Inhalt: Kennung, Name und Freigabe nimmt diese Route nicht an. Geprüft wird er im Dienst gegen das ganze Format.
  content: z.strictObject({clips: list, lowerThirds: list, textOverlays: list, audio: list, effects: list, images: list, captions: z.unknown().optional()}),
});
const approveBody = z.strictObject({fingerprint: z.string().min(1)});
const renderBody = z.strictObject({quality: z.enum(['entwurf', 'final'])});
const qcBody = z.strictObject({fileName: z.string().min(1).max(200)});
const openFolderBody = z.strictObject({target: z.enum(['output', 'entwuerfe', 'projekt'])});

const single = (value: string | string[] | undefined): string => (Array.isArray(value) ? value.join('/') : (value ?? ''));
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const findingLine = (finding: MontageFinding) => `- ${finding.clipId === null ? '' : `${finding.clipId}: `}${finding.message}`;
const errorCount = (count: number) => (count === 1 ? 'einen Fehler' : `${count} Fehler`);

export function registerMontageRoutes(app: Express, context: MontageRouteContext): void {
  const {root, media, services, config, asUserError} = context;
  /**
   * Arbeitskopien und Material werden nur neu gemessen, wenn sich die Datei geändert hat: Die Oberfläche holt den Stand
   * nach jeder Änderung an der Schnittliste. Die Prüfsummen des Materials, an denen die Freigabe hängt, werden jedes Mal neu gebildet.
   */
  const measure = {probe: cachedProbe()};

  /** Die Prüfsumme der Schnittliste, die dieser Lauf des Servers zuletzt für die Oberfläche geschrieben hat, je Montage. */
  const writtenHere = new Map<string, string>();

  /** Prüft die Kennung aus der Adresse und dass es die Montage gibt. */
  async function existingMontage(request: Request): Promise<string> {
    const slug = single(request.params.slug);
    if (!SLUG_PATTERN.test(slug)) throw new HttpError(400, `Ungültige Kennung einer Montage: "${slug}"`);
    if (!(await isMontage(root, slug))) throw new HttpError(404, `Diese Montage gibt es nicht: ${slug}`);
    return slug;
  }

  const sourceBundle = (source: MontageProjectSource): MontageSourceBundle => ({
    project: source.project,
    exists: source.exists,
    videoUrl: source.working === null ? null : media.workingVideoUrl(source.project),
    working: source.working,
    sourceFrames: source.sourceFrames,
    transcript: source.transcript,
  });

  /** Der Stand der Montage. Eine Schnittliste, die sich nicht lesen lässt, ist ein Zustand, den der Nutzer beheben kann. */
  const stateOf = async (slug: string): Promise<MontageState> => asUserError(422, inspectMontage(root, await config(), slug, measure));

  async function bundleOf(slug: string): Promise<MontageBundle> {
    const studio = await config();
    const state = await asUserError(422, inspectMontage(root, studio, slug, measure));
    const files = await listMaterial(root, studio, slug, measure);
    const edit = await asUserError(422, loadEdit(root, slug));
    const design = await loadDesign(root);
    const missing = await findMissingAssets(context.assetsDir, resolveDesign(design, edit.designOverrides), edit.logo.enabled);
    return {
      montage: state.montage,
      fingerprint: state.current.fingerprint,
      approval: state.approval,
      sources: [...state.sources.values()].map(sourceBundle),
      material: files.map((file) => ({...file, url: media.materialUrl(slug, file.file)})),
      edit,
      design,
      outputs: (await listOutputs(root, slug)).map((entry) => context.toOutputFile(slug, entry, 'montages')),
      missingAssets: missing.map((asset) => `${asset.kind}: ${path.basename(asset.file)}`),
      file: state.paths.montageFile,
    };
  }

  const changed = async (slug: string, warnings: string[] = []): Promise<MontageResponse> => ({bundle: await bundleOf(slug), warnings});

  async function summaries(): Promise<MontageSummary[]> {
    const entries = await fs.readdir(path.join(root, 'projects')).catch(() => [] as string[]);
    const montages: MontageSummary[] = [];
    for (const entry of entries) {
      if (!(await isMontage(root, entry))) continue;
      const exports = (await listOutputs(root, entry)).filter((output) => output.kind === 'final').length;
      try {
        const montage = await loadMontage(root, entry);
        montages.push({id: montage.id, name: montage.name, createdAt: montage.createdAt, clips: montage.clips.length, exports, problem: null});
      } catch (error) {
        // Eine beschädigte Schnittliste soll nicht still verschwinden: Sie steht in der Liste, mit dem Grund.
        montages.push({id: entry, name: entry, createdAt: null, clips: null, exports, problem: errorText(error)});
      }
    }
    return montages.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.id.localeCompare(b.id));
  }

  /** Legt die hochgeladene Datei ins Material. Ist der Name für eine andere Datei vergeben, bekommt sie eine Nummer. */
  async function importUnderFreeName(slug: string, source: string, fileName: string): Promise<ImportedMaterial> {
    const studio = await config();
    const extension = path.extname(fileName);
    const stem = fileName.slice(0, fileName.length - extension.length);
    for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt++) {
      const name = attempt === 1 ? fileName : `${stem}-${attempt}${extension}`;
      try {
        return await importMaterial(root, studio, slug, source, {name});
      } catch (error) {
        if (error instanceof MaterialNameTakenError) continue;
        throw new HttpError(400, errorText(error).replace(source, fileName));
      }
    }
    throw new HttpError(409, `Für "${fileName}" ist im Materialordner kein Name mehr frei. Bitte die Datei unter einem anderen Namen hochladen.`);
  }

  // ---- Übersicht ----

  app.get('/api/montages', async (_request, response) => {
    response.json(await summaries());
  });

  app.post('/api/montages', async (request, response) => {
    const {name} = createBody.parse(request.body);
    const montage = await asUserError(400, createMontageProject(root, name));
    response.status(201).json(await changed(montage.id));
  });

  app.get('/api/montages/:slug', async (request, response) => {
    response.json(await changed(await existingMontage(request)));
  });

  /** Was eine Montage von einem Clip-Projekt braucht, bevor der erste Ausschnitt daraus in der Schnittliste steht. */
  app.get('/api/montage-sources/:project', async (request, response) => {
    const project = single(request.params.project);
    if (!SLUG_PATTERN.test(project)) throw new HttpError(400, `Ungültige Projektkennung: "${project}"`);
    const source = await asUserError(422, readMontageSource(root, await config(), project, measure));
    if (!source.exists) throw new HttpError(404, `Dieses Clip-Projekt gibt es nicht: ${project}`);
    response.json(sourceBundle(source));
  });

  // ---- Schnittliste ----

  app.put('/api/montages/:slug/list', async (request, response) => {
    const slug = await existingMontage(request);
    const body = saveBody.parse(request.body);
    try {
      // Ein Stand, der nicht aus diesem Lauf der Oberfläche stammt (von Hand geschrieben oder von früher), wird vor dem Ersetzen aufgehoben.
      const saved = await saveMontageContent(root, slug, body.content, {base: body.base, keepPrevious: writtenHere.get(slug) !== body.base});
      writtenHere.set(slug, montageFingerprint(saved));
    } catch (error) {
      throw new HttpError(error instanceof MontageConflictError ? 409 : 400, errorText(error));
    }
    response.json(await changed(slug));
  });

  // Die Freigabe ist die Entscheidung des Nutzers. Sie gilt für genau den Stand, den die Oberfläche gezeigt hat.
  app.post('/api/montages/:slug/approve', async (request, response) => {
    const slug = await existingMontage(request);
    const {fingerprint} = approveBody.parse(request.body);
    const state = await stateOf(slug);
    if (state.current.fingerprint !== fingerprint) {
      throw new HttpError(
        409,
        `Die Schnittliste von "${slug}" wurde inzwischen außerhalb der Oberfläche geändert. Freigegeben wird nur, was hier zu sehen war. ` +
          'Bitte die Montage neu laden, ansehen und dann freigeben.',
      );
    }
    const errors = state.check.findings.filter((finding) => finding.level === 'fehler');
    if (errors.length > 0) {
      throw new HttpError(
        409,
        [`Die Schnittliste wird nicht freigegeben, die Prüfung meldet ${errorCount(errors.length)}:`, ...errors.map(findingLine), 'Bitte zuerst im Bereich Schnittliste beheben.'].join('\n'),
      );
    }
    const approved = await asUserError(409, approveMontageProject(root, await config(), slug));
    response.json({...(await changed(slug)), archivedTo: approved.archivedTo});
  });

  // ---- Ton und Bilder ----

  app.post('/api/montages/:slug/material', async (request, response) => {
    try {
      const slug = await existingMontage(request);
      const fileName = safeFileName(request.query.name, MATERIAL_EXTENSIONS);
      if (Number(request.headers['content-length'] ?? 0) > MAX_MATERIAL_BYTES) throw new HttpError(413, tooLargeMessage(MAX_MATERIAL_BYTES));
      // Die Datei kommt erst in einen Zwischenordner. In den Materialordner legt sie allein importMaterial, das nie etwas ersetzt.
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-material-'));
      try {
        const received = await receiveUpload(request, tempDir, fileName, {maxBytes: MAX_MATERIAL_BYTES});
        const imported = await importUnderFreeName(slug, received.path, fileName);
        response.json({...(await changed(slug)), file: imported.file, copied: imported.copied});
      } finally {
        await fs.rm(tempDir, {recursive: true, force: true});
      }
    } catch (error) {
      request.resume();
      throw error;
    }
  });

  // ---- Entwurf und fertiges Video ----

  app.post('/api/montages/:slug/render', async (request, response) => {
    const slug = await existingMontage(request);
    const body = renderBody.parse(request.body);
    const draft = body.quality === 'entwurf';
    // Sagt vor dem Start, warum der Lauf scheitern würde. Die eigentliche Entscheidung trifft weiterhin prepareMontage beim Rendern.
    const state = await stateOf(slug);
    const errors = state.check.findings.filter((finding) => finding.level === 'fehler');
    if (state.check.timeline === null) {
      throw new HttpError(409, ['Die Schnittliste lässt sich so noch nicht zeigen:', ...errors.map(findingLine)].join('\n'));
    }
    if (!draft && errors.length > 0) {
      throw new HttpError(
        409,
        [
          `Aus der Schnittliste entsteht kein fertiges Video, die Prüfung meldet ${errorCount(errors.length)}:`,
          ...errors.map(findingLine),
          'Zum Anhören lässt sich ein Entwurf rendern. Er ist im Bild als nicht freigegeben gekennzeichnet.',
        ].join('\n'),
      );
    }
    if (!draft && !state.approval.approved) {
      throw new HttpError(
        409,
        `${state.approval.message} Das fertige Video entsteht erst nach der Freigabe im Bereich Schnittliste. Ein Entwurf lässt sich auch ohne sie rendern.`,
      );
    }
    context.startJob(response, {kind: 'export', project: slug, label: `${draft ? 'Entwurf rendern' : 'Video exportieren'}: ${state.montage.name}`}, async (report) => {
      const result = await services.renderMontage(root, await config(), slug, {
        draft,
        pythonDir: context.pythonDir,
        onProgress: (stage, percent) => report.progress(context.renderStages[stage], percent),
      });
      return {
        fileName: path.basename(result.output),
        verified: result.report.verification.ok,
        problems: result.report.verification.problems,
        warnings: result.report.warnings,
        qc: context.qcResult(result.qc),
        qcError: result.qcError,
      } satisfies RenderJobResult;
    });
  });

  // Prüft ein vorhandenes fertiges Video (erneut). Geschrieben wird nur der Prüfbericht in analysis/.
  app.post('/api/montages/:slug/qc', async (request, response) => {
    const slug = await existingMontage(request);
    const {fileName} = qcBody.parse(request.body);
    // Geprüft wird nur, was die Liste der Ergebnisse nennt. Der Name aus der Anfrage wird nie selbst zum Pfad.
    const entry = (await listOutputs(root, slug)).find((candidate) => candidate.kind === 'final' && candidate.fileName === fileName);
    const version = entry ? Number(/-v(\d+)\.mp4$/.exec(entry.fileName)?.[1]) : NaN;
    if (!entry || !Number.isInteger(version)) throw new HttpError(404, 'Dieses fertige Video gibt es nicht.');
    context.startJob(response, {kind: 'pruefung', project: slug, label: `Video prüfen: ${entry.fileName}`}, async (report) => {
      const result = await services.runQc(root, await config(), slug, {
        exportVersion: version,
        pythonDir: context.pythonDir,
        onProgress: (percent) => report.progress(context.qcStage, percent),
      });
      return {fileName: entry.fileName, problems: [], warnings: [], qc: context.qcResult(result), qcError: null} satisfies RenderJobResult;
    });
  });

  app.get('/api/montages/:slug/files/:kind/:name', async (request, response) => {
    const slug = await existingMontage(request);
    await context.sendOutput(response, slug, single(request.params.kind), single(request.params.name));
  });

  app.post('/api/montages/:slug/open-folder', async (request, response) => {
    const slug = await existingMontage(request);
    const {target} = openFolderBody.parse(request.body);
    const paths = projectPaths(root, slug);
    const dir = target === 'output' ? paths.outputDir : target === 'entwuerfe' ? paths.rendersDir : paths.dir;
    await fs.mkdir(dir, {recursive: true});
    await services.openFolder(dir);
    response.json({opened: dir});
  });
}
