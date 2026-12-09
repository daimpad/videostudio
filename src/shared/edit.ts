import {z} from 'zod';

/**
 * Aufbau von projects/<projekt>/edit.json: alle Gestaltungsentscheidungen zu einem Video.
 * Die Datei beschreibt nur, wie gerendert wird. Arbeitskopie und Original bleiben unberührt.
 * Zeiten sind Sekunden in der Arbeitskopie.
 */

const unit = z.number().min(0).max(1);
/** Vergrößerung über das formatfüllende Bild hinaus. Unter 1 entstünden schwarze Ränder. */
const zoomScale = z.number().min(1).max(4);

export const zoomSchema = z
  .strictObject({
    id: z.string().min(1),
    startSec: z.number().min(0),
    endSec: z.number().positive(),
    scale: zoomScale,
    /** Punkt des Quellbildes, der in die Bildmitte rückt: 0 = links bzw. oben, 1 = rechts bzw. unten. */
    focusX: unit,
    focusY: unit,
    /** Dauer des Hinein- und Herausfahrens. 0 = harter Wechsel. Ohne Angabe gilt der Wert aus design.json. */
    easeSec: z.number().min(0).max(10).optional(),
  })
  .refine((zoom) => zoom.endSec > zoom.startSec, {message: 'Der Zoom muss nach seinem Beginn enden', path: ['endSec']});

export const lowerThirdSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().trim().min(1, 'Die Bauchbinde braucht einen Text'),
  subtitle: z.string(),
  startSec: z.number().min(0),
  durationSec: z.number().positive(),
});

/** Kurzer Text, der für eine Weile über dem Video steht. Aussehen und Bewegung kommen aus der Gestaltung. */
export const textOverlaySchema = z.strictObject({
  id: z.string().min(1),
  text: z.string().trim().min(1, 'Die Texteinblendung braucht einen Text').max(120, 'Höchstens 120 Zeichen'),
  startSec: z.number().min(0),
  durationSec: z.number().positive(),
});

export const framingSchema = z.strictObject({
  scale: zoomScale,
  focusX: unit,
  focusY: unit,
  zooms: z.array(zoomSchema),
});

export const editSchema = z.strictObject({
  version: z.literal(1),
  /** Abweichungen von config/design.json nur für dieses Video, im selben Aufbau. */
  designOverrides: z.record(z.string(), z.unknown()),
  framing: framingSchema,
  captions: z.strictObject({enabled: z.boolean()}),
  lowerThirds: z.array(lowerThirdSchema),
  /** Ältere Dateien kennen das Feld noch nicht und haben dann keine Texteinblendungen. */
  textOverlays: z.array(textOverlaySchema).default([]),
  logo: z.strictObject({enabled: z.boolean()}),
});

export type Zoom = z.infer<typeof zoomSchema>;
export type LowerThird = z.infer<typeof lowerThirdSchema>;
export type TextOverlay = z.infer<typeof textOverlaySchema>;
export type Framing = z.infer<typeof framingSchema>;
export type Edit = z.infer<typeof editSchema>;

/** Vorgabe für ein neues Projekt: volles Bild, Untertitel und Logo an, keine Bauchbinde, keine Texteinblendung. */
export function defaultEdit(): Edit {
  return {
    version: 1,
    designOverrides: {},
    framing: {scale: 1, focusX: 0.5, focusY: 0.5, zooms: []},
    captions: {enabled: true},
    lowerThirds: [],
    textOverlays: [],
    logo: {enabled: true},
  };
}
