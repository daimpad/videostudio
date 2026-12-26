import {z} from 'zod';
import type {ExplainerProps, PlacedScene} from './explainer';
import type {ExplainerEffect} from './explainerEffect';

/**
 * Zeitplan eines Erklärfilms: was wann beginnt, ohne Bild. Aus ihm setzt ein Werkzeug der Serien die Hintergrundmusik, und an ihm
 * erkennt das Studio, ob eine Musik zu diesem Film gehört. Das Studio selbst erzeugt keine Musik.
 */

export type TimelineSceneKind = 'einspieler' | 'kapitelkarte' | 'uebergang' | 'rahmenkarte' | 'gezeichnet' | 'tafel';

const timelineTrackSchema = z.strictObject({
  file: z.string().min(1),
  startSec: z.number().min(0),
  fromSec: z.number().min(0),
  durationSec: z.number().positive(),
  /** Verstärkung, mit der die Datei in die Mischung kommt. */
  gainDb: z.number(),
});
export type TimelineTrack = z.infer<typeof timelineTrackSchema>;

export const explainerTimelineSchema = z.strictObject({
  fps: z.number().int().positive(),
  frames: z.number().int().min(1),
  /** Ziellautheit des Films. Die Stimme liegt in der Mischung auf diesem Wert. */
  targetLufs: z.number(),
  scenes: z.array(z.strictObject({
    id: z.string(),
    kind: z.enum(['einspieler', 'kapitelkarte', 'uebergang', 'rahmenkarte', 'gezeichnet', 'tafel']),
    startFrame: z.number().int().min(0),
    frames: z.number().int().min(1),
    /** Regie aus der Spalte musik der Szenenliste, unverändert. */
    music: z.string().optional(),
    /** Höhepunkt des Spezialeffekts, Zeit im Film: Dort setzt die Musik einen Akzent. */
    hit: z.strictObject({atSec: z.number().min(0), strength: z.number().positive().max(1)}).optional(),
    /** Gesprochene Wörter, Zeiten im Film. */
    words: z.array(z.strictObject({text: z.string(), startSec: z.number(), endSec: z.number()})),
  })),
  voice: z.array(timelineTrackSchema),
  sounds: z.array(timelineTrackSchema),
  /** Prüfsumme über alle Zeiten und die Regie, ohne Pfade und Pegel. */
  fingerprint: z.string(),
});
export type ExplainerTimeline = z.infer<typeof explainerTimelineSchema>;

/** Begleitdatei einer Hintergrundmusik, <musik>.json neben der Tondatei. */
export const explainerMusicSchema = z.object({
  /** Prüfsumme des Zeitplans, für den die Musik gesetzt ist. */
  fingerprint: z.string().min(1),
  /** Lautheit der Stimme, zu der die Pegel der Musik passen. */
  voiceLufs: z.number(),
});
export type ExplainerMusic = z.infer<typeof explainerMusicSchema>;

export function timelineSceneKind(scene: PlacedScene): TimelineSceneKind {
  if (scene.chapterCard !== undefined) return 'kapitelkarte';
  if (scene.transitionPiece !== undefined) return 'uebergang';
  if (scene.clip !== undefined) return 'einspieler';
  if (scene.frameCard !== undefined) return 'rahmenkarte';
  return scene.film !== undefined ? 'gezeichnet' : 'tafel';
}

export type TimelineWord = {text: string; startSec: number; endSec: number};

const round = (value: number) => Number(value.toFixed(4));

export function buildExplainerTimeline(input: {
  props: Pick<ExplainerProps, 'scenes' | 'durationInFrames'>;
  fps: number;
  targetLufs: number;
  /** Wörter einer Szenendatei, Zeiten ab Beginn der Szene. */
  wordsOf: (sceneFile: string) => readonly TimelineWord[];
  /** Höhepunkt des Spezialeffekts einer Szenendatei, Bild ab Beginn der Szene. */
  hitOf: (sceneFile: string) => ExplainerEffect['hit'];
  voice: readonly TimelineTrack[];
  sounds: readonly TimelineTrack[];
  hash: (text: string) => string;
}): ExplainerTimeline {
  const {props, fps} = input;
  const scenes = props.scenes.map((scene) => {
    const kind = timelineSceneKind(scene);
    const spoken = scene.sceneFile !== undefined && kind !== 'kapitelkarte' && kind !== 'uebergang';
    const start = scene.startFrame / fps;
    const hit = kind === 'gezeichnet' ? input.hitOf(scene.sceneFile!) : undefined;
    return {
      id: scene.id,
      kind,
      startFrame: scene.startFrame,
      frames: scene.frames,
      ...(scene.music !== undefined ? {music: scene.music} : {}),
      ...(hit ? {hit: {atSec: round(start + hit.frame / fps), strength: hit.strength}} : {}),
      words: spoken ? input.wordsOf(scene.sceneFile!).map((word) => ({text: word.text, startSec: round(start + word.startSec), endSec: round(start + word.endSec)})) : [],
    };
  });
  const track = ({file, startSec, fromSec, durationSec, gainDb}: TimelineTrack): TimelineTrack => ({file, startSec, fromSec, durationSec, gainDb});
  const times = (tracks: readonly TimelineTrack[]) => tracks.map(({startSec, fromSec, durationSec}) => [startSec, fromSec, durationSec]);
  return {
    fps,
    frames: props.durationInFrames,
    targetLufs: input.targetLufs,
    scenes,
    voice: input.voice.map(track),
    sounds: input.sounds.map(track),
    fingerprint: input.hash(JSON.stringify([fps, props.durationInFrames, scenes, times(input.voice), times(input.sounds)])),
  };
}
