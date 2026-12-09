import type {MontageContent} from '../shared/api';
import type {Size} from '../shared/framing';
import {OUTPUT_FORMAT} from '../shared/format';
import {isFreezeClip, montageSchema, type Montage, type MontageAudio, type MontageClip, type MontageFreezeClip, type MontageImage, type MontagePlayClip} from '../shared/montage';
import {counted} from '../shared/text';
import type {Transcript} from '../shared/transcript';
import {formatIssues} from '../shared/validation';
import {round2} from './format';

/**
 * Änderungen an der Schnittliste einer Montage als reine Funktionen: Jede nimmt die Liste und gibt eine neue zurück.
 * Die Oberfläche ändert damit Ausschnitte, Tonspuren und Bilder. Bauchbinden, Texteinblendungen, Effekte und der Stil
 * der Untertitel bleiben, wie sie in der Datei stehen, und werden unverändert mitgespeichert.
 */

/** So viel Luft bekommt ein Ausschnitt vor dem ersten Wort, wenn die Pause davor sie hergibt. */
export const CLIP_LEAD_SEC = 0.1;
/** So viel Luft bleibt nach dem letzten Wort, damit es ausklingt. */
export const CLIP_TAIL_SEC = 0.2;
/** Länger wird die Notiz eines Ausschnitts nicht, wenn sie aus dem Gesprochenen entsteht. */
const NOTE_MAX_CHARS = 80;

/** Der Teil der Schnittliste, den die Oberfläche an den Server schickt. */
export function contentOf(montage: Montage): MontageContent {
  const {clips, lowerThirds, textOverlays, audio, effects, images, captions} = montage;
  return {clips, lowerThirds, textOverlays, audio, effects, images, ...(captions === undefined ? {} : {captions})};
}

export type Validated = {ok: true; montage: Montage} | {ok: false; message: string};

/** Hält die Liste das Format der Schnittliste ein? Nur dann wird sie zum Arbeitsstand, und nur dann nimmt der Server sie an. */
export function validated(montage: Montage): Validated {
  const result = montageSchema.safeParse(montage);
  if (result.success) return {ok: true, montage: result.data};
  return {ok: false, message: `Das geht so nicht:\n${formatIssues(result.error)}`};
}

/** Eine Kennung, die es in der Liste noch nicht gibt: "c01", "c02" … */
export function nextItemId(prefix: string, existing: readonly {id: string}[]): string {
  for (let number = 1; ; number++) {
    const id = `${prefix}${String(number).padStart(2, '0')}`;
    if (!existing.some((item) => item.id === id)) return id;
  }
}

export interface SentenceRange {
  startSec: number;
  endSec: number;
}

/**
 * Das Stück der Arbeitskopie, das die Sätze von `firstId` bis `lastId` enthält. Die Grenzen liegen in den Pausen davor
 * und danach: mit etwas Luft, aber höchstens bis zur Mitte der Pause, damit kein Wort des Nachbarsatzes angeschnitten wird.
 * null, wenn es einen der Sätze nicht gibt.
 */
export function sentenceRange(transcript: Transcript, firstId: number, lastId: number, sourceSec: number): SentenceRange | null {
  const a = transcript.sentences.find((sentence) => sentence.id === firstId);
  const b = transcript.sentences.find((sentence) => sentence.id === lastId);
  if (a === undefined || b === undefined) return null;
  const firstWord = Math.min(a.firstWord, b.firstWord);
  const lastWord = Math.max(a.lastWord, b.lastWord);
  const first = transcript.words[firstWord];
  const last = transcript.words[lastWord];
  if (first === undefined || last === undefined) return null;
  const before = transcript.words[firstWord - 1];
  const after = transcript.words[lastWord + 1];
  // Am Anfang und am Ende der Arbeitskopie gibt es keinen Nachbarn: Dort darf die Luft alles nehmen, was da ist.
  const roomBefore = before === undefined ? first.start : (first.start - before.end) / 2;
  const roomAfter = after === undefined ? sourceSec - last.end : (after.start - last.end) / 2;
  const startSec = round2(Math.max(0, first.start - Math.min(CLIP_LEAD_SEC, Math.max(0, roomBefore))));
  const endSec = round2(Math.min(sourceSec, last.end + Math.min(CLIP_TAIL_SEC, Math.max(0, roomAfter))));
  return endSec > startSec ? {startSec, endSec} : null;
}

