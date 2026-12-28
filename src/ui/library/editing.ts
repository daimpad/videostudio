import type {EditChoices, EditOverlay, EpisodeEdit, Motif, OverlayBox, SceneChange, SceneEdit, SceneEffect, Word} from '../../shared/libraryEdit';

/** Was der Editor der Bibliothek rechnet, als reine Funktionen. */

const FRAME_WIDTH = 1920;
const FRAME_HEIGHT = 1080;
const FPS = 30;
/** Rand des Bilds und Beginn des unteren Fünftels, das frei bleibt (VIDEO.md des CI). */
const MARGIN = 96;
const FREE_FROM = 864;
const GRID = 8;

// ---- Wörter ----

/** Welches Wort gerade gesetzt wird: Beginn des Motivs, Erscheinen oder Verschwinden einer Einblendung, eine Bewegung. */
export type Cue = {kind: 'motiv'} | {kind: 'einblendung'; nr: number; end: 'wort' | 'geht'} | {kind: 'bewegung'; path: string};

export interface SpokenWord {
  at: Word;
  text: string;
}

/** Die gesprochenen Wörter, Satz für Satz. Gezählt wird wie im Werkzeug: getrennt an Leerraum. */
export const spokenWords = (scene: SceneEdit): SpokenWord[][] =>
  scene.saetze.map(({text}, sentence) => text.split(/\s+/).filter(Boolean).map((word, index) => ({at: [sentence, index], text: word})));

export const sameWord = (a: Word | null, b: Word | null): boolean => a !== null && b !== null && a[0] === b[0] && a[1] === b[1];
const isAfter = (a: Word, b: Word) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

/** Das Wort selbst, ohne Satzzeichen, für Beschriftungen. */
export function wordText(scene: SceneEdit, word: Word | null): string | null {
  if (word === null) return null;
  const found = spokenWords(scene)[word[0]]?.[word[1]]?.text;
  return found === undefined ? null : found.replace(/^[„“”"(]+|[.,;:!?“”")]+$/g, '');
}

export function cueWord(scene: SceneEdit, cue: Cue): Word | null {
  if (cue.kind === 'motiv') return scene.effekt?.wort ?? null;
  if (cue.kind === 'bewegung') return scene.stichworte.find((entry) => entry.pfad === cue.path)?.wort ?? null;
  return scene.einblendungen.find((entry) => entry.nr === cue.nr)?.[cue.end] ?? null;
}

/** Ob das Wort zur Wahl steht. Eine Einblendung verschwindet erst nach dem Wort, bei dem sie erscheint. */
export function cueAllows(scene: SceneEdit, cue: Cue, word: Word): boolean {
  if (cue.kind !== 'einblendung') return true;
  const overlay = scene.einblendungen.find((entry) => entry.nr === cue.nr);
  if (overlay === undefined) return false;
  if (cue.end === 'geht') return isAfter(word, overlay.wort ?? [0, 0]);
  return overlay.geht === null || isAfter(overlay.geht, word);
}

export function changeForCue(scene: SceneEdit, cue: Cue, word: Word): SceneChange {
  if (cue.kind === 'motiv') {
    const {ab: _ab, ...effect} = scene.effekt!;
    return {effekt: {...effect, wort: word}};
  }
  if (cue.kind === 'bewegung') return {worte: {[cue.path]: word}};
  return cue.end === 'geht' ? {geht: {[cue.nr]: word}} : {worte: {[`einblendungen/${cue.nr}/wort`]: word}};
}

/** Die Frage über den Wörtern. null: Gerade gibt es kein Wort zu setzen. */
export function cueQuestion(scene: SceneEdit, cue: Cue | null): string | null {
  if (cue === null) return null;
  if (cue.kind === 'motiv') return scene.effekt === null ? null : 'Das Motiv beginnt beim Wort';
  if (cue.kind === 'bewegung') return 'Die Bewegung beginnt beim Wort';
  const overlay = scene.einblendungen.find((entry) => entry.nr === cue.nr);
  return overlay === undefined ? null : `„${overlay.name}“ ${cue.end === 'geht' ? 'verschwindet' : 'erscheint'} beim Wort`;
}

/** Womit der Editor beim Öffnen einer Szene beginnt. */
export const firstCue = (scene: SceneEdit): Cue | null =>
  scene.einblendungen.length > 0 ? {kind: 'einblendung', nr: scene.einblendungen[0].nr, end: 'wort'} : scene.effekt !== null ? {kind: 'motiv'} : null;

// ---- Einblendungen verschieben ----

const between = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/**
 * Um wie viel sich eine Einblendung verschiebt, in Bildpunkten des Films: im Raster und nie über den Rand oder in das freie
 * untere Fünftel. Steht sie schon außerhalb, darf sie dort bleiben, aber nicht weiter hinaus.
 */
