import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {renderMedia, selectComposition} from '@remotion/renderer';
import type {StudioConfig} from '../../shared/config';
import {baueErklaerfilm, fuehreZusammen, leseSprechertext, leseSzenenplan, type ErklaerfilmProps, type ErklaerfilmQuelle} from '../../shared/erklaerfilm';
import {ERKLAERFILM_COMPOSITION_ID} from '../../shared/format';
import {slugify} from '../../shared/slug';
import {baueUntertitel, toVtt} from '../../shared/vtt';
import {finalizeFile, writeJsonAtomic, writeTextAtomic} from '../files';
import {projectPaths} from '../paths';
import {nextVersionIn, versionedName} from '../render/outputNames';
import {browserOptions, bundleComposition} from '../render/prepare';
import {openInStudio} from '../render/preview';
import {assertStillTimes, renderStillFrames} from '../render/renderStills';
import {RENDER_RETRY, retryTransient} from '../render/retry';

/**
 * Erklärfilm aus einem Clip-Ordner außerhalb des Studios. Der Ordner enthält `04_storyboard/szenenplan.md` und
 * `03_skript/skript-aktuell.md` und wird nur gelesen. Das Studio schreibt Angaben, Untertitel und Kontrollbilder nach
 * `analysis/<name>/` und Entwürfe nach `output/<name>/`. Einen Projektordner unter `projects/` legt es nicht an.
 * Ton: Die Komposition spielt je Szene eine Tondatei, sobald es sie gibt (`baueErklaerfilm`, Option `ton`). Das Einlesen
 * von Tondateien gehört zur nächsten Stufe, bis dahin laufen die Szenen mit ihrer geplanten Dauer und ohne Ton.
 */

export const SZENENPLAN = path.join('04_storyboard', 'szenenplan.md');
export const SPRECHERTEXT = path.join('03_skript', 'skript-aktuell.md');

async function lies(datei: string): Promise<string> {
  try {
    return await fs.readFile(datei, 'utf8');
  } catch {
    throw new Error(`Die Datei fehlt oder ist nicht lesbar: ${datei}. Ein Clip-Ordner enthält ${SZENENPLAN} und ${SPRECHERTEXT}.`);
  }
}

export async function ladeErklaerfilmQuelle(clipOrdner: string): Promise<ErklaerfilmQuelle> {
  const plan = leseSzenenplan(await lies(path.join(clipOrdner, SZENENPLAN)));
  const texte = leseSprechertext(await lies(path.join(clipOrdner, SPRECHERTEXT)));
  return fuehreZusammen(plan, texte);
}

/** Kennung des Erklärfilms im Studio: Serie und Name des Clip-Ordners. */
export function erklaerfilmName(serie: string, clipOrdner: string): string {
  return slugify(`${serie} ${path.basename(path.resolve(clipOrdner))}`);
}

export interface ErklaerfilmVorbereitung {
  name: string;
  props: ErklaerfilmProps;
  analysisDir: string;
  outputDir: string;
  propsFile: string;
  vttFile: string;
}

export interface VorbereitungsOptionen {
  /** Eigener Name statt Serie und Ordnername. */
  name?: string;
  /** Logo unter assets/, zum Beispiel `logos/marke.svg`. */
  logo?: string | null;
}

/** Liest den Clip-Ordner, baut die Angaben und schreibt sie mit der Untertiteldatei nach analysis/<name>/. */
export async function bereiteErklaerfilmVor(root: string, clipOrdner: string, optionen: VorbereitungsOptionen): Promise<ErklaerfilmVorbereitung> {
  const quelle = await ladeErklaerfilmQuelle(clipOrdner);
  const name = optionen.name ? slugify(optionen.name) : erklaerfilmName(quelle.serie, clipOrdner);
  const paths = projectPaths(root, name);
  const props = baueErklaerfilm(quelle, {logo: optionen.logo ?? null});
  const propsFile = path.join(paths.analysisDir, 'erklaerfilm-props.json');
  const vttFile = path.join(paths.analysisDir, 'untertitel-entwurf.vtt');
  await writeJsonAtomic(propsFile, props);
  await writeTextAtomic(vttFile, toVtt(baueUntertitel(props)));
  return {name, props, analysisDir: paths.analysisDir, outputDir: paths.outputDir, propsFile, vttFile};
}

