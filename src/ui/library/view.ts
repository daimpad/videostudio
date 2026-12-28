import {episodeMatches, filmGaps, isApproved, needsImage, sceneMatches, type LibraryEpisode, type LibraryFilm, type LibraryNote, type LibraryNotes, type LibraryScene} from '../../shared/library';
import {counted} from '../format';

/** Was die Ansichten der Bibliothek zeigen, als reine Funktionen. */

export interface LibraryFilter {
  query: string;
  /** Nur was offene Anmerkungen hat. */
  open: boolean;
  /** Auch Folgen, die noch keine Szenen haben. */
  planned: boolean;
}

export const openNotes = (notes: LibraryNotes, episode: string, scene?: string): LibraryNote[] =>
  notes.notes.filter((note) => note.doneAt === null && note.episode === episode && (scene === undefined || note.scene === scene));

const shown = (episode: LibraryEpisode, notes: LibraryNotes, filter: LibraryFilter) =>
  (filter.planned || episode.scenes.length > 0 || episode.problem !== null) && (!filter.open || openNotes(notes, episode.key).length > 0);

export interface Shelf {
  series: string;
  name: string;
  episodes: LibraryEpisode[];
}

/** Die Folgen nach Serien. Serien, von denen nichts übrig bleibt, fallen weg. */
export function shelves(episodes: readonly LibraryEpisode[], notes: LibraryNotes, filter: LibraryFilter): Shelf[] {
  const found = new Map<string, Shelf>();
  for (const episode of episodes) {
    if (!shown(episode, notes, filter) || !episodeMatches(episode, filter.query)) continue;
    const shelf = found.get(episode.series) ?? {series: episode.series, name: episode.seriesName, episodes: []};
    shelf.episodes.push(episode);
    found.set(episode.series, shelf);
  }
  return [...found.values()];
}

/** Gezeichnete Szenen über alle Folgen. Tafeln zeigen nur Text und stehen in der Folge. */
export function sceneWall(episodes: readonly LibraryEpisode[], notes: LibraryNotes, filter: LibraryFilter): {episode: LibraryEpisode; scene: LibraryScene}[] {
  return episodes
    .filter((episode) => shown(episode, notes, filter))
    .flatMap((episode) =>
      episode.scenes
        .filter((scene) => scene.kind === 'gezeichnet' && (!filter.open || openNotes(notes, episode.key, scene.id).length > 0) && sceneMatches(episode, scene, filter.query))
        .map((scene) => ({episode, scene})),
    );
}

/** Das Bild, das für eine Folge steht: die erste gezeichnete Szene mit Bild. */
export const coverScene = (episode: LibraryEpisode): LibraryScene | null => episode.scenes.find((scene) => scene.kind === 'gezeichnet' && scene.image.url !== null) ?? null;

export const approvedCount = (notes: LibraryNotes, episode: LibraryEpisode): number => episode.scenes.filter((scene) => isApproved(notes, episode.key, scene)).length;

/** So viele Szenen brauchen ein neues Bild. */
export const missingImages = (episodes: readonly LibraryEpisode[]): number =>
  episodes.flatMap((episode) => episode.scenes).filter(needsImage).length;

/** Die Szene, die zu dieser Zeit im Film läuft. Vor der ersten, also im Intro, gilt die erste. */
export function sceneAt(film: LibraryFilm, scenes: readonly LibraryScene[], seconds: number): LibraryScene | null {
  let current: LibraryScene | null = scenes[0] ?? null;
  for (const scene of scenes) {
    const start = film.starts[scene.id];
    if (start !== undefined && start <= seconds + 0.001) current = scene;
  }
  return current;
}

/** Die Szene `step` Plätze weiter, am Rand bleibt es bei der letzten oder ersten. */
export function sceneBeside(scenes: readonly LibraryScene[], id: string, step: number): LibraryScene | null {
  const index = scenes.findIndex((scene) => scene.id === id);
  return scenes[Math.min(scenes.length - 1, Math.max(0, index + step))] ?? null;
}

export interface TitlePart {
  text: string;
  marked: boolean;
}

/** Zerlegt einen Titel an den Sternchen, die den grünen Begriff kennzeichnen. */
export const titleParts = (title: string): TitlePart[] =>
  title
    .split(/\*(.+?)\*/)
    .map((text, index) => ({text, marked: index % 2 === 1}))
    .filter((part) => part.text !== '');

/** Wohin im Bild geklickt wurde, in Prozent mit einer Nachkommastelle. */
export function pointIn(box: {left: number; top: number; width: number; height: number}, x: number, y: number): {x: number; y: number} {
  const part = (value: number, start: number, size: number) => Math.min(100, Math.max(0, Math.round(((value - start) / size) * 1000) / 10));
  return {x: part(x, box.left, box.width), y: part(y, box.top, box.height)};
}

/** Was vor dem Rendern auffällt. `blocked` nennt, warum es nicht geht, `hints` hindern nicht. */
export function beforeRender(notes: LibraryNotes, episode: LibraryEpisode): {blocked: string | null; hints: string[]} {
  const {undrawn, silent} = filmGaps(episode);
  const open = openNotes(notes, episode.key).length;
  const unapproved = episode.scenes.length - approvedCount(notes, episode);
  return {
    blocked: undrawn.length === 0 ? null : `Der Film lässt sich noch nicht rendern: ${counted(undrawn.length, 'Szene ist', 'Szenen sind')} noch nicht gezeichnet (${undrawn.join(', ')}).`,
    hints: [
      ...(silent.length > 0 ? [`${counted(silent.length, 'Szene hat', 'Szenen haben')} noch keine Aufnahme und ${silent.length === 1 ? 'bleibt' : 'bleiben'} im Film stumm: ${silent.join(', ')}.`] : []),
      ...(unapproved > 0 ? [`${counted(unapproved, 'Szene ist', 'Szenen sind')} noch nicht abgenommen.`] : []),
      ...(open > 0 ? [`${counted(open, 'Anmerkung ist', 'Anmerkungen sind')} noch offen.`] : []),
    ],
  };
}

/** Sekunden zu einer Stelle wie „1:04,5“ aus der Prüfung des Films. */
export function findingSeconds(time: string): number | null {
  const [, minutes, seconds] = /^(\d+):(\d+(?:,\d+)?)$/.exec(time) ?? [];
  return minutes === undefined ? null : Number(minutes) * 60 + Number(seconds.replace(',', '.'));
}