export function moveBy([left, top, right, bottom]: readonly [number, number, number, number], dx: number, dy: number): [number, number] {
  const step = (value: number) => Math.round(value / GRID) * GRID;
  const inside = (value: number, low: number, high: number) => {
    const [min, max] = [Math.min(0, Math.ceil(low / GRID) * GRID), Math.max(0, Math.floor(high / GRID) * GRID)];
    return between(step(value), min, max) + 0;
  };
  return [inside(dx, MARGIN - left, FRAME_WIDTH - MARGIN - right), inside(dy, MARGIN - top, FREE_FROM - bottom)];
}

/** Der Kasten einer Einblendung auf der Bühne, in Prozent. */
export function boxStyle(box: readonly [number, number, number, number], [dx, dy]: readonly [number, number] = [0, 0]): {left: string; top: string; width: string; height: string} {
  const percent = (value: number, whole: number) => `${Math.round((value / whole) * 10000) / 100}%`;
  return {left: percent(box[0] + dx, FRAME_WIDTH), top: percent(box[1] + dy, FRAME_HEIGHT), width: percent(box[2] - box[0], FRAME_WIDTH), height: percent(box[3] - box[1], FRAME_HEIGHT)};
}

/** Einblendungen, die im Bild stehen und sich ziehen lassen. */
export const movable = (scene: SceneEdit, boxes: readonly OverlayBox[]): {overlay: EditOverlay; box: [number, number, number, number]}[] =>
  boxes.flatMap(({nr, id, kasten, sichtbar}) => {
    const overlay = scene.einblendungen.find((entry) => entry.nr === nr && entry.id === id);
    return overlay === undefined || overlay.ort === null || kasten === null || !sichtbar ? [] : [{overlay, box: kasten}];
  });

// ---- Motiv ----

const fits = (motif: Motif, carrier: {art: string}) => motif.ansatz === 'beides' || motif.ansatz === carrier.art;

export const carriersFor = (scene: SceneEdit, motif: Motif) => (motif.ansatz === null ? [] : scene.traeger.filter((carrier) => fits(motif, carrier)));

const folded = (text: string) => text.toLocaleLowerCase('de');

/** Motive, die zur Szene passen. Ein Motiv, das in eine andere Szene führt, braucht mehr als eine Auswahl und bleibt weg. */
export function motifsFor(scene: SceneEdit, motifs: readonly Motif[], query: string, group = ''): Motif[] {
  const words = folded(query).split(/\s+/).filter(Boolean);
  // Die genaue Nummer steht vorn, dann der Treffer im Namen, dann alles Übrige in der Reihenfolge der Liste.
  const rank = (motif: Motif) => (words.length === 0 ? 0 : words.join(' ') === String(motif.nr) ? 0 : words.every((word) => folded(motif.name).includes(word)) ? 1 : 2);
  const fitting = motifs.filter((motif) => {
    if (motif.buehne !== scene.buehne || (motif.zu !== null && motif.zu !== 'frei')) return false;
    if (motif.ansatz !== null && carriersFor(scene, motif).length === 0) return false;
    if (group !== '' && motif.gruppe !== group) return false;
    const text = folded(`${motif.nr} ${motif.name} ${motif.zweck} ${motif.text} ${motif.gruppe}`);
    return words.every((word) => text.includes(word));
  });
  return fitting.sort((a, b) => rank(a) - rank(b));
}

