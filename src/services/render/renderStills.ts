import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {renderStill, selectComposition} from '@remotion/renderer';
import type {StudioConfig} from '../../shared/config';
import type {CutMode} from '../../shared/cutplan';
import {COMPOSITION_ID} from '../../shared/format';
import {finalizeFile} from '../files';
import {nextVersionIn, versionedName} from './outputNames';
import {browserOptions, bundleComposition, prepareRender} from './prepare';
import {RENDER_RETRY, retryTransient} from './retry';

export interface RenderStillsOptions {
  /**
   * Welche Schnitte gelten. Standard: die freigegebenen. Ist der Schnittplan nicht freigegeben, zeigt das Bild
   * das ungeschnittene Video. "vorschau" zeigt die geplanten Schnitte, im Bild gekennzeichnet.
   */
  cuts?: CutMode;
  /** Bekommt die Hinweise aus der Vorbereitung, zum Beispiel auf einen nicht freigegebenen Schnittplan. */
  onWarnings?: (warnings: string[]) => void;
}

export interface StillRequest {
  root: string;
  config: StudioConfig;
  /** Kennung der Komposition, aus der die Bilder stammen. */
  compositionId: string;
  /** Die fertig aufgelösten Angaben für die Komposition. */
  inputProps: Record<string, unknown>;
  /** Ordner für die Bilder. */
  rendersDir: string;
  /** Namensanfang eines Bildes zu einer Zeit, vor der laufenden Nummer. */
  prefixFor: (timeSec: number) => string;
}

/** Wirft bei einer Zeitangabe, zu der es kein Bild geben kann. */
export function assertStillTimes(timesSec: number[]): void {
  for (const timeSec of timesSec) {
    if (!Number.isFinite(timeSec) || timeSec < 0) {
      throw new Error(`Ungültige Zeitangabe für ein Standbild: ${timeSec}. Erwartet werden Sekunden ab 0.`);
    }
  }
}

/**
 * Rendert einzelne Bilder einer Komposition als PNG. Jedes Bild bekommt eine neue Nummer, vorhandene werden nie ersetzt.
 * Einzelnes Video und Montage benutzen denselben Weg.
 */
export async function renderStillFrames(request: StillRequest, timesSec: number[]): Promise<string[]> {
  const {root, config, inputProps, rendersDir} = request;
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio-bild-'));
  try {
    const serveUrl = await bundleComposition(root, path.join(tempDir, 'bundle'));
    const composition = await retryTransient(
      'Komposition laden',
      () => selectComposition({serveUrl, id: request.compositionId, inputProps, chromiumOptions: browserOptions(config), logLevel: 'error'}),
      RENDER_RETRY,
    );
    await fs.mkdir(rendersDir, {recursive: true});

    const outputs: string[] = [];
    for (const timeSec of timesSec) {
      const frame = Math.min(composition.durationInFrames - 1, Math.round(timeSec * composition.fps));
      const prefix = request.prefixFor(timeSec);
      const version = await nextVersionIn([rendersDir], prefix);
      const output = path.join(rendersDir, versionedName(prefix, version, 'png'));
      const temporary = path.join(tempDir, `bild-${outputs.length}.png`);
      await retryTransient('Standbild rendern', () => renderStill({
        composition,
        serveUrl,
        inputProps,
        output: temporary,
        frame,
        imageFormat: 'png',
        chromiumOptions: browserOptions(config),
        overwrite: true,
        logLevel: 'error',
      }), RENDER_RETRY);
      await finalizeFile(temporary, output);
      outputs.push(output);
    }
    return outputs;
  } finally {
    await fs.rm(tempDir, {recursive: true, force: true});
  }
}

/**
 * Rendert einzelne Bilder des fertigen Videos als PNG nach projects/<projekt>/renders.
 * Damit lassen sich Ausschnitt und Gestaltung in Sekunden prüfen, ohne das ganze Video zu rendern.
 * Die Zeiten beziehen sich auf das Video, wie es gezeigt wird: nach den Schnitten, die gelten.
 */
export async function renderProjectStills(
  root: string,
  config: StudioConfig,
  slug: string,
  timesSec: number[],
  options: RenderStillsOptions = {},
): Promise<string[]> {
  assertStillTimes(timesSec);
  const prepared = await prepareRender(root, config, slug, {cuts: options.cuts});
  options.onWarnings?.(prepared.warnings);
  try {
    return await renderStillFrames(
      {
        root,
        config,
        compositionId: COMPOSITION_ID,
        inputProps: prepared.props,
        rendersDir: prepared.paths.rendersDir,
        prefixFor: (timeSec) => `${slug}-${prepared.cuts.review ? 'schnittvorschau-' : ''}bild-${timeSec.toFixed(2)}s`,
      },
      timesSec,
    );
  } finally {
    await prepared.server.close();
  }
}
