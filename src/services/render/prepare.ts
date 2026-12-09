import fs from 'node:fs/promises';
import path from 'node:path';
import {bundle} from '@remotion/bundler';
import type {StudioConfig} from '../../shared/config';
import {isOutdated, resolveCuts, type CutMode, type CutPlan, type ResolvedCuts} from '../../shared/cutplan';
import {resolveDesign} from '../../shared/design';
import {OUTPUT_FORMAT} from '../../shared/format';
import type {MediaInfo} from '../../shared/media';
import {buildRenderProps, type RenderPropsResult, type TalkingHeadProps} from '../../shared/renderProps';
import type {Timeline} from '../../shared/timeline';
import type {Transcript} from '../../shared/transcript';
import {loadCutPlan} from '../cutting/cutPlan';
import {findMissingAssets, loadDesign} from '../design';
import {probeFile} from '../ffmpeg/probe';
import {startMediaServer, type MediaServer} from '../media/server';
import {projectPaths, type ProjectPaths} from '../paths';
import {loadEdit} from '../projects/edit';
import {loadProject} from '../projects/store';
import {loadTranscript} from '../projects/transcript';

/** Ordner mit dem Programmcode. Er kann ein anderer sein als der Datenordner (VIDEOSTUDIO_ROOT). */
export const CODE_ROOT = path.resolve(__dirname, '..', '..', '..');
/** Einstieg für Remotion: registriert die Kompositionen. */
export const ENTRY_POINT = path.join(CODE_ROOT, 'src', 'index.ts');

export interface PrepareOptions {
  /** Welche Schnitte gelten: nur freigegebene (Standard), die gekennzeichnete Schnittvorschau oder keine. */
  cuts?: CutMode;
  /**
   * Für Exporte: Ein Schnittplan, der nicht freigegeben ist oder zu einem älteren Transkript gehört, bricht den Lauf ab.
   * Ohne diese Angabe (Vorschau, Standbild) wird dann das ungeschnittene Video gezeigt und darauf hingewiesen.
   */
  strict?: boolean;
}

export interface PreparedRender {
  slug: string;
  paths: ProjectPaths;
  /** Fertig aufgelöste Angaben für die Komposition. */
  props: TalkingHeadProps;
  warnings: string[];
  /** Die Schnitte, die dieser Lauf anwendet. */
  cuts: ResolvedCuts;
  /** Wann der angewendete Schnittplan freigegeben wurde. null ohne Schnitte und in der Schnittvorschau. */
  approvedAt: string | null;
  /** Welche Abschnitte der Arbeitskopie stehen bleiben und wo sie im fertigen Video liegen. */
  timeline: Timeline;
  /** Wörter und Sätze mit den Zeiten des fertigen Videos. null ohne Transkript. */
  transcript: RenderPropsResult['transcript'];
  /** Frisch ausgelesene Angaben zur Arbeitskopie. */
  working: MediaInfo;
  /** Liefert der Komposition das Video. Muss nach dem Rendern geschlossen werden. */
  server: MediaServer;
}

/**
 * Entscheidet, welche Schnitte der Lauf anwendet. Geschnitten wird nur nach Freigabe oder in der ausdrücklich
 * verlangten Schnittvorschau, und nur mit einem Plan, der zum aktuellen Transkript gehört.
 */
function cutsFor(slug: string, plan: CutPlan | null, transcript: Transcript | null, options: PrepareOptions): ResolvedCuts {
  const mode = options.cuts ?? 'freigegeben';
  const strict = options.strict ?? false;
  if (plan === null || mode === 'ohne' || (transcript !== null && !isOutdated(plan, transcript))) {
    return resolveCuts(plan, mode, {strict});
  }
  // Ein veralteter Plan, der ohnehin nichts schneiden wollte, zählt wie kein Plan.
  if (plan.proposals.every((proposal) => proposal.decision === 'behalten')) {
    return resolveCuts(null, mode, {strict});
  }
  const state = `Der Schnittplan von "${slug}" gehört zu einem älteren Transkript. Seine Zeiten und Satznummern passen nicht mehr sicher.`;
  if (strict || mode === 'vorschau') {
    throw new Error([state, `- Schnittplan neu anlegen: studio cut propose ${slug}`, '- Ohne Schnitte rendern: --uncut'].join('\n'));
  }
  return {mode: 'ohne', cuts: [], review: false, notice: `${state} Gezeigt wird das ungeschnittene Video.`};
}

/**
 * Sammelt alles, was Export, Standbild und Vorschau brauchen: Arbeitskopie, Transkript, Gestaltung, Projektentscheidungen
 * und die Schnitte, die gelten. Prüft vorab, ob alle genannten Dateien da sind, damit ein langer Lauf nicht erst am Ende scheitert.
 * Gelesen wird nur, geschrieben höchstens die Vorgabe für eine noch fehlende edit.json.
 */
export async function prepareRender(root: string, config: StudioConfig, slug: string, options: PrepareOptions = {}): Promise<PreparedRender> {
  await loadProject(root, slug);
  const paths = projectPaths(root, slug);

  try {
    await fs.access(paths.workingVideo);
  } catch {
    throw new Error(`Die Arbeitskopie von "${slug}" fehlt: ${paths.workingVideo}\nBitte das Video neu importieren.`);
  }
  const {info: working} = await probeFile(paths.workingVideo, config.tools.ffprobe);
  const transcript = await loadTranscript(root, slug);
  const design = await loadDesign(root);
  const edit = await loadEdit(root, slug);
  const plan = options.cuts === 'ohne' ? null : await loadCutPlan(root, slug);
  const cuts = cutsFor(slug, plan, transcript, options);

  const missing = await findMissingAssets(path.join(root, 'assets'), resolveDesign(design, edit.designOverrides), edit.logo.enabled);
  if (missing.length > 0) {
    throw new Error(`Für das Rendern fehlen Dateien:\n${missing.map((asset) => `- ${asset.kind}: ${asset.file}`).join('\n')}`);
  }

  const server = await startMediaServer(root);
  try {
    const {props, warnings, timeline, transcript: spoken} = buildRenderProps({
      working,
      transcript,
      design,
      edit,
      videoSrc: server.workingVideoUrl(slug),
      fps: OUTPUT_FORMAT.fps,
      cuts,
    });
    if (cuts.notice !== null) warnings.push(cuts.notice);
    if (working.video && Math.abs(working.video.nominalFps - OUTPUT_FORMAT.fps) > 0.001) {
      warnings.push(
        `Die Arbeitskopie hat ${working.video.nominalFps} Bilder pro Sekunde, gerendert wird mit ${OUTPUT_FORMAT.fps}. Bewegungen können ruckeln.`,
      );
    }
    const approvedAt = cuts.mode === 'freigegeben' ? (plan?.approval.approvedAt ?? null) : null;
    return {slug, paths, props, warnings, cuts, approvedAt, timeline, transcript: spoken, working, server};
  } catch (error) {
    await server.close();
    throw error;
  }
}

/**
 * Die Einstellungen für den Browser, der die Bilder rendert. Jeder Aufruf von Remotion, der einen Browser startet,
 * bekommt dieselben, damit Kontrollbild und Export gleich entstehen.
 */
export function browserOptions(config: StudioConfig): {gl: StudioConfig['export']['gl']} {
  return {gl: config.export.gl};
}

/** Bündelt die Komposition für den Renderer. Schriften und Logos kommen aus assets/ des Datenordners. */
export function bundleComposition(root: string, outDir: string): Promise<string> {
  return bundle({entryPoint: ENTRY_POINT, publicDir: path.join(root, 'assets'), outDir});
}
