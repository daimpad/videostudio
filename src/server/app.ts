import fs from 'node:fs/promises';
import path from 'node:path';
import express, {type ErrorRequestHandler, type Express, type Request, type RequestHandler, type Response} from 'express';
import {z, ZodError} from 'zod';
import {loadStudioConfig} from '../services/config';
import type {claudeInvoker} from '../services/cutting/claudeAnalysis';
import {
  addManualCut,
  approveCutPlan,
  decideCuts,
  loadCutPlan,
  setCutRange,
  type proposeCuts,
  type ProposeResult,
} from '../services/cutting/cutPlan';
import {findMissingAssets, loadDesign, saveDesign} from '../services/design';
import {probeFile} from '../services/ffmpeg/probe';
import type {renderLibraryImages} from '../services/library/images';
import type {renderEpisodeFilm} from '../services/library/film';
import type {prepareScenePlay} from '../services/library/play';
import type {saveChanges, updateStudio} from '../services/library/sync';
import type {BrandTool} from '../services/library/brand';
import type {EditTool} from '../services/library/edit';
import type {MediaServer} from '../services/media/server';
import type {renderMontage} from '../services/montage/renderMontage';
import {projectPaths} from '../services/paths';
import {loadCorrections, saveSentenceCorrection} from '../services/projects/corrections';
import {loadEdit, saveEdit} from '../services/projects/edit';
import type {importVideo, ImportStage} from '../services/projects/importVideo';
import {listOutputs, type OutputEntry} from '../services/projects/outputs';
import type {runQc, RunQcResult} from '../services/qc/runQc';
import {listProjects, loadProject} from '../services/projects/store';
import {loadTranscript} from '../services/projects/transcript';
import type {renderProject, RenderStage} from '../services/render/renderProject';
import type {transcribeProject} from '../services/transcribe/transcribeProject';
import type {AssetList, BundleResponse, InputFile, OutputFile, ProjectBundle, ProjectSummary, RenderJobResult, StudioStatus} from '../shared/api';
import type {StudioConfig} from '../shared/config';
import {summarizeCutPlan} from '../shared/cutReview';
import {isOutdated, type CutMode} from '../shared/cutplan';
import {qcHeadline} from '../shared/qc';
import {designSchema, resolveDesign} from '../shared/design';
import {editSchema} from '../shared/edit';
import {OUTPUT_FORMAT} from '../shared/format';
import type {MediaInfo} from '../shared/media';
import {sourceFrameCount} from '../shared/renderProps';
import {SLUG_PATTERN} from '../shared/slug';
import {formatIssues} from '../shared/validation';
import {BRAND_SAVE_LIMIT, registerBrandRoutes} from './brandRoutes';
import {HttpError} from './httpError';
import {JobBusyError, type JobManager, type JobSpec, type JobWork} from './jobs';
import {registerLibraryRoutes} from './libraryRoutes';
import {registerMontageRoutes} from './montageRoutes';
import {receiveUpload, safeFileName, tooLargeMessage} from './uploads';

/**
 * Die Schnittstelle zwischen Oberfläche und Verarbeitung. Sie entscheidet nichts selbst: Jede Route prüft die Eingabe,
 * ruft den Dienst auf, der auch hinter der Kommandozeile steht, und gibt den neuen Stand des Projekts zurück.
 * Lang laufende Schritte (Import, Transkription, Schnittvorschläge, Export) laufen als Auftrag mit Fortschritt.
 * Die Routen der Montagen stehen in montageRoutes.ts, die der Bibliothek in libraryRoutes.ts, die des
 * Erscheinungsbilds in brandRoutes.ts.
 *
 * Schutz, weil hier privates Material und der Rechner des Nutzers erreichbar sind:
 * - der Server lauscht nur auf 127.0.0.1 (siehe start.ts)
 * - Anfragen mit fremder Host-Angabe werden abgewiesen (Schutz vor Webseiten, die einen Namen auf 127.0.0.1 zeigen lassen)
 * - schreibende Anfragen brauchen eine eigene Kopfzeile, die eine fremde Webseite nicht setzen kann
 * - keine Freigabe für andere Ursprünge (kein CORS), Einbetten der Antworten ist untersagt
 */