function noteFrom(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= NOTE_MAX_CHARS ? clean : `${clean.slice(0, NOTE_MAX_CHARS - 1).trimEnd()}…`;
}

/** Fügt einen Ausschnitt hinter `afterId` ein, ohne Angabe ans Ende. */
export function addClip(montage: Montage, clip: MontageClip, afterId?: string): Montage {
  const position = afterId === undefined ? -1 : montage.clips.findIndex((entry) => entry.id === afterId);
  const at = position === -1 ? montage.clips.length : position + 1;
  return {...montage, clips: [...montage.clips.slice(0, at), clip, ...montage.clips.slice(at)]};
}

/**
 * Macht aus den Sätzen eines Clips einen Ausschnitt und fügt ihn ein. Die Notiz nennt, was gesagt wird.
 * null, wenn es die Sätze nicht gibt.
 */
export function clipFromSentences(
  montage: Montage,
  project: string,
  transcript: Transcript,
  firstId: number,
  lastId: number,
  sourceSec: number,
  afterId?: string,
): {montage: Montage; clipId: string} | null {
  const range = sentenceRange(transcript, firstId, lastId, sourceSec);
  if (range === null) return null;
  const [low, high] = firstId <= lastId ? [firstId, lastId] : [lastId, firstId];
  const text = transcript.sentences
    .filter((sentence) => sentence.id >= low && sentence.id <= high)
    .map((sentence) => sentence.text)
    .join(' ');
  const clipId = nextItemId('c', montage.clips);
  return {montage: addClip(montage, {id: clipId, project, ...range, note: noteFrom(text)}, afterId), clipId};
}

/** Rückt einen Ausschnitt um einen Platz nach vorn (-1) oder nach hinten (1). Am Rand bleibt die Liste, wie sie ist. */
export function moveClip(montage: Montage, clipId: string, direction: -1 | 1): Montage {
  const from = montage.clips.findIndex((clip) => clip.id === clipId);
  const to = from + direction;
  if (from === -1 || to < 0 || to >= montage.clips.length) return montage;
  const clips = [...montage.clips];
  [clips[from], clips[to]] = [clips[to], clips[from]];
  return {...montage, clips};
}

/** Übernimmt die Angaben. Was `undefined` ist, verschwindet aus dem Eintrag: Dann gilt wieder die Vorgabe. */
function merged<T extends object>(item: T, patch: Partial<T>): T {
  const next = {...item} as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next as T;
}

export type ClipPatch = Partial<Omit<MontagePlayClip, 'id' | 'project'>> & Partial<Pick<MontageFreezeClip, 'freezeAtSec' | 'durationSec'>>;

export function patchClip(montage: Montage, clipId: string, patch: ClipPatch): Montage {
  return {...montage, clips: montage.clips.map((clip) => (clip.id === clipId ? merged(clip, patch as Partial<MontageClip>) : clip))};
}

export const patchItem = <T extends {id: string}>(list: readonly T[], id: string, patch: Partial<T>): T[] =>
  list.map((item) => (item.id === id ? merged(item, patch) : item));

export const removeItem = <T extends {id: string}>(list: readonly T[], id: string): T[] => list.filter((item) => item.id !== id);

function dependents(montage: Montage, clipId: string): string[] {
  const at = <T extends {clip: string}>(items: readonly T[]) => items.filter((item) => item.clip === clipId).length;
  return [
    [at(montage.lowerThirds), 'Bauchbinde', 'Bauchbinden'] as const,
    [at(montage.textOverlays), 'Texteinblendung', 'Texteinblendungen'] as const,
    [at(montage.audio), 'Tonspur', 'Tonspuren'] as const,
    [at(montage.effects), 'Effekt', 'Effekte'] as const,
    [at(montage.images), 'Bild', 'Bilder'] as const,
  ]
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => counted(count, one, many));
}