export async function zeigeErklaerfilm(
  root: string,
  vorbereitung: ErklaerfilmVorbereitung,
  optionen: {open?: boolean; port?: number; onLine?: (line: string) => void},
): Promise<void> {
  await openInStudio(root, vorbereitung.analysisDir, {props: vorbereitung.props, warnings: []}, optionen);
}

export async function erklaerfilmStandbilder(root: string, config: StudioConfig, vorbereitung: ErklaerfilmVorbereitung, zeitenSek: number[]): Promise<string[]> {
  assertStillTimes(zeitenSek);
  return renderStillFrames(
    {
      root,
      config,
      compositionId: ERKLAERFILM_COMPOSITION_ID,
      inputProps: vorbereitung.props as unknown as Record<string, unknown>,
      rendersDir: path.join(vorbereitung.analysisDir, 'bilder'),
      prefixFor: (zeitSek) => `${vorbereitung.name}-bild-${zeitSek.toFixed(2)}s`,
    },
    zeitenSek,
  );
}

/**
 * Rendert einen Entwurf in halber Größe nach output/<name>/ und legt die Untertitel mit derselben Nummer daneben.
 * Ein Entwurf bekommt weder Lautheit noch Qualitätsprüfung. Der fertige Export mit beidem folgt mit der Vertonung.
 */
export async function erklaerfilmEntwurf(
  root: string,
  config: StudioConfig,
  vorbereitung: ErklaerfilmVorbereitung,
  onProgress?: (prozent: number) => void,
): Promise<{video: string; untertitel: string}> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-erklaerfilm-'));
  try {
    const serveUrl = await bundleComposition(root, path.join(tempDir, 'bundle'));
    const inputProps = vorbereitung.props as unknown as Record<string, unknown>;
    const composition = await retryTransient(
      'Komposition laden',
      () => selectComposition({serveUrl, id: ERKLAERFILM_COMPOSITION_ID, inputProps, chromiumOptions: browserOptions(config), logLevel: 'error'}),
      RENDER_RETRY,
    );
    const zwischen = path.join(tempDir, 'entwurf.mp4');
    const mitTon = vorbereitung.props.szenen.some((szene) => szene.tonSrc !== null);
    await retryTransient('Rendern', () => renderMedia({
      composition,
      serveUrl,
      inputProps,
      codec: 'h264',
      muted: !mitTon,
      outputLocation: zwischen,
      scale: 0.5,
      pixelFormat: 'yuv420p',
      concurrency: config.export.concurrency,
      chromiumOptions: browserOptions(config),
      overwrite: true,
      logLevel: 'error',
      onProgress: ({progress}) => onProgress?.(Math.round(progress * 100)),
    }), RENDER_RETRY);
    const prefix = `${vorbereitung.name}-entwurf`;
    const version = await nextVersionIn([vorbereitung.outputDir], prefix);
    await fs.mkdir(vorbereitung.outputDir, {recursive: true});
    const video = path.join(vorbereitung.outputDir, versionedName(prefix, version, 'mp4'));
    await finalizeFile(zwischen, video);
    const untertitel = path.join(vorbereitung.outputDir, versionedName(prefix, version, 'vtt'));
    const vttTemp = path.join(tempDir, 'entwurf.vtt');
    await fs.copyFile(vorbereitung.vttFile, vttTemp);
    await finalizeFile(vttTemp, untertitel);
    return {video, untertitel};
  } finally {
    await fs.rm(tempDir, {recursive: true, force: true});
  }
}