/** Die schweren Dienste. Tests ersetzen einzelne davon durch Attrappen. */
export interface StudioServices {
  /** Szenenbilder der Bibliothek. */
  renderLibraryImages: typeof renderLibraryImages;
  /** Baut den Film einer Folge der Bibliothek. */
  renderEpisodeFilm: typeof renderEpisodeFilm;
  /** Bereitet eine Szene zum Abspielen im Browser vor. */
  prepareScenePlay: typeof prepareScenePlay;
  /** Legt die Änderungen der Oberfläche auf GitHub ab. */
  saveChanges: typeof saveChanges;
  /** Holt den neuesten Stand von Erklärfilmen, Erscheinungsbild und Programm. */
  updateStudio: typeof updateStudio;
  /** Rechnet die Änderungen des Editors im Ordner der Erklärfilme. */
  libraryEditTool: EditTool;
  /** Liest und speichert Profile anderer Erscheinungsbilder. */
  brandTool: BrandTool;
  importVideo: typeof importVideo;
  transcribeProject: typeof transcribeProject;
  proposeCuts: typeof proposeCuts;
  renderProject: typeof renderProject;
  /** Entwurf und fertiges Video einer Montage. */
  renderMontage: typeof renderMontage;
  runQc: typeof runQc;
  claudeInvoker: typeof claudeInvoker;
  /** Ist Claude Code unter diesem Befehl startbar? */
  claudeAvailable: (command: string) => Promise<boolean>;
  openFolder: (dir: string) => Promise<void>;
}

export interface StudioAppOptions {
  /** Datenordner mit projects/, analysis/, output/, input/, config/ und assets/. */
  root: string;
  /** Ordner mit dem Programmcode und der Python-Umgebung. */
  codeRoot: string;
  /** Liefert der Vorschau die Arbeitskopien. */
  media: MediaServer;
  jobs: JobManager;
  services: StudioServices;
  /** Host-Angaben, unter denen der Server erreichbar sein darf, zum Beispiel "127.0.0.1:5177". */
  allowedHosts: () => ReadonlySet<string>;
  /** Liefert die Oberfläche aus. Fehlt in Tests, die nur die Schnittstelle prüfen. */
  ui?: RequestHandler | null;
}

const FPS = OUTPUT_FORMAT.fps;
const UI_HEADER = 'x-videostudio';
const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.mts'];
const LOGO_EXTENSIONS = ['.png', '.svg', '.jpg', '.jpeg', '.webp'];
const MAX_LOGO_BYTES = 5_000_000;
/** Schriften, die auf jedem Windows 11 installiert sind. */
const SYSTEM_FONTS = ['Segoe UI', 'Arial', 'Bahnschrift', 'Georgia', 'Impact', 'Verdana', 'Trebuchet MS', 'Times New Roman'];

const IMPORT_STAGES: Record<ImportStage, string> = {
  analyse: 'Video analysieren',
  arbeitskopie: 'Arbeitskopie anlegen',
  ton: 'Ton für die Transkription vorbereiten',
  pruefung: 'Prüfen',
};
const RENDER_STAGES: Record<RenderStage, string> = {
  vorbereiten: 'Vorbereiten',
  rendern: 'Rendern',
  ton: 'Ton anpassen',
  pruefung: 'Prüfen',
  qualitaet: 'Qualität prüfen',
};
const QC_STAGE = 'Qualität prüfen';
const TRANSCRIBE_STAGE = 'Sprache erkennen';

const importBody = z.strictObject({sourcePath: z.string().min(1), name: z.string().trim().max(120).optional()});
const analyzeBody = z.strictObject({claude: z.boolean().default(false), retranscribe: z.boolean().default(false)});
const proposeBody = z.strictObject({claude: z.boolean().default(false)});
const sentenceBody = z.strictObject({text: z.string().max(2000)});
const decideBody = z.strictObject({
  ids: z.union([z.literal('alle'), z.array(z.string()).min(1)]),
  decision: z.enum(['entfernt', 'behalten']),
});
const rangeBody = z.strictObject({startSec: z.number().min(0), endSec: z.number().positive()});
const manualCutBody = rangeBody.extend({reason: z.string().max(200).default('')});
const renderBody = z.strictObject({quality: z.enum(['entwurf', 'final']), cuts: z.enum(['freigegeben', 'vorschau', 'ohne'])});
const qcBody = z.strictObject({fileName: z.string().min(1).max(200)});
const openFolderBody = z.strictObject({target: z.enum(['output', 'entwuerfe', 'projekt'])});