const listed = (parts: string[]) => (parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1]}`);

/** Was mit einem Ausschnitt zusammen verschwindet, als Satz für die Rückfrage. null, wenn nichts an ihm hängt. */
export function removalNote(montage: Montage, clipId: string): string | null {
  const parts = dependents(montage, clipId);
  if (parts.length === 0) return null;
  const single = parts.length === 1 && parts[0].startsWith('1 ');
  return `An diesem Ausschnitt ${single ? 'hängt' : 'hängen'} ${listed(parts)}. ${single ? 'Das wird' : 'Sie werden'} mit ihm entfernt.`;
}

/** Entfernt einen Ausschnitt und alles, was an ihm hängt. Übrig bleibt wieder eine gültige Schnittliste. */
export function removeClip(montage: Montage, clipId: string): Montage {
  const elsewhere = <T extends {clip: string}>(items: readonly T[]) => items.filter((item) => item.clip !== clipId);
  const captions =
    montage.captions === undefined
      ? undefined
      : {
          ...montage.captions,
          keywords: montage.captions.keywords.flatMap((keyword) => {
            if (keyword.clips === undefined) return [keyword];
            const clips = keyword.clips.filter((clip) => clip !== clipId);
            // Ein Stichwort, das nur für diesen Ausschnitt galt, gilt danach nicht plötzlich überall.
            return clips.length === 0 ? [] : [{...keyword, clips}];
          }),
          clipColors: elsewhere(montage.captions.clipColors),
        };
  return {
    ...montage,
    clips: montage.clips.filter((clip) => clip.id !== clipId),
    lowerThirds: elsewhere(montage.lowerThirds),
    textOverlays: elsewhere(montage.textOverlays),
    audio: elsewhere(montage.audio),
    effects: elsewhere(montage.effects),
    images: elsewhere(montage.images),
    ...(captions === undefined ? {} : {captions}),
  };
}

/** Die Sätze eines Clips, von denen schon etwas in der Schnittliste steht. */
export function usedSentenceIds(montage: Montage, project: string, transcript: Transcript): Set<number> {
  const ranges = montage.clips.flatMap((clip) => (clip.project === project && !isFreezeClip(clip) ? [clip] : []));
  return new Set(
    transcript.sentences.filter((sentence) => ranges.some((range) => sentence.start < range.endSec && sentence.end > range.startSec)).map((sentence) => sentence.id),
  );
}

/** Eine neue Tonspur: die ganze Datei, ab dem Anfang des Ausschnitts, in ihrer eigenen Lautstärke. */
export function addAudioTrack(montage: Montage, file: string, clipId: string): Montage {
  const track: MontageAudio = {id: nextItemId('t', montage.audio), clip: clipId, offsetSec: 0, file, fromSec: 0, gainDb: 0, fadeInSec: 0, fadeOutSec: 0, note: ''};
  return {...montage, audio: [...montage.audio, track]};
}

/** Ein neues Bild: in der Bildmitte, in seiner eigenen Größe, aber nicht breiter als das Video. */
export function addImage(montage: Montage, file: string, clipId: string, picture: Size | null): Montage {
  const image: MontageImage = {
    id: nextItemId('b', montage.images),
    clip: clipId,
    offsetSec: 0,
    file,
    width: picture === null ? OUTPUT_FORMAT.width / 2 : Math.max(20, Math.min(OUTPUT_FORMAT.width, picture.width)),
    centerX: OUTPUT_FORMAT.width / 2,
    centerY: OUTPUT_FORMAT.height / 2,
    motion: 'keine',
    borderPx: 0,
    withZoom: false,
    note: '',
  };
  return {...montage, images: [...montage.images, image]};
}

/** Was in der Schnittliste steht und sich in der Oberfläche nicht ändern lässt, jede Art in einer Zeile. */
export function otherContent(montage: Montage): string[] {
  const ownFraming = montage.clips.filter((clip) => clip.framing !== undefined).length;
  return [
    montage.lowerThirds.length > 0 ? counted(montage.lowerThirds.length, 'Bauchbinde', 'Bauchbinden') : null,
    montage.textOverlays.length > 0 ? counted(montage.textOverlays.length, 'Texteinblendung', 'Texteinblendungen') : null,
    montage.effects.length > 0 ? counted(montage.effects.length, 'Effekt', 'Effekte') : null,
    montage.captions !== undefined ? 'Untertitel im Schlagzeilen-Stil' : null,
    ownFraming > 0 ? `eigener Bildausschnitt an ${counted(ownFraming, 'Ausschnitt', 'Ausschnitten')}` : null,
  ].filter((line): line is string => line !== null);
}
