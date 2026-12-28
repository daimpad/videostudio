import fs from 'node:fs/promises';
import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import type {ScenePlayResult} from '../../shared/libraryEdit';
import {isInside} from '../paths';
import {CANCELLED} from '../exec';
import {prepareExplainerScene} from '../render/renderExplainer';
import {readFilmLines} from './film';
import {libraryFilmDir} from './paths';
import {runTool, type ToolCall} from './python';

/**
 * Eine Szene bewegt und mit Ton ansehen, ohne den Film zu rendern: Das Werkzeug zeichnet alle Bilder dieser Szene in den
 * Arbeitsordner des Films, FFmpeg mischt Stimme und Klänge, abgespielt wird im Browser mit der Komposition des Films. Die
 * gezeichnete Szene liegt danach auch für „Film rendern“ bereit.
 */

export interface ScenePlayRequest {
  root: string;
  config: StudioConfig;
  /** Ordner der Erklärfilme. */
  folder: string;
  /** Ordner der Folge darin, mit Schrägstrichen. */
  episode: string;
  scene: string;
  signal?: AbortSignal;
  onProgress?: (stage: string) => void;
}

export interface PlaySteps {
  tool: (call: ToolCall) => Promise<string[]>;
  prepare: typeof prepareExplainerScene;
}
const STEPS: PlaySteps = {tool: runTool, prepare: prepareExplainerScene};

/** Was der Browser aus dem Arbeitsordner einer Folge lesen darf: Szenendateien und den Ton zum Abspielen. */
const PLAY_FILE = /^(?:szenen\/[\w-]+\.szene\.json|abspielen\/[\w-]+\.wav)$/;

/** Datei zum Abspielen im Arbeitsordner der Folge, oder null, wenn sie nicht dazugehört. */
export function playFile(root: string, episode: string, name: string): string | null {
  if (!PLAY_FILE.test(name)) return null;
  try {
    return path.join(libraryFilmDir(root, episode), ...name.split('/'));
  } catch {
    return null;
  }
}

export async function prepareScenePlay({root, config, folder, episode, scene, signal, onProgress}: ScenePlayRequest, steps: PlaySteps = STEPS): Promise<ScenePlayResult> {
  if (!/^[\w-]+$/.test(scene)) throw new Error(`Ungültige Szene: "${scene}"`);
  const work = libraryFilmDir(root, episode);
  onProgress?.('Szene zeichnen');
  const drawn = readFilmLines(await steps.tool({folder, tool: 'filmbau.py', args: ['szenen', episode, work, '--nur', scene], signal}));
  const sceneList = drawn.find(({liste}) => typeof liste === 'string')?.liste;
  if (typeof sceneList !== 'string') throw new Error('Das Werkzeug zum Zeichnen hat keine Szenenliste geliefert. Bitte den Ordner der Erklärfilme auf den neuesten Stand bringen.');
  if (signal?.aborted) throw new Error(CANCELLED);

  onProgress?.('Ton mischen');
  // Die Komposition merkt sich eine Szenendatei unter ihrer Adresse. Mit dem Lauf darin lädt sie nach jeder Änderung neu.
  const run = Date.now().toString(36);
  const urlOf = (file: string) => {
    const name = path.relative(work, file).replaceAll('\\', '/');
    if (playFile(root, episode, name) !== null) return `/api/library/play-file?${new URLSearchParams({episode, name, lauf: run}).toString()}`;
    if (!isInside(folder, file)) throw new Error(`Das Bild ${path.basename(file)} liegt außerhalb des Ordners der Erklärfilme.`);
    return `/api/library/card-image?${new URLSearchParams({episode, name: path.relative(path.join(folder, ...episode.split('/')), file).replaceAll('\\', '/')}).toString()}`;
  };
  const sound = path.join(work, 'abspielen', `${scene}.wav`);
  const {props, hasSound, hasVoice} = await steps.prepare({config, sceneList, scene, sound, fileUrl: urlOf});
  if (signal?.aborted) {
    await fs.rm(sound, {force: true});
    throw new Error(CANCELLED);
  }
  return {episode, scene, props, sound: hasSound ? urlOf(sound) : null, voice: hasVoice};
}
