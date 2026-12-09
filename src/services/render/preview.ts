import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import type {CutMode} from '../../shared/cutplan';
import {run} from '../exec';
import {writeJsonAtomic} from '../files';
import {CODE_ROOT, ENTRY_POINT, prepareRender} from './prepare';

const REMOTION_CLI = path.join(CODE_ROOT, 'node_modules', '@remotion', 'cli', 'remotion-cli.js');

export interface PreviewOptions {
  /** Ob sich der Browser von selbst öffnet. Standard: ja. */
  open?: boolean;
  port?: number;
  /**
   * Welche Schnitte gelten. Standard: die freigegebenen. Ist der Schnittplan nicht freigegeben, läuft das
   * ungeschnittene Video. "vorschau" zeigt die geplanten Schnitte, im Bild gekennzeichnet.
   */
  cuts?: CutMode;
  /** Bekommt jede Ausgabezeile des Remotion Studios, darunter die Adresse der Vorschau. */
  onLine?: (line: string) => void;
  /** Wird aufgerufen, sobald die Angaben stehen und das Studio startet. */
  onReady?: (info: {propsFile: string; warnings: string[]}) => void;
}

/**
 * Startet das Remotion Studio mit fertigen Angaben und läuft, bis es beendet wird.
 * Die Angaben liegen als Arbeitsdatei im Ordner der Entwürfe und werden bei jedem Start neu geschrieben.
 * An ihnen erkennt die Kompositionsliste (Root.tsx), ob ein einzelnes Video oder eine Montage gezeigt wird.
 */
export async function openInStudio(
  root: string,
  rendersDir: string,
  preview: {props: unknown; warnings: string[]},
  options: Pick<PreviewOptions, 'open' | 'port' | 'onLine' | 'onReady'>,
): Promise<void> {
  await fs.mkdir(rendersDir, {recursive: true});
  const propsFile = path.join(rendersDir, 'vorschau-props.json');
  await writeJsonAtomic(propsFile, preview.props);
  options.onReady?.({propsFile, warnings: preview.warnings});

  const args = [REMOTION_CLI, 'studio', ENTRY_POINT, `--props=${propsFile}`, `--public-dir=${path.join(root, 'assets')}`];
  if (options.open === false) args.push('--no-open');
  if (options.port !== undefined) args.push(`--port=${options.port}`);
  await run(process.execPath, args, {cwd: CODE_ROOT, onStdoutLine: options.onLine, onStderrLine: options.onLine});
}

/**
 * Öffnet ein Projekt im Remotion Studio: dasselbe Bild wie beim Export, mit Zeitleiste zum Durchsehen.
 * Läuft, bis das Studio beendet wird (Strg+C). Änderungen an edit.json, design.json oder am Schnittplan brauchen einen Neustart.
 * Diese Vorschau ist die Übergangslösung bis zur Weboberfläche.
 */
export async function runPreview(root: string, config: StudioConfig, slug: string, options: PreviewOptions = {}): Promise<void> {
  const prepared = await prepareRender(root, config, slug, {cuts: options.cuts});
  try {
    await openInStudio(root, prepared.paths.rendersDir, prepared, options);
  } finally {
    await prepared.server.close();
  }
}
