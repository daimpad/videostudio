import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {renderMedia, selectComposition} from '@remotion/renderer';
import type {StudioConfig} from '../../shared/config';
import {buildExplainerProps, EXPLAINER_COMPOSITION_ID, EXPLAINER_FORMAT, parseSceneList, type ExplainerProps} from '../../shared/explainer';
import {slugify} from '../../shared/slug';
import {finalizeFile, writeJsonAtomic} from '../files';
import {nextVersionIn, versionedName} from './outputNames';
import {browserOptions, bundleComposition} from './prepare';
import {RENDER_RETRY, retryTransient} from './retry';

export interface ExplainerRequest {
  root: string;
  config: StudioConfig;
  /** Szenenliste als TSV. Textdateien der Szenen werden relativ zu ihrem Ordner gelesen. */
  sceneList: string;
  /** Name des Films, Standard: Dateiname der Szenenliste ohne Endung. */
  name?: string;
  /** Halbe Auflösung, schneller. */
  draft?: boolean;
  onProgress?: (percent: number) => void;
}

export interface ExplainerResult {
  output: string;
  props: string;
  durationSec: number;
  scenes: number;
}

/**
 * Pfad einer Textdatei aus der Spalte datei_vertonung. Er muss im Ordner der Szenenliste bleiben,
 * damit eine Szenenliste keine Dateien von anderswo einliest.
 */
export function sceneTextPath(base: string, file: string): string {
  const resolved = path.resolve(base, file);
  const relative = path.relative(base, resolved);
  if (path.isAbsolute(file) || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Die Textdatei ${file} liegt außerhalb des Ordners der Szenenliste.`);
  }
  return resolved;
}

/** Liest Szenenliste und Sprechertexte. Die Dateien werden nur gelesen. */
export async function loadExplainerProps(sceneList: string, title: string): Promise<ExplainerProps> {
  const tsv = await fs.readFile(sceneList, 'utf8');
  const base = path.dirname(path.resolve(sceneList));
  const lines = tsv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const column = lines[0].split('\t').map((name) => name.trim()).indexOf('datei_vertonung');
  const texts = new Map<string, string | null>();
  if (column >= 0) {
    for (const line of lines.slice(1)) {
      const file = (line.split('\t')[column] ?? '').trim();
      if (!file || texts.has(file)) continue;
      texts.set(file, await fs.readFile(sceneTextPath(base, file), 'utf8').catch(() => null));
    }
  }
  return buildExplainerProps(title, parseSceneList(tsv, (file) => texts.get(file) ?? null));
}

/**
 * Rendert die Vorschau eines Erklärfilms ohne Ton nach output/<name>/<name>-vorschau-vNNN.mp4.
 * Die Angaben, aus denen sie entstand, liegen mit derselben Nummer unter analysis/<name>/.
 * Vorhandene Dateien werden nie ersetzt.
 */
export async function renderExplainer(request: ExplainerRequest): Promise<ExplainerResult> {
  const {root, config} = request;
  const title = request.name ?? path.basename(request.sceneList).replace(/\.[^.]+$/, '').replace(/_szenenliste$/, '');
  const slug = slugify(title);
  if (!slug) throw new Error('Aus dem Namen lässt sich keine Kennung bilden. Bitte mit --name einen Namen angeben.');
  const props = await loadExplainerProps(request.sceneList, title);
  const inputProps = props as unknown as Record<string, unknown>;

  const outputDir = path.join(root, 'output', slug);
  const analysisDir = path.join(root, 'analysis', slug);
  const prefix = `${slug}-vorschau`;
  const version = await nextVersionIn([outputDir, analysisDir], prefix);
  const output = path.join(outputDir, versionedName(prefix, version, 'mp4'));
  const propsFile = path.join(analysisDir, versionedName(prefix, version, 'props.json'));

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-erklaer-'));
  try {
    const serveUrl = await bundleComposition(root, path.join(tempDir, 'bundle'));
    const composition = await retryTransient(
      'Komposition laden',
      () => selectComposition({serveUrl, id: EXPLAINER_COMPOSITION_ID, inputProps, chromiumOptions: browserOptions(config), logLevel: 'error'}),
      RENDER_RETRY,
    );
    const temporary = path.join(tempDir, 'vorschau.mp4');
    await retryTransient('Rendern', () => renderMedia({
      composition,
      serveUrl,
      inputProps,
      codec: 'h264',
      muted: true,
      outputLocation: temporary,
      pixelFormat: 'yuv420p',
      colorSpace: 'bt709',
      imageFormat: 'jpeg',
      // Flächen mit harten Kanten und kräftigem Grün zeigen bei geringerer Qualität Farbsäume.
      jpegQuality: request.draft ? 80 : 95,
      crf: request.draft ? 28 : 18,
      scale: request.draft ? 0.5 : 1,
      concurrency: config.export.concurrency,
      chromiumOptions: browserOptions(config),
      overwrite: true,
      logLevel: 'error',
      onProgress: ({progress}) => request.onProgress?.(Math.round(progress * 100)),
    }), RENDER_RETRY);
    await fs.mkdir(outputDir, {recursive: true});
    await fs.mkdir(analysisDir, {recursive: true});
    await writeJsonAtomic(propsFile, props);
    await finalizeFile(temporary, output);
  } finally {
    await fs.rm(tempDir, {recursive: true, force: true});
  }
  return {output, props: propsFile, durationSec: props.durationInFrames / EXPLAINER_FORMAT.fps, scenes: props.scenes.length};
}
