import path from 'node:path';
import {run} from './exec';

/** Stand eines Repositorys, aus dem ein Film entstanden ist. */
export interface RepositoryState {
  /** Name des Ordners, nicht die Adresse. */
  name: string;
  commit: string;
  /** true: Versionierte Dateien waren geändert und nicht eingetragen. Der Commit beschreibt den Stand dann nicht ganz. */
  changed: boolean;
}

const GIT_TIMEOUT_MS = 20_000;

/** Stand des Repositorys, in dem der Ordner liegt, oder null ohne Git oder ohne Repository. Gelesen wird nur. */
async function repositoryState(folder: string): Promise<(RepositoryState & {top: string}) | null> {
  // Ohne diese Angabe schriebe `git status` nebenbei den Index neu.
  const git = async (...args: string[]) => (await run('git', ['--no-optional-locks', '-C', folder, ...args], {timeoutMs: GIT_TIMEOUT_MS})).stdout.trim();
  try {
    const top = await git('rev-parse', '--show-toplevel');
    const commit = await git('rev-parse', 'HEAD');
    const changed = (await git('status', '--porcelain', '--untracked-files=no')) !== '';
    return {top, name: path.basename(top), commit, changed};
  } catch {
    return null;
  }
}

/** Die Repositorys, aus denen die Dateien stammen, jedes einmal und nach Namen geordnet. */
export async function repositoryStates(files: readonly string[]): Promise<RepositoryState[]> {
  const found = new Map<string, RepositoryState>();
  for (const folder of new Set(files.map((file) => path.dirname(path.resolve(file))))) {
    const state = await repositoryState(folder);
    if (state) found.set(state.top, {name: state.name, commit: state.commit, changed: state.changed});
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Erste Angabe von `ffmpeg -version`, etwa „7.1.1“, oder null. */
export async function ffmpegVersion(ffmpeg: string): Promise<string | null> {
  try {
    return /^ffmpeg version (\S+)/.exec((await run(ffmpeg, ['-version'], {timeoutMs: GIT_TIMEOUT_MS})).stdout)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Stand der CI-Bibliothek, mit dem eine Szenendatei gezeichnet ist (Feld `library`). */
export interface LibraryState {
  commit: string;
  changed: boolean;
}

/** Hinweis, wenn die Szenen eines Films nicht alle aus demselben, eingetragenen Stand der Bibliothek stammen. */
export function libraryWarnings(scenes: readonly {file: string; library: LibraryState | null}[]): string[] {
  const known = scenes.filter((scene) => scene.library !== null);
  const commits = [...new Set(known.map((scene) => scene.library!.commit))];
  const warnings: string[] = [];
  if (commits.length > 1) {
    warnings.push(`Die Szenen sind mit ${commits.length} verschiedenen Ständen der Bibliothek gezeichnet (${commits.map((commit) => commit.slice(0, 7)).join(', ')}). Bitte alle Szenendateien mit demselben Stand neu schreiben.`);
  }
  const changed = known.filter((scene) => scene.library!.changed);
  if (changed.length > 0) {
    warnings.push(`${changed.length === 1 ? 'Eine Szene ist' : `${changed.length} Szenen sind`} mit nicht eingetragenen Änderungen an der Bibliothek gezeichnet und ${changed.length === 1 ? 'lässt' : 'lassen'} sich aus dem Commit allein nicht wiederherstellen.`);
  }
  return warnings;
}
