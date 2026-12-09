import {z} from 'zod';
import {buildCaptionPages} from './captions';
import type {ResolvedCuts} from './cutplan';
import {designSchema, resolveDesign, type Design} from './design';
import type {Edit} from './edit';
import type {MediaInfo} from './media';
import {buildTimeline, mapTime, mapTimeClamped, remapTranscript, type Timeline} from './timeline';
import type {Sentence, Transcript, Word} from './transcript';

/**
 * Die Angaben, aus denen die Komposition TalkingHead ein Bild berechnet.
 * Alles ist hier fertig aufgelöst: Die Komposition liest keine Dateien und trifft keine Entscheidungen.
 * Vorschau und Export bekommen dieselben Angaben und zeigen deshalb dasselbe.
 */

const unit = z.number().min(0).max(1);

const captionWordSchema = z.object({text: z.string(), startSec: z.number(), endSec: z.number()});

export const captionPageSchema = z.object({
  index: z.number().int().nonnegative(),
  startSec: z.number().nonnegative(),
  endSec: z.number().nonnegative(),
  lines: z.array(z.array(captionWordSchema)),
  scale: z.number().positive().max(1),
  /** Eigene Farbe des ganzen Untertitels (Schlagzeilen-Stil einer Montage). */
  color: z.string().optional(),
});

export const talkingHeadPropsSchema = z.object({
  /** Adresse der Arbeitskopie oder null für die reine Gestaltungsvorschau ohne Video. */
  videoSrc: z.string().nullable(),
  /** Bildgröße der Arbeitskopie. */
  source: z.object({width: z.number().int().positive(), height: z.number().int().positive()}),
  /** Länge des fertigen Videos, nach Abzug der Schnitte. */
  durationInFrames: z.number().int().positive(),
  /** Die Abschnitte der Arbeitskopie, die gezeigt werden, in ihrer Reihenfolge. Ohne Schnitt ist es einer. */
  segments: z
    .array(
      z.object({
        fromFrame: z.number().int().nonnegative(),
        sourceFromFrame: z.number().int().nonnegative(),
        durationInFrames: z.number().int().positive(),
      }),
    )
    .min(1),
  /** Kennzeichnung der Schnittvorschau im Bild. null bei jedem anderen Lauf. */
  review: z
    .object({
      label: z.string(),
      cuts: z.array(
        z.object({
          /** Bild im fertigen Video, an dem der Schnitt liegt. */
          atFrame: z.number().int().nonnegative(),
          /** Nummern der Vorschläge, aus denen der Schnitt entstand. */
          ids: z.array(z.string()),
          removedFrames: z.number().int().positive(),
        }),
      ),
    })
    .nullable(),
  design: designSchema,
  framing: z.object({
    scale: z.number().min(1),
    focusX: unit,
    focusY: unit,
    zooms: z.array(
      z.object({
        startSec: z.number().nonnegative(),
        endSec: z.number().positive(),
        scale: z.number().min(1),
        focusX: unit,
        focusY: unit,
        easeSec: z.number().nonnegative(),
      }),
    ),
  }),
  captionPages: z.array(captionPageSchema),
  lowerThirds: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      subtitle: z.string(),
      startSec: z.number().nonnegative(),
      durationSec: z.number().positive(),
    }),
  ),
  /** Ältere gespeicherte Angaben kennen das Feld noch nicht. */
  textOverlays: z
    .array(z.object({id: z.string(), text: z.string(), startSec: z.number().nonnegative(), durationSec: z.number().positive()}))
    .default([]),
  /** Datei aus assets/logos oder null für kein Logo. */
  logoFile: z.string().nullable(),
});

export type TalkingHeadProps = z.infer<typeof talkingHeadPropsSchema>;

export interface RenderPropsInput {
  /** Frisch ausgelesene Angaben zur Arbeitskopie. */
  working: MediaInfo;
  transcript: Transcript | null;
  /** Zentrale Gestaltung aus config/design.json, noch ohne die Abweichungen des Projekts. */
  design: Design;
  edit: Edit;
  videoSrc: string;
  fps: number;
  /** Die Schnitte, die dieser Lauf anwenden darf (siehe resolveCuts). Ohne Angabe bleibt das Video ungeschnitten. */
  cuts?: Pick<ResolvedCuts, 'cuts' | 'review'>;
}

export interface RenderPropsResult {
  props: TalkingHeadProps;
  /** Hinweise für den Nutzer, etwa auf Einblendungen, die nicht ins Video passen. */
  warnings: string[];
  /** Welche Abschnitte der Arbeitskopie stehen bleiben und wo die Schnitte liegen. */
  timeline: Timeline;
  /** Wörter und Sätze mit den Zeiten des fertigen Videos, für die Untertiteldatei. null ohne Transkript. */
  transcript: {words: Word[]; sentences: Sentence[]} | null;
}

/** Schriftzug der Schnittvorschau. Er steht im Bild, damit ein nicht freigegebener Schnitt nie für fertig gehalten wird. */
export const REVIEW_LABEL = 'SCHNITTVORSCHAU · nicht freigegeben';

/**
 * Länge der Arbeitskopie in Bildern. Maßgeblich ist die Bildspur:
 * Läuft der Ton etwas länger, gäbe es sonst am Ende Bilder ohne Video.
 */