const single = (value: string | string[] | undefined): string => (Array.isArray(value) ? value.join('/') : (value ?? ''));
const exists = (target: string) => fs.access(target).then(() => true, () => false);

export function createStudioApp(options: StudioAppOptions): Express {
  const {root, codeRoot, media, jobs, services} = options;
  const pythonDir = path.join(codeRoot, 'python');
  const assetsDir = path.join(root, 'assets');
  const inputDir = path.join(root, 'input');
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');

  // ---- Schutz ----

  app.use((request, response, next) => {
    if (!options.allowedHosts().has(request.headers.host ?? '')) {
      response.status(403).type('text/plain').send('Zugriff nur über die lokale Adresse');
      return;
    }
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const origin = request.headers.origin;
      const sameOrigin = origin === undefined || origin === `http://${request.headers.host}`;
      if (request.headers[UI_HEADER] !== '1' || !sameOrigin) {
        response.status(403).json({error: 'Änderungen nimmt der Server nur von der Oberfläche des Studios an.'});
        return;
      }
    }
    next();
  });
  // Zuerst die eine Anfrage, die größer sein darf. Gelesen wird jede nur einmal.
  app.use('/api/brand/profile', express.json({limit: BRAND_SAVE_LIMIT}));
  app.use(express.json({limit: '2mb'}));

  // ---- Hilfen ----

  const config = () => loadStudioConfig(root);

  /** Prüft die Kennung aus der Adresse und dass es das Projekt gibt. */
  async function existingSlug(request: Request): Promise<string> {
    const slug = single(request.params.slug);
    if (!SLUG_PATTERN.test(slug)) throw new HttpError(400, `Ungültige Projektkennung: "${slug}"`);
    await loadProject(root, slug);
    return slug;
  }

  /** Dienste melden Fachfehler als Error. Für die Oberfläche sind das Zustände, die der Nutzer beheben kann, keine Serverfehler. */
  async function asUserError<T>(status: number, work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (error instanceof HttpError || error instanceof ZodError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith('Projekt nicht gefunden')) throw error;
      throw new HttpError(status, message);
    }
  }

  const probes = new Map<string, {key: string; info: MediaInfo}>();

  /** Frisch gemessene Angaben zur Arbeitskopie. Gemessen wird nur neu, wenn sich die Datei geändert hat. */
  async function workingInfo(studio: StudioConfig, slug: string): Promise<MediaInfo> {
    const file = projectPaths(root, slug).workingVideo;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) throw new HttpError(409, `Die Arbeitskopie von "${slug}" fehlt. Bitte das Video neu importieren.`);
    const key = `${stat.mtimeMs}:${stat.size}`;
    const cached = probes.get(file);
    if (cached?.key === key) return cached.info;
    const {info} = await probeFile(file, studio.tools.ffprobe);
    probes.set(file, {key, info});
    return info;
  }

  /** `area` sagt, unter welcher Adresse die Datei zu holen ist: bei den Projekten oder bei den Montagen. */
  function toOutputFile(slug: string, entry: OutputEntry, area: 'projects' | 'montages' = 'projects'): OutputFile {
    const report = entry.report;
    return {
      kind: entry.kind,
      fileName: entry.fileName,
      sizeBytes: entry.sizeBytes,
      modifiedAt: entry.modifiedAt,
      url: `/api/${area}/${slug}/files/${entry.kind}/${encodeURIComponent(entry.fileName)}`,
      report:
        report === null
          ? null
          : {
              width: report.settings.width,
              height: report.settings.height,
              durationSec: report.settings.durationInFrames / report.settings.fps,
              totalSec: report.timing.totalMs / 1000,
              verified: report.verification.ok,
              problems: report.verification.problems,
              cuts: report.cuts?.mode ?? null,
              warnings: report.warnings,
            },
      qc:
        entry.qc === null
          ? null
          : {
              status: entry.qc.status,
              headline: qcHeadline(entry.qc),
              createdAt: entry.qc.createdAt,
              // Die Messwerte bleiben im Bericht auf der Platte, die Oberfläche zeigt Befund und Begründung.
              checks: entry.qc.checks.map(({id, label, status, summary, findings}) => ({id, label, status, summary, findings})),
            },
    };
  }

  const qcResult = (qc: RunQcResult | null): RenderJobResult['qc'] => (qc === null ? null : {status: qc.report.status, headline: qcHeadline(qc.report)});

  /** Schickt eine gerenderte Datei. Herausgegeben wird nur, was die Liste der Ergebnisse nennt: Der Name aus der Adresse wird nie selbst zum Pfad. */
  async function sendOutput(response: Response, slug: string, kind: string, name: string): Promise<void> {
    const entry = (await listOutputs(root, slug)).find((candidate) => candidate.kind === kind && candidate.fileName === name);
    if (!entry) throw new HttpError(404, 'Diese Datei gibt es nicht.');
    await new Promise<void>((resolve, reject) => {
      response.sendFile(entry.fileName, {root: path.dirname(entry.file), dotfiles: 'deny', headers: {'Cache-Control': 'no-store'}}, (error) => {
        // Der Browser bricht Abschnitte beim Springen im Video regelmäßig ab. Das ist kein Fehler.
        if (error && !response.headersSent) reject(error);
        else resolve();
      });
    });
  }

  async function bundleOf(slug: string): Promise<ProjectBundle> {
    const studio = await config();
    const project = await loadProject(root, slug);
    const working = await workingInfo(studio, slug);
    const transcript = await loadTranscript(root, slug);
    const edit = await loadEdit(root, slug);
    const design = await loadDesign(root);
    const plan = await loadCutPlan(root, slug);
    const missing = await findMissingAssets(assetsDir, resolveDesign(design, edit.designOverrides), edit.logo.enabled);
    return {
      project,
      working,
      videoUrl: media.workingVideoUrl(slug),
      transcript,
      corrections: await loadCorrections(root, slug),
      edit,
      design,
      cutPlan:
        plan === null
          ? null
          : {
              plan,
              summary: summarizeCutPlan(plan, sourceFrameCount(working, FPS), FPS),
              outdated: transcript === null || isOutdated(plan, transcript),
            },
      outputs: (await listOutputs(root, slug)).map((entry) => toOutputFile(slug, entry)),
      missingAssets: missing.map((asset) => `${asset.kind}: ${path.basename(asset.file)}`),
    };
  }

  const changed = async (slug: string, warnings: string[] = []): Promise<BundleResponse> => ({bundle: await bundleOf(slug), warnings});

  async function summaryOf(slug: string): Promise<ProjectSummary> {
    const project = await loadProject(root, slug);
    const plan = await loadCutPlan(root, slug).catch(() => null);
    return {
      id: project.id,
      name: project.name,
      createdAt: project.createdAt,
      durationSec: project.workingInfo?.video?.durationSec ?? project.workingInfo?.durationSec ?? null,
      sourceFileName: project.source.fileName,
      transcribed: await exists(projectPaths(root, slug).transcriptJson),
      cutPlan:
        plan === null
          ? null
          : {
              approved: plan.approval.status === 'freigegeben',
              open: plan.proposals.filter((proposal) => proposal.decision === 'vorgeschlagen').length,
              total: plan.proposals.length,
            },
      exports: (await listOutputs(root, slug)).filter((entry) => entry.kind === 'final').length,
    };
  }

  /** Ändern lässt sich nur ein Plan, der zum aktuellen Transkript gehört. Die Meldungen nennen den Weg in der Oberfläche. */
  async function requireChangeablePlan(slug: string): Promise<void> {
    const transcript = await loadTranscript(root, slug);
    if (transcript === null) {
      throw new HttpError(409, 'Das Video ist noch nicht transkribiert. Erst danach gibt es einen Schnittplan.');
    }
    const plan = await loadCutPlan(root, slug);
    if (plan === null) {
      throw new HttpError(409, 'Für dieses Video gibt es noch keinen Schnittplan. Bitte zuerst Schnittvorschläge berechnen.');
    }
    if (isOutdated(plan, transcript)) {
      throw new HttpError(
        409,
        'Der Schnittplan gehört zu einem älteren Stand des Transkripts und lässt sich nicht mehr ändern. Bitte die Schnittvorschläge neu berechnen.',
      );
    }
  }

  /** Sagt vor dem Start eines Exports, warum er scheitern würde. Die eigentliche Entscheidung trifft weiterhin resolveCuts beim Rendern. */
  async function requireRenderable(slug: string, cuts: CutMode): Promise<void> {
    if (cuts === 'ohne') return;
    const plan = await loadCutPlan(root, slug);
    if (plan === null) {
      if (cuts === 'vorschau') {
        throw new HttpError(409, 'Für die Schnittvorschau gibt es noch keinen Schnittplan. Bitte zuerst Schnittvorschläge berechnen.');
      }
      return;
    }
    const open = plan.proposals.filter((proposal) => proposal.decision === 'vorgeschlagen').length;
    const marked = plan.proposals.filter((proposal) => proposal.decision === 'entfernt').length;
    if (open + marked === 0) return;
    const transcript = await loadTranscript(root, slug);
    if (transcript === null || isOutdated(plan, transcript)) {
      throw new HttpError(
        409,
        'Der Schnittplan gehört zu einem älteren Stand des Transkripts. Bitte die Schnittvorschläge neu berechnen oder ohne Schnitte rendern.',
      );
    }
    if (cuts === 'freigegeben' && plan.approval.status !== 'freigegeben') {
      throw new HttpError(
        409,
        `Der Schnittplan ist nicht freigegeben (${open} offen, ${marked} zum Entfernen vorgemerkt). Ohne Freigabe wird nichts Geschnittenes exportiert. ` +
          'Bitte den Plan im Bereich Schnitt freigeben oder ohne Schnitte exportieren.',
      );
    }
  }

  const startJob = (response: Response, spec: JobSpec, work: JobWork) => {
    response.status(202).json({job: jobs.start(spec, work)});
  };

  const proposeSummary = (result: ProposeResult) => ({
    proposals: result.plan.proposals.length,
    open: result.summary.open,
    claude: result.analysis === null ? null : {ok: result.analysis.ok, message: result.analysis.ok ? null : result.analysis.message},
    /** Gehörte der bisherige Plan zu einem älteren Transkript, liegt er jetzt hier. Seine Entscheidungen gelten nicht weiter. */
    archivedTo: result.archivedTo,
  });

  async function listLogos(): Promise<string[]> {
    const names = await fs.readdir(path.join(assetsDir, 'logos')).catch(() => [] as string[]);
    return names.filter((name) => LOGO_EXTENSIONS.includes(path.extname(name).toLowerCase())).sort((a, b) => a.localeCompare(b, 'de'));
  }

  // ---- Status, Gestaltung, Dateien für die Komposition ----

  let claudeCheck: Promise<boolean> | null = null;

  app.get('/api/status', async (_request, response) => {
    const studio = await config();
    claudeCheck ??= services.claudeAvailable(studio.cutting.claude.command).catch(() => false);
    const status: StudioStatus = {name: 'VideoStudio', root, format: {...OUTPUT_FORMAT}, claudeAvailable: await claudeCheck};
    response.json(status);
  });

  app.get('/api/design', async (_request, response) => {
    response.json(await loadDesign(root));
  });

  app.put('/api/design', async (request, response) => {
    const design = designSchema.parse(request.body);
    const archivedTo = await saveDesign(root, design);
    response.json({design: await loadDesign(root), archivedTo});
  });

  app.get('/api/assets', async (_request, response) => {
    const design = await loadDesign(root);
    const assets: AssetList = {
      logos: await listLogos(),
      fonts: [...new Set([...design.fonts.map((font) => font.family), ...SYSTEM_FONTS])],
    };
    response.json(assets);
  });

  app.post('/api/assets/logos', async (request, response) => {
    try {
      const fileName = safeFileName(request.query.name, LOGO_EXTENSIONS);
      if (Number(request.headers['content-length'] ?? 0) > MAX_LOGO_BYTES) throw new HttpError(413, tooLargeMessage(MAX_LOGO_BYTES));
      const saved = await receiveUpload(request, path.join(assetsDir, 'logos'), fileName, {maxBytes: MAX_LOGO_BYTES});
      response.json({file: saved.fileName, logos: await listLogos()});
    } catch (error) {
      request.resume();
      throw error;
    }
  });

  // Die Komposition lädt Schriften und Logos über staticFile() von /fonts und /logos, wie beim Export aus assets/.
  app.use('/fonts', express.static(path.join(assetsDir, 'fonts'), {index: false, fallthrough: false}));
  app.use(
    '/logos',
    express.static(path.join(assetsDir, 'logos'), {
      index: false,
      fallthrough: false,
      // Ein SVG kann Skripte enthalten. Direkt aufgerufen soll es im Browser nichts ausführen dürfen.
      setHeaders: (response) => response.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox"),
    }),
  );

  // ---- Video aufnehmen ----

  app.get('/api/inputs', async (_request, response) => {
    const names = await fs.readdir(inputDir).catch(() => [] as string[]);
    const files: InputFile[] = [];
    for (const fileName of names) {
      if (!VIDEO_EXTENSIONS.includes(path.extname(fileName).toLowerCase()) || fileName.includes('.partial.')) continue;
      const file = path.join(inputDir, fileName);
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile()) files.push({fileName, path: file, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString()});
    }
    response.json(files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)));
  });

  app.post('/api/uploads', async (request, response) => {
    try {
      const fileName = safeFileName(request.query.name, VIDEO_EXTENSIONS);
      response.json(await receiveUpload(request, inputDir, fileName));
    } catch (error) {
      request.resume();
      throw error;
    }
  });

  app.post('/api/projects/import', async (request, response) => {
    const body = importBody.parse(request.body);
    const sourcePath = path.resolve(body.sourcePath);
    const stat = await fs.stat(sourcePath).catch(() => null);
    if (!stat || !stat.isFile()) throw new HttpError(400, `Die Datei wurde nicht gefunden: ${sourcePath}`);
    if (!VIDEO_EXTENSIONS.includes(path.extname(sourcePath).toLowerCase())) {
      throw new HttpError(400, `Das ist keine Videodatei. Erlaubt sind: ${VIDEO_EXTENSIONS.join(', ')}`);
    }
    startJob(response, {kind: 'import', project: null, label: `Video importieren: ${path.basename(sourcePath)}`}, async (report) => {
      const project = await services.importVideo(root, await config(), {
        sourcePath,
        name: body.name === '' ? undefined : body.name,
        onProgress: (stage, percent) => report.progress(IMPORT_STAGES[stage], percent),
      });
      report.project(project.id);
      return {project: project.id};
    });
  });

  // ---- Projekte ----

  app.get('/api/projects', async (_request, response) => {
    const projects = await listProjects(root);
    response.json(await Promise.all(projects.map((project) => summaryOf(project.id))));
  });

  app.get('/api/projects/:slug', async (request, response) => {
    response.json(await bundleOf(await existingSlug(request)));
  });

  app.put('/api/projects/:slug/edit', async (request, response) => {
    const slug = await existingSlug(request);
    const edit = editSchema.parse(request.body);
    // Abweichungen von der Gestaltung müssen zusammen mit der Vorgabe eine gültige Gestaltung ergeben.
    await asUserError(400, (async () => resolveDesign(await loadDesign(root), edit.designOverrides))());
    await saveEdit(root, slug, edit);
    response.json(await changed(slug));
  });

  // ---- Transkript ----

  app.post('/api/projects/:slug/transcribe', async (request, response) => {
    const slug = await existingSlug(request);
    const project = await loadProject(root, slug);
    startJob(response, {kind: 'transkription', project: slug, label: `Transkribieren: ${project.name}`}, async (report) => {
      report.progress(TRANSCRIBE_STAGE, 0);
      const transcript = await services.transcribeProject(root, await config(), slug, {
        pythonDir,
        onProgress: (percent) => report.progress(TRANSCRIBE_STAGE, percent),
      });
      return {words: transcript.words.length, sentences: transcript.sentences.length, language: transcript.language};
    });
  });

  const sentenceId = (request: Request): number => {
    const id = Number(single(request.params.id));
    if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Ungültige Satznummer.');
    return id;
  };

  app.put('/api/projects/:slug/transcript/sentences/:id', async (request, response) => {
    const slug = await existingSlug(request);
    const {text} = sentenceBody.parse(request.body);
    await asUserError(400, saveSentenceCorrection(root, slug, sentenceId(request), text));
    response.json(await changed(slug));
  });

  app.delete('/api/projects/:slug/transcript/sentences/:id', async (request, response) => {
    const slug = await existingSlug(request);
    await asUserError(400, saveSentenceCorrection(root, slug, sentenceId(request), null));
    response.json(await changed(slug));
  });

  // ---- Analyse und Schnittplan ----

  app.post('/api/projects/:slug/analyze', async (request, response) => {
    const slug = await existingSlug(request);
    const body = analyzeBody.parse(request.body ?? {});
    const project = await loadProject(root, slug);
    startJob(response, {kind: 'analyse', project: slug, label: `Analysieren: ${project.name}`}, async (report) => {
      const studio = await config();
      if (body.retranscribe || (await loadTranscript(root, slug)) === null) {
        report.progress(TRANSCRIBE_STAGE, 0);
        await services.transcribeProject(root, studio, slug, {pythonDir, onProgress: (percent) => report.progress(TRANSCRIBE_STAGE, percent)});
      }
      report.progress(body.claude ? 'Schnitte vorschlagen und Claude fragen' : 'Schnitte vorschlagen', null);
      const result = await services.proposeCuts(root, studio, slug, {
        analyze: body.claude ? services.claudeInvoker(studio.cutting.claude) : undefined,
      });
      return proposeSummary(result);
    });
  });

  app.post('/api/projects/:slug/cuts/propose', async (request, response) => {
    const slug = await existingSlug(request);
    const body = proposeBody.parse(request.body ?? {});
    if ((await loadTranscript(root, slug)) === null) {
      throw new HttpError(409, 'Das Video ist noch nicht transkribiert. Schnittvorschläge brauchen das Transkript.');
    }
    const project = await loadProject(root, slug);
    startJob(response, {kind: 'schnittvorschlag', project: slug, label: `Schnitte vorschlagen: ${project.name}`}, async (report) => {
      const studio = await config();
      report.progress(body.claude ? 'Schnitte vorschlagen und Claude fragen' : 'Schnitte vorschlagen', null);
      const result = await services.proposeCuts(root, studio, slug, {
        analyze: body.claude ? services.claudeInvoker(studio.cutting.claude) : undefined,
      });
      return proposeSummary(result);
    });
  });

  app.post('/api/projects/:slug/cuts/decide', async (request, response) => {
    const slug = await existingSlug(request);
    const body = decideBody.parse(request.body);
    await requireChangeablePlan(slug);
    await asUserError(409, decideCuts(root, await config(), slug, body.ids, body.decision));
    response.json(await changed(slug));
  });

  app.post('/api/projects/:slug/cuts/approve', async (request, response) => {
    const slug = await existingSlug(request);
    await requireChangeablePlan(slug);
    await asUserError(409, approveCutPlan(root, await config(), slug));
    response.json(await changed(slug));
  });

  app.post('/api/projects/:slug/cuts', async (request, response) => {
    const slug = await existingSlug(request);
    const body = manualCutBody.parse(request.body);
    await requireChangeablePlan(slug);
    const result = await asUserError(409, addManualCut(root, await config(), slug, body));
    response.json({...(await changed(slug, result.warnings)), id: result.id});
  });

  app.put('/api/projects/:slug/cuts/:id', async (request, response) => {
    const slug = await existingSlug(request);
    const body = rangeBody.parse(request.body);
    await requireChangeablePlan(slug);
    const result = await asUserError(409, setCutRange(root, await config(), slug, single(request.params.id), body));
    response.json(await changed(slug, result.warnings));
  });

  // ---- Export ----

  app.post('/api/projects/:slug/render', async (request, response) => {
    const slug = await existingSlug(request);
    const body = renderBody.parse(request.body);
    const draft = body.quality === 'entwurf';
    if (body.cuts === 'vorschau' && !draft) {
      throw new HttpError(400, 'Die Schnittvorschau gibt es nur als Entwurf. Das fertige Video entsteht erst nach der Freigabe.');
    }
    await requireRenderable(slug, body.cuts);
    const project = await loadProject(root, slug);
    const what = body.cuts === 'vorschau' ? 'Schnittvorschau rendern' : draft ? 'Entwurf rendern' : 'Video exportieren';
    startJob(response, {kind: 'export', project: slug, label: `${what}: ${project.name}`}, async (report) => {
      const result = await services.renderProject(root, await config(), slug, {
        draft,
        cuts: body.cuts,
        pythonDir,
        onProgress: (stage, percent) => report.progress(RENDER_STAGES[stage], percent),
      });
      return {
        fileName: path.basename(result.output),
        verified: result.report.verification.ok,
        problems: result.report.verification.problems,
        warnings: result.report.warnings,
        qc: qcResult(result.qc),
        qcError: result.qcError,
      } satisfies RenderJobResult;
    });
  });

  // Prüft ein vorhandenes fertiges Video (erneut). Geschrieben wird nur der Prüfbericht in analysis/.
  app.post('/api/projects/:slug/qc', async (request, response) => {
    const slug = await existingSlug(request);
    const {fileName} = qcBody.parse(request.body);
    // Geprüft wird nur, was die Liste der Ergebnisse nennt. Der Name aus der Anfrage wird nie selbst zum Pfad.
    const entry = (await listOutputs(root, slug)).find((candidate) => candidate.kind === 'final' && candidate.fileName === fileName);
    const version = entry ? Number(/-v(\d+)\.mp4$/.exec(entry.fileName)?.[1]) : NaN;
    if (!entry || !Number.isInteger(version)) throw new HttpError(404, 'Dieses fertige Video gibt es nicht.');
    startJob(response, {kind: 'pruefung', project: slug, label: `Video prüfen: ${entry.fileName}`}, async (report) => {
      const result = await services.runQc(root, await config(), slug, {
        exportVersion: version,
        pythonDir,
        onProgress: (percent) => report.progress(QC_STAGE, percent),
      });
      return {fileName: entry.fileName, problems: [], warnings: [], qc: qcResult(result), qcError: null} satisfies RenderJobResult;
    });
  });

  app.get('/api/projects/:slug/files/:kind/:name', async (request, response) => {
    const slug = await existingSlug(request);
    await sendOutput(response, slug, single(request.params.kind), single(request.params.name));
  });

  app.post('/api/projects/:slug/open-folder', async (request, response) => {
    const slug = await existingSlug(request);
    const {target} = openFolderBody.parse(request.body);
    const paths = projectPaths(root, slug);
    const dir = target === 'output' ? paths.outputDir : target === 'entwuerfe' ? paths.rendersDir : paths.dir;
    await fs.mkdir(dir, {recursive: true});
    await services.openFolder(dir);
    response.json({opened: dir});
  });

  // ---- Montagen ----

  registerMontageRoutes(app, {
    root,
    pythonDir,
    assetsDir,
    media,
    services,
    config,
    asUserError,
    startJob,
    toOutputFile,
    qcResult,
    sendOutput,
    renderStages: RENDER_STAGES,
    qcStage: QC_STAGE,
  });

  // ---- Bibliothek der Erklärfilme ----

  registerLibraryRoutes(app, {root, codeRoot, services, config, asUserError, startJob});
  registerBrandRoutes(app, {root, codeRoot, services, config, asUserError, startJob, jobs});

  // ---- Aufträge ----

  app.get('/api/jobs', (_request, response) => {
    response.json({current: jobs.current(), recent: jobs.list()});
  });

  app.get('/api/jobs/:id', (request, response) => {
    const job = jobs.get(single(request.params.id));
    if (job === null) throw new HttpError(404, 'Diesen Auftrag gibt es nicht (mehr).');
    response.json({job});
  });

  app.post('/api/jobs/:id/cancel', (request, response) => {
    const id = single(request.params.id);
    if (!jobs.cancel(id)) throw new HttpError(409, 'Dieser Auftrag lässt sich nicht (mehr) abbrechen.');
    response.json({job: jobs.get(id)});
  });

  app.use('/api', () => {
    throw new HttpError(404, 'Diese Adresse kennt das Studio nicht.');
  });

  if (options.ui) app.use(options.ui);

  // ---- Fehler ----

  const onError: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    const send = (status: number, message: string) => response.status(status).json({error: message});
    if (error instanceof HttpError) return void send(error.status, error.message);
    if (error instanceof ZodError) return void send(400, `Die Angaben sind ungültig:\n${formatIssues(error)}`);
    if (error instanceof JobBusyError) return void send(409, error.message);
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith('Projekt nicht gefunden')) return void send(404, message);
    const status = (error as {status?: unknown}).status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      // Von Express selbst: unlesbares JSON, zu große Anfrage, fehlende Datei.
      return void send(status, status === 404 ? 'Nicht gefunden.' : status === 413 ? 'Die Anfrage ist zu groß.' : 'Die Anfrage ist nicht lesbar.');
    }
    console.error(`Fehler im Studio-Server: ${error instanceof Error ? (error.stack ?? error.message) : message}`);
    send(500, message);
  };
  app.use(onError);

  return app;
}
