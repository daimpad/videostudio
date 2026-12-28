import path from 'node:path';
import type {StudioConfig} from '../../shared/config';
import {filmCheckSchema, type EpisodeFilmResult, type FilmCheck} from '../../shared/library';
import {writeJsonAtomic} from '../files';
import {renderExplainer, writeExplainerTimeline} from '../render/renderExplainer';
import {brandFilmDir, libraryFilmDir} from './paths';
import {runTool, type ToolCall} from './python';

/**
 * Baut den Film einer Folge in einem Lauf: Szenen zeichnen, Zeitplan, Hintergrundmusik, Rendern, Prüfen. Gerechnet wird in einem
 * Arbeitsordner unter analysis/bibliothek/film/, an der Folge selbst ändert sich nichts. Szenen, an denen sich nichts geändert
 * hat, werden nicht noch einmal gezeichnet.
 */

/** Anteil der Schritte am ganzen Lauf. Das Bild braucht mit Abstand am längsten. */
const SHARE = {draw: [0, 20], music: [20, 25], render: [25, 90], check: [90, 100]} as const;

export interface EpisodeFilmRequest {
  root: string;
  config: StudioConfig;
  /** Ordner der Erklärfilme. */
  folder: string;
  /** Ordner der Folge darin, mit Schrägstrichen. */
  episode: string;
  /** Kennung eines Profils: Der Film erscheint im Erscheinungsbild einer anderen Organisation. Als Folge geht dann auch „probe“. */
  profile?: string;
  draft: boolean;
  signal?: AbortSignal;
  onProgress?: (stage: string, percent: number) => void;
}

/** Was der Lauf benutzt. Tests setzen hier Attrappen ein. */
export interface FilmSteps {
  tool: (call: ToolCall) => Promise<string[]>;
  timeline: typeof writeExplainerTimeline;
  render: typeof renderExplainer;
}
const STEPS: FilmSteps = {tool: runTool, timeline: writeExplainerTimeline, render: renderExplainer};

type ToolMessage = Partial<Record<'szene' | 'fehler' | 'fehlt' | 'ungueltig' | 'liste' | 'profil' | 'fertig' | 'von' | 'hinweise', unknown>>;

function messageOf(line: string): ToolMessage {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

/** Liest die Antwort von filmbau.py. Fehlende Programme und Gründe, warum es nicht geht, werden zum Fehler. */
export function readFilmLines(lines: readonly string[]): ToolMessage[] {
  const messages = lines.map(messageOf);
  const missing = messages.flatMap(({fehlt}) => (typeof fehlt === 'string' ? [fehlt] : []));
  if (missing.length > 0) throw new Error(`Für den Film fehlen noch Programme. Bitte einmal in der Eingabeaufforderung ausführen:\n${missing.join('\n')}`);
  const refused = messages.find(({ungueltig}) => typeof ungueltig === 'string');
  if (refused !== undefined) throw new Error(String(refused.ungueltig));
  const failed = messages.flatMap(({szene, fehler}) => (typeof szene === 'string' && typeof fehler === 'string' ? [`Szene ${szene}: ${fehler}`] : []));
  if (failed.length > 0) throw new Error(`${failed.length === 1 ? 'Eine Szene ließ' : `${failed.length} Szenen ließen`} sich nicht zeichnen.\n${failed.sort().join('\n')}`);
  return messages;
}

export async function renderEpisodeFilm(request: EpisodeFilmRequest, steps: FilmSteps = STEPS): Promise<EpisodeFilmResult> {
  const {root, config, folder, episode, profile, draft, signal, onProgress} = request;
  const progress = (stage: string, step: keyof typeof SHARE, done: number) => onProgress?.(stage, SHARE[step][0] + (SHARE[step][1] - SHARE[step][0]) * done);
  const work = profile === undefined ? libraryFilmDir(root, episode) : brandFilmDir(root, profile, episode);
  const name = [...(profile === undefined ? [] : [profile]), ...episode.split('/')].join('-');
  const profileArgs = profile === undefined ? [] : ['--profil', profile];
  const programs = [config.tools.ffmpeg, config.tools.ffprobe].filter((tool) => path.isAbsolute(tool)).map((tool) => path.dirname(tool));

  progress('Szenen zeichnen', 'draw', 0);
  const drawn = readFilmLines(
    await steps.tool({
      folder,
      tool: 'filmbau.py',
      args: ['szenen', episode, work, ...profileArgs],
      signal,
      onLine: (line) => {
        const {fertig, von} = messageOf(line);
        if (typeof fertig === 'number' && typeof von === 'number') progress(`Szenen zeichnen: ${fertig} von ${von}`, 'draw', fertig / von);
      },
    }),
  );
  const {liste: sceneList, profil: profileFile} = drawn.find(({liste}) => typeof liste === 'string') ?? {};
  if (typeof sceneList !== 'string' || (profile !== undefined && typeof profileFile !== 'string')) throw new Error('Das Werkzeug zum Zeichnen hat keine Szenenliste geliefert. Bitte den Ordner der Erklärfilme auf den neuesten Stand bringen.');

  const look = typeof profileFile === 'string' ? {profile: profileFile} : {};

  progress('Hintergrundmusik setzen', 'music', 0);
  const {file: timeline} = await steps.timeline({root, config, sceneList, name, ...look});
  const music = path.join(work, 'musik.wav');
  const musicLines = await steps.tool({folder, tool: 'musik.py', args: [timeline, music], signal});

  progress('Film rendern', 'render', 0);
  const film = await steps.render({
    root,
    config,
    sceneList,
    name,
    ...look,
    draft,
    music,
    signal,
    onProgress: (percent) => progress(percent < 100 ? `Film rendern: ${percent} %` : 'Ton mischen', 'render', percent / 100),
  });
  const result: EpisodeFilmResult = {
    episode,
    profile: profile ?? null,
    draft,
    file: path.relative(root, film.output).replaceAll('\\', '/'),
    durationSec: film.durationSec,
    check: null,
    checkProblem: null,
    warnings: [...film.warnings, ...musicLines.filter((line) => line.startsWith('Hinweis: ')).map((line) => `Musik: ${line.slice('Hinweis: '.length)}`)],
  };
  // Größe und Lautheit eines Entwurfs weichen mit Absicht ab, die Prüfung würde nur das melden.
  if (draft || signal?.aborted) return result;

  progress('Fertigen Film prüfen', 'check', 0);
  const stem = film.report.replace(/\.bericht\.json$/, '');
  try {
    const lines = await steps.tool({folder, tool: 'filmbau.py', args: ['pruefen', sceneList, film.report, film.output, `${stem}.pruefung.md`, ...profileArgs], signal, programs});
    const check: FilmCheck | undefined = readFilmLines(lines)
      .map((message) => filmCheckSchema.safeParse(message))
      .find((parsed) => parsed.success)?.data;
    if (check === undefined) throw new Error('Die Prüfung hat kein Ergebnis geliefert.');
    await writeJsonAtomic(`${stem}.pruefung.json`, check);
    result.check = check;
  } catch (error) {
    // Der Film ist fertig und bleibt es, auch wenn sich die Prüfung nicht ausführen lässt oder abgebrochen wird.
    result.checkProblem = error instanceof Error ? error.message : String(error);
  }
  return result;
}
