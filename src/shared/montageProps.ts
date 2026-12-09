import {z} from 'zod';
import {buildCaptionPages, buildHeadlinePages} from './captions';
import {designSchema, resolveDesign, type Design} from './design';
import type {Edit} from './edit';
import type {MediaInfo} from './media';
import {clipGainDb, type Montage} from './montage';
import {dbToLinear, type MontageSoundTrack} from './montageAudio';
import {colorHeadlines} from './montageCaptions';
import {MONTAGE_FRAME, type MontageEffectReport, type MontageImageReport} from './montageCheck';
import {placedEffectSchema, placedImageSchema} from './montageEffects';
import {montageTranscript, type MontageTimeline, type SpokenText} from './montageTimeline';
import {captionPageSchema, type TalkingHeadProps} from './renderProps';

/**
 * Die Angaben, aus denen die Komposition Montage ein Bild berechnet. Wie bei TalkingHead ist alles fertig aufgelöst:
 * Die Komposition liest keine Dateien und trifft keine Entscheidungen. Vorschau, Entwurf und Export bekommen dieselben Angaben.
 * Untertitel, Bauchbinden, Texteinblendungen und Logo haben dasselbe Format wie bei einem einzelnen Video
 * und werden von denselben Komponenten gezeichnet.
 * Effekte und Bilder hängen an ihrem Ausschnitt, mit Zeiten ab dessen Beginn: Die Komposition rechnet daraus je Bild das Aussehen
 * (montageEffects.ts), die Qualitätsprüfung liest an denselben Angaben ab, wo das Video absichtlich anders aussieht als die Arbeitskopie.
 * Beim Ton gibt es einen Unterschied: Musik, Geräusche und die Lautstärke der Ausschnitte spielt die Komposition nur
 * in der Vorschau. Beim Rendern liefert sie den unveränderten Originalton, gemischt wird danach mit FFmpeg (withoutSound).
 */

const unit = z.number().min(0).max(1);

export const montagePropsSchema = z.object({
  /** Länge des fertigen Videos. */
  durationInFrames: z.number().int().positive(),
  /** Die Ausschnitte in ihrer Reihenfolge. Jeder spielt die Arbeitskopie seines Clips ab einer bestimmten Stelle. */
  clips: z
    .array(
      z.object({
        id: z.string(),
        project: z.string(),
        /** Adresse der Arbeitskopie oder null für die Gestaltungsvorschau ohne Video. */
        videoSrc: z.string().nullable(),
        /** Bildgröße der Arbeitskopie. */
        source: z.object({width: z.number().int().positive(), height: z.number().int().positive()}),
        fromFrame: z.number().int().nonnegative(),
        sourceFromFrame: z.number().int().nonnegative(),
        durationInFrames: z.number().int().positive(),
        framing: z.object({scale: z.number().min(1), focusX: unit, focusY: unit}),
        /** Lautstärke des Originaltons als Faktor, nur für die Vorschau. Fehlt, wenn er unverändert bleibt. */
        volume: z.number().min(0).optional(),
        /** Tempo einer Zeitlupe, kleiner als 1. Fehlt bei normalem Tempo. */
        speed: z.number().positive().max(1).optional(),
        /** So viele Bilder der Arbeitskopie zeigt eine Zeitlupe. */
        sourceDurationInFrames: z.number().int().positive().optional(),
        /** Standbild: Das Bild `sourceFromFrame` bleibt stehen, Ton gibt es keinen. */
        still: z.boolean().optional(),
        /** Effekte dieses Ausschnitts. Fehlt, wenn es keine gibt. */
        effects: z.array(placedEffectSchema).optional(),
        /** Bilder über diesem Ausschnitt, jedes mit der Adresse seiner Datei. Fehlt, wenn es keine gibt. */
        images: z.array(placedImageSchema.extend({src: z.string()})).optional(),
      }),
    )
    .min(1),
  /** Musik und Geräusche für die Vorschau, mit Zeiten im fertigen Video. Beim Rendern leer. */
  audio: z
    .array(
      z.object({
        id: z.string(),
        /** Adresse der Tondatei. */
        src: z.string(),
        startSec: z.number().nonnegative(),
        /** Ab dieser Stelle der Datei wird gespielt. */
        fromSec: z.number().nonnegative(),
        durationSec: z.number().positive(),
        /** Lautstärke als Faktor. */
        volume: z.number().min(0),
        fadeInSec: z.number().nonnegative(),
        fadeOutSec: z.number().nonnegative(),
      }),
    )
    .default([]),
  /** Kennzeichnung eines Entwurfs, dessen Schnittliste nicht freigegeben ist. null bei jedem anderen Lauf. */
  review: z.object({label: z.string()}).nullable(),
  design: designSchema,
  captionPages: z.array(captionPageSchema),
  lowerThirds: z.array(
    z.object({id: z.string(), title: z.string(), subtitle: z.string(), startSec: z.number().nonnegative(), durationSec: z.number().positive()}),
  ),
  textOverlays: z.array(z.object({id: z.string(), text: z.string(), startSec: z.number().nonnegative(), durationSec: z.number().positive()})),
  /** Datei aus assets/logos oder null für kein Logo. */
  logoFile: z.string().nullable(),
});