export function sourceFrameCount(working: MediaInfo, fps: number): number {
  const videoDurationSec = working.video?.durationSec ?? working.durationSec;
  return Math.max(1, Math.floor(videoDurationSec * fps + 1e-3));
}

export function buildRenderProps(input: RenderPropsInput): RenderPropsResult {
  const {working, transcript, edit, videoSrc, fps} = input;
  const video = working.video;
  if (!video) {
    throw new Error('Die Arbeitskopie hat keine Bildspur.');
  }
  const warnings: string[] = [];
  const design = resolveDesign(input.design, edit.designOverrides);

  // Alle Zeiten aus Transkript und edit.json gelten für die Arbeitskopie. Die Zeitleiste rechnet sie ins fertige Video um.
  const timeline = buildTimeline(sourceFrameCount(working, fps), fps, input.cuts?.cuts ?? []);
  const sourceEndSec = timeline.sourceDurationInFrames / fps;
  const frameSec = 1 / fps;
  const isCut = timeline.cuts.length > 0;

  const spoken = transcript === null ? null : isCut ? remapTranscript(transcript.words, transcript.sentences, timeline) : {words: transcript.words, sentences: transcript.sentences};

  let captionPages: TalkingHeadProps['captionPages'] = [];
  if (edit.captions.enabled) {
    if (spoken) {
      captionPages = buildCaptionPages(spoken.words, spoken.sentences, {
        maxCharsPerLine: design.captions.maxCharsPerLine,
        maxLines: design.captions.maxLines,
        maxPauseSec: design.captions.maxPauseSec,
        lingerSec: design.captions.lingerSec,
        uppercase: design.captions.uppercase,
      });
    } else {
      warnings.push('Keine Untertitel: Das Projekt ist noch nicht transkribiert.');
    }
  }

  /** Rechnet eine Einblendung mit Beginn und Dauer ins fertige Video um. Fällt sie weg, steht dazu ein Hinweis in `warnings`. */
  const placed = <T extends {id: string; startSec: number; durationSec: number}>(items: T[], label: string): T[] => {
    const result: T[] = [];
    for (const item of items) {
      if (item.startSec >= sourceEndSec) {
        warnings.push(`${label} "${item.id}" beginnt erst nach dem Ende des Videos und entfällt.`);
        continue;
      }
      const startSec = mapTimeClamped(timeline, item.startSec);
      const durationSec = mapTimeClamped(timeline, item.startSec + item.durationSec) - startSec;
      if (durationSec < frameSec - 1e-9) {
        warnings.push(`${label} "${item.id}" liegt ganz in einem entfernten Abschnitt und entfällt.`);
        continue;
      }
      if (mapTime(timeline, item.startSec) === null) {
        warnings.push(`Der Anfang von ${label} "${item.id}" liegt in einem entfernten Abschnitt. Sie beginnt deshalb direkt am Schnitt.`);
      }
      result.push({...item, startSec, durationSec});
    }
    return result;
  };
  const lowerThirds: TalkingHeadProps['lowerThirds'] = placed(edit.lowerThirds, 'Bauchbinde');
  const textOverlays: TalkingHeadProps['textOverlays'] = placed(edit.textOverlays, 'Texteinblendung');

  const zooms: TalkingHeadProps['framing']['zooms'] = [];
  for (const zoom of edit.framing.zooms) {
    if (zoom.startSec >= sourceEndSec) {
      warnings.push(`Zoom "${zoom.id}" beginnt erst nach dem Ende des Videos und entfällt.`);
      continue;
    }
    const startSec = mapTimeClamped(timeline, zoom.startSec);
    const endSec = mapTimeClamped(timeline, zoom.endSec);
    if (isCut && endSec - startSec < frameSec - 1e-9) {
      warnings.push(`Zoom "${zoom.id}" liegt ganz in einem entfernten Abschnitt und entfällt.`);
      continue;
    }
    zooms.push({
      startSec,
      // Ohne Schnitt bleibt das Ende, wie es in edit.json steht, auch wenn es hinter dem Videoende liegt.
      endSec: isCut ? endSec : zoom.endSec,
      scale: zoom.scale,
      focusX: zoom.focusX,
      focusY: zoom.focusY,
      easeSec: zoom.easeSec ?? design.zoom.easeSec,
    });
  }

  const review: TalkingHeadProps['review'] = input.cuts?.review
    ? {label: REVIEW_LABEL, cuts: timeline.cuts.map((cut) => ({atFrame: cut.atFrame, ids: cut.ids, removedFrames: cut.durationInFrames}))}
    : null;

  return {
    props: {
      videoSrc,
      source: {width: video.displayWidth, height: video.displayHeight},
      durationInFrames: timeline.durationInFrames,
      segments: timeline.segments,
      review,
      design,
      framing: {scale: edit.framing.scale, focusX: edit.framing.focusX, focusY: edit.framing.focusY, zooms},
      captionPages,
      lowerThirds,
      textOverlays,
      logoFile: edit.logo.enabled ? design.logo.file : null,
    },
    warnings,
    timeline,
    transcript: spoken,
  };
}