/** Die Gruppen dieser Motive in der Reihenfolge des Alphabets, mit der Zahl der Motive. */
export function motifGroups(motifs: readonly Motif[]): {name: string; count: number}[] {
  const counts = new Map<string, number>();
  for (const {gruppe} of motifs) counts.set(gruppe, (counts.get(gruppe) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({name, count})).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Das neue Motiv beginnt, wo das alte begann, und behält Träger und Klang, soweit es sie auch hat. */
export function withMotif(scene: SceneEdit, motif: Motif): SceneEffect {
  const old = scene.effekt;
  const effect: SceneEffect = {art: motif.id};
  if (old?.wort !== undefined) effect.wort = old.wort;
  else if (old?.ab !== undefined || scene.saetze.length === 0) effect.ab = old?.ab ?? 0;
  else effect.wort = [0, 0];
  const carriers = carriersFor(scene, motif);
  const kept = carriers.find((carrier) => carrier.id === old?.motiv) ?? carriers[0];
  if (kept !== undefined) {
    if (motif.mehrere) effect.motive = [kept.id];
    else effect.motiv = kept.id;
  }
  for (const field of ['klang', 'geraeusch'] as const) if (old?.[field] === true && motif[field] !== null) effect[field] = true;
  return effect;
}

/** Ein Feld des Motivs ändern. undefined nimmt es heraus. */
export function withEffectField(effect: SceneEffect, field: string, value: unknown): SceneEffect {
  const {[field]: _before, ...rest} = effect;
  return (value === undefined ? rest : {...rest, [field]: value}) as SceneEffect;
}

/** Die Klänge zu einem Feld: der zum Motiv gehörende zuerst, dann passende aus der Bibliothek. */
export function soundsFor(choices: EditChoices, field: 'klang' | 'geraeusch'): EditChoices['klaenge'] {
  return choices.klaenge.filter((sound) => (sound.gruppe === 'noise') === (field === 'geraeusch'));
}

// ---- Musik und Pausen ----

export type MusicMode = '' | 'fern' | 'still' | 'eigen';

interface Music {
  scene: string;
  /** Sätze, unter denen die Musik schweigt, ab null gezählt. */
  silent: number[];
  /** Weitere Anweisungen, die der Editor nicht zeigt und unverändert lässt. */
  rest: string[];
}

function readMusic(text: string): Music {
  const music: Music = {scene: '', silent: [], rest: []};
  for (const part of text.split(',').map((entry) => entry.trim()).filter(Boolean)) {
    const [, where, kind] = /^(?:([^:]*):)?(.*)$/.exec(part)!;
    const place = where?.trim() ?? '';
    if (place === '') music.scene = kind.trim();
    else if (/^\d+$/.test(place) && kind.trim() === 'still') music.silent.push(Number(place) - 1);
    else music.rest.push(part);
  }
  return music;
}

const writeMusic = ({scene, silent, rest}: Music) => [scene, ...[...silent].sort((a, b) => a - b).map((sentence) => `${sentence + 1}: still`), ...rest].filter(Boolean).join(', ');

export function musicMode(text: string): MusicMode {
  const {scene} = readMusic(text);
  return scene === '' || scene === 'fern' || scene === 'still' ? scene : 'eigen';
}
export const withMusicMode = (text: string, mode: Exclude<MusicMode, 'eigen'>): string => writeMusic({...readMusic(text), scene: mode});
export const isSilent = (text: string, sentence: number): boolean => readMusic(text).silent.includes(sentence);
export function withSilence(text: string, sentence: number, silent: boolean): string {
  const music = readMusic(text);
  return writeMusic({...music, silent: [...music.silent.filter((entry) => entry !== sentence), ...(silent ? [sentence] : [])]});
}

/** Eine Pause ändert sich in Fünftelsekunden, von 0 bis 5 s. */
const PAUSE_STEP = 6;
export const changedPause = (frames: number, steps: number): number => between(Math.round(frames / PAUSE_STEP + steps) * PAUSE_STEP, 0, 150);
export const pauseText = (frames: number): string => `${(frames / FPS).toLocaleString('de-DE', {minimumFractionDigits: 1, maximumFractionDigits: 1})} s`;

// ---- Vorschaubild ----

/** Szenen, deren Motiv sich als Vorschaubild der Folge eignet: Es füllt das Bild allein. */
export const coverScenes = (edit: EpisodeEdit): string[] => Object.keys(edit.scenes).filter((id) => edit.scenes[id].effekt !== null && !edit.scenes[id].buehne);

export const COVER_LEFT = [['links', 0], ['mitte', 451], ['rechts', 903]] as const;

// ---- Text ----

const FIELD_NAMES: Record<string, string> = {titel: 'Titel', kopf: 'Kopf', text: 'Text', zahl: 'Zahl', begriff: 'Begriff', sagt: 'Sprechblase', denkt: 'Gedankenblase'};

/** Beschriftung eines Textfelds nach seinem Platz in der Szenenbeschreibung. */
export function fieldLabel(path: string): string {
  const parts = path.split('/').slice(path.startsWith('einblendungen/') ? 2 : 0);
  const last = parts.at(-1) ?? '';
  if (/^\d+$/.test(last)) return parts.length <= 2 && parts[0] === 'zeilen' ? `Zeile ${Number(last) + 1}` : `Text ${Number(last) + 1}`;
  return FIELD_NAMES[last] ?? 'Text';
}

/** Was an einem Text im Bild nicht geht, bevor er gespeichert wird. null: Er passt. */
export function textProblem(text: string): string | null {
  if (text.replaceAll('*', '').trim() === '') return 'Ein Text im Bild darf nicht leer sein.';
  if ((text.match(/\*/g)?.length ?? 0) % 2 === 1) return 'Zum grünen Wort gehören zwei Sternchen, eines davor und eines danach.';
  return text.includes('|') ? 'Ein senkrechter Strich ist im Bild nicht möglich.' : null;
}