export type MontageProps = z.infer<typeof montagePropsSchema>;

/** Schriftzug auf Entwürfen ohne Freigabe. Er steht im Bild, damit ein nicht freigegebener Zusammenschnitt nie für fertig gehalten wird. */
export const MONTAGE_REVIEW_LABEL = 'ENTWURF · Schnittliste nicht freigegeben';

/** Was die Montage von einem Clip-Projekt braucht. */
export interface MontageClipSource {
  videoSrc: string;
  /** Frisch ausgelesene Angaben zur Arbeitskopie. */
  working: MediaInfo;
  /** Länge der Arbeitskopie in Bildern. */
  sourceFrames: number;
  transcript: SpokenText | null;
}

/** Eine Tonspur mit der Adresse, unter der die Vorschau ihre Datei bekommt. */
export interface MontageTrackSource extends MontageSoundTrack {
  src: string;
}

export interface MontagePropsInput {
  montage: Montage;
  timeline: MontageTimeline;
  sources: ReadonlyMap<string, MontageClipSource>;
  /** Zentrale Gestaltung aus config/design.json, noch ohne die Abweichungen der Montage. */
  design: Design;
  /** edit.json der Montage: Abweichungen von der Gestaltung, Untertitel und Logo an oder aus, Bildausschnitt als Vorgabe für alle Ausschnitte. */
  edit: Edit;
  fps: number;
  /** Entwurf ohne Freigabe: Das Bild wird gekennzeichnet. */
  review: boolean;
  /** Musik und Geräusche, die sich spielen lassen (montageSound). */
  audio?: readonly MontageTrackSource[];
  /** Effekte und Bilder, so wie die Prüfung sie in ihre Ausschnitte gelegt hat (checkMontage). Was sie nicht legen konnte, entfällt. */
  effects?: readonly MontageEffectReport[];
  images?: readonly MontageImageReport[];
  /** Adresse, unter der die Komposition eine Bilddatei aus dem Materialordner bekommt. */
  imageSrc?: (file: string) => string;
}

export interface MontagePropsResult {
  props: MontageProps;
  warnings: string[];
  /** Das Gesprochene mit den Zeiten des fertigen Videos, für die Untertiteldatei. null, wenn kein Clip transkribiert ist. */
  transcript: SpokenText | null;
}

export function buildMontageProps(input: MontagePropsInput): MontagePropsResult {
  const {montage, timeline, sources, edit, fps} = input;
  const warnings: string[] = [];
  const design = resolveDesign(input.design, edit.designOverrides);
  const totalSec = timeline.durationInFrames / fps;
  const frameSec = 1 / fps;

  const clips: MontageProps['clips'] = timeline.segments.map((segment, position) => {
    const source = sources.get(segment.project);
    const video = source?.working.video;
    if (!source || !video) {
      throw new Error(`Die Arbeitskopie von "${segment.project}" hat keine Bildspur.`);
    }
    const own = montage.clips[position].framing;
    const gainDb = clipGainDb(montage.clips[position]);
    const effects = (input.effects ?? []).flatMap((effect) => (effect.clip === segment.clipId && effect.placed !== null ? [effect.placed] : []));
    const images = (input.images ?? []).flatMap((image) =>
      image.clip === segment.clipId && image.placed !== null ? [{...image.placed, src: input.imageSrc?.(image.file) ?? image.file}] : [],
    );
    return {
      id: segment.clipId,
      project: segment.project,
      videoSrc: source.videoSrc,
      source: {width: video.displayWidth, height: video.displayHeight},
      fromFrame: segment.fromFrame,
      sourceFromFrame: segment.sourceFromFrame,
      durationInFrames: segment.durationInFrames,
      framing: own ?? {scale: edit.framing.scale, focusX: edit.framing.focusX, focusY: edit.framing.focusY},
      ...(gainDb === 0 ? {} : {volume: dbToLinear(gainDb)}),
      ...(segment.speed === undefined ? {} : {speed: segment.speed, sourceDurationInFrames: segment.sourceDurationInFrames}),
      ...(segment.still ? {still: true} : {}),
      ...(effects.length > 0 ? {effects} : {}),
      ...(images.length > 0 ? {images} : {}),
    };
  });
  const audio: MontageProps['audio'] = (input.audio ?? []).map((track) => ({
    id: track.id,
    src: track.src,
    startSec: track.startSec,
    fromSec: track.fromSec,
    durationSec: track.durationSec,
    volume: dbToLinear(track.gainDb),
    fadeInSec: track.fadeInSec,
    fadeOutSec: track.fadeOutSec,
  }));

  const spoken = montageTranscript(timeline, sources);
  let captionPages: MontageProps['captionPages'] = [];
  if (edit.captions.enabled) {
    if (spoken !== null && montage.captions !== undefined) {
      // Die Zeile reicht von Rand zu Rand des sicheren Bereichs. Die Kontur steht auf jeder Seite über die Buchstaben hinaus.
      const lineWidth = MONTAGE_FRAME.width - design.safeArea.left - design.safeArea.right - 2 * design.captions.outlineWidth;
      captionPages = colorHeadlines(
        buildHeadlinePages(spoken.words, spoken.sentences, {
          maxWords: montage.captions.maxWords,
          maxChars: montage.captions.maxChars,
          fitEm: Math.max(1, lineWidth / design.captions.fontSize),
          maxPauseSec: design.captions.maxPauseSec,
          lingerSec: design.captions.lingerSec,
          uppercase: design.captions.uppercase,
        }),
        timeline,
        montage.captions,
      );
    } else if (spoken !== null) {
      captionPages = buildCaptionPages(spoken.words, spoken.sentences, {
        maxCharsPerLine: design.captions.maxCharsPerLine,
        maxLines: design.captions.maxLines,
        maxPauseSec: design.captions.maxPauseSec,
        lingerSec: design.captions.lingerSec,
        uppercase: design.captions.uppercase,
      });
    } else {
      warnings.push('Keine Untertitel: Kein Clip der Montage ist transkribiert.');
    }
  }

  /** Rechnet eine Einblendung, die an einem Ausschnitt hängt, in die Zeit des fertigen Videos um. */
  const placed = <T extends {id: string; clip: string; offsetSec: number; durationSec: number}>(items: readonly T[], label: string) => {
    const result: (Omit<T, 'clip' | 'offsetSec'> & {startSec: number})[] = [];
    for (const item of items) {
      const segment = timeline.segments.find((candidate) => candidate.clipId === item.clip);
      if (!segment || item.offsetSec >= segment.durationInFrames / fps - frameSec / 2) {
        warnings.push(`${label} "${item.id}" beginnt erst nach dem Ende ihres Ausschnitts ${item.clip} und entfällt.`);
        continue;
      }
      const startSec = segment.fromFrame / fps + item.offsetSec;
      const durationSec = Math.min(item.durationSec, totalSec - startSec);
      if (durationSec < frameSec - 1e-9) continue;
      const {clip: _clip, offsetSec: _offsetSec, ...rest} = item;
      result.push({...rest, startSec, durationSec});
    }
    return result;
  };
  const lowerThirds: MontageProps['lowerThirds'] = placed(montage.lowerThirds, 'Bauchbinde');
  const textOverlays: MontageProps['textOverlays'] = placed(montage.textOverlays, 'Texteinblendung');

  if (edit.lowerThirds.length > 0 || edit.textOverlays.length > 0 || edit.framing.zooms.length > 0) {
    warnings.push(
      'Bauchbinden, Texteinblendungen und Zooms aus edit.json gelten in einer Montage nicht: Ihre Zeiten beziehen sich auf ein einzelnes Video. ' +
        'Einblendungen einer Montage stehen in montage.json und hängen an einem Ausschnitt.',
    );
  }

  return {
    props: {
      durationInFrames: timeline.durationInFrames,
      clips,
      audio,
      review: input.review ? {label: MONTAGE_REVIEW_LABEL} : null,
      design,
      captionPages,
      lowerThirds,
      textOverlays,
      logoFile: edit.logo.enabled ? design.logo.file : null,
    },
    warnings,
    transcript: spoken,
  };
}

/**
 * Die Angaben fürs Rendern: dasselbe Bild, aber ohne Musik, Geräusche und geänderte Lautstärken.
 * Die Komposition liefert dann den Originalton aller Ausschnitte unverändert, und FFmpeg mischt danach
 * auf den Abtastwert genau (soundMix.ts). In der Vorschau spielt die Komposition den Ton selbst.
 */
export function withoutSound(props: MontageProps): MontageProps {
  return {...props, audio: [], clips: props.clips.map(({volume: _volume, ...clip}) => clip)};
}

/**
 * Die Montage in der Form, in der die Qualitätsprüfung ein einzelnes Video kennt: Jeder Ausschnitt ist ein Abschnitt,
 * die Einblendungen stehen, wo sie stehen. Daraus plant die Prüfung, an welchen Bildern sie misst.
 * Bildgröße und Bildausschnitt gelten hier nur für den ersten Ausschnitt. Gemessen wird je Ausschnitt mit dessen eigenen Werten.
 */
export function montageOverview(props: MontageProps): TalkingHeadProps {
  const [first] = props.clips;
  return {
    videoSrc: null,
    source: first.source,
    durationInFrames: props.durationInFrames,
    segments: props.clips.map(({fromFrame, sourceFromFrame, durationInFrames}) => ({fromFrame, sourceFromFrame, durationInFrames})),
    review: null,
    design: props.design,
    framing: {...first.framing, zooms: []},
    captionPages: props.captionPages,
    lowerThirds: props.lowerThirds,
    textOverlays: props.textOverlays,
    logoFile: props.logoFile,
  };
}
