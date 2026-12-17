import {z} from 'zod';
import {staysWithinBounds} from './explainerMotion';
import {assetFileName} from './design';

/**
 * Aufbau von config/design-erklaerfilm.json, der Gestaltung der animierten Erklärfilme.
 * Sie steht neben config/design.json, weil Format (1920 x 1080), Grund und Formsprache andere sind.
 * Alle Pixelwerte beziehen sich auf 1920 x 1080. Unbekannte Felder sind Fehler.
 */

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Farbe als #RRGGBB angeben');
const pixels = z.number().min(0).max(400);

export const explainerDesignSchema = z.strictObject({
  version: z.literal(1),
  /** Schriftdateien aus assets/fonts. */
  fonts: z
    .array(
      z.strictObject({
        family: z.string().min(1),
        file: assetFileName,
        weight: z.string().min(1),
        style: z.enum(['normal', 'italic']),
        unicodeRange: z.string().min(1).optional(),
      }),
    )
    .min(1),
  colors: z.strictObject({
    /** Grund des Bildes. Darauf stehen nur Überschriften, Labels und Zeichen. */
    paper: hexColor,
    /** Fläche für jeden Fließtext. */
    surface: hexColor,
    /** Text, Linien, Figuren, Schatten. */
    ink: hexColor,
    /** Signalfarbe: genau eine Stelle im Bild, dazu Marker auf Schlüsselwörtern. */
    signal: hexColor,
  }),
  type: z.strictObject({
    /** Überschriften und Sublines. */
    display: z.string().min(1),
    displayWeight: z.number().int().min(100).max(900),
    /** Text auf weißen Blättern und Untertitel. */
    body: z.string().min(1),
    bodyWeight: z.number().int().min(100).max(900),
    /** Labels in Versalien. */
    label: z.string().min(1),
    labelWeight: z.number().int().min(100).max(900),
    /** Laufweite der Labels in em. */
    labelTracking: z.number().min(0).max(0.5),
  }),
  form: z.strictObject({
    /** Ecken sind immer scharf. */
    radius: z.literal(0),
    /** Durchgezogene Linie: etwas ist getrennt oder verbunden. */
    rule: pixels.min(1),
    /** Gestrichelte Linie: etwas ist nur angedeutet. Gleiche Stärke wie die durchgezogene. */
    ruleDashed: z.strictObject({width: pixels.min(1), dash: pixels.min(1), gap: pixels.min(1)}),
    /** Feine Teile wie Skalen und Teilstriche, dünner als Linien und Konturen. */
    ruleFine: pixels.min(1),
    /** Harter Schatten nach rechts unten, ohne Weichzeichnung. */
    shadowOffset: pixels.min(1),
  }),
  motion: z.strictObject({
    /**
     * Kubische Bézierkurve der Bewegungen (x1, y1, x2, y2). Alle Werte liegen zwischen 0 und 1: Die Videoregel
     * der Serie kennt kein Federn und kein Ausholen.
     */
    easing: z
      .tuple([z.number(), z.number(), z.number(), z.number()])
      .refine(staysWithinBounds, 'Die Bewegungskurve darf nicht federn: alle vier Werte liegen zwischen 0 und 1.'),
    /**
     * Standarddauer eines Auftritts in Sekunden. Eine Bewegung im Film dauert 400 bis 600 ms (VIDEO.md des CI,
     * Abschnitt 6); Text und Grafik erscheinen in 500 ms.
     */
    inSec: z.number().min(0.4, 'Ein Auftritt dauert mindestens 0,4 s.').max(0.6, 'Ein Auftritt dauert höchstens 0,6 s.'),
    /**
     * Dauer einer Kamerafahrt in Sekunden. Sie bewegt das ganze Bild und ist die einzige Ausnahme von 400 bis 600 ms
     * (VIDEO.md des CI, Abschnitt 6, entschieden am 17. 12. 2026): Mit 500 ms legte die Hauskurve 80 % des Weges in
     * den ersten 200 ms zurück, der Wechsel wirkte gehetzt.
     */
    cameraSec: z.literal(1, {error: 'Eine Kamerafahrt dauert 1 s (VIDEO.md des CI, Abschnitt 6).'}),
  }),
  captions: z.strictObject({
    /** Anteil der Bildhöhe am unteren Rand, der für Untertitel frei bleibt. */
    zoneShare: z.number().min(0.05).max(0.4),
    fontSize: pixels.min(12),
  }),
});

export type ExplainerDesign = z.infer<typeof explainerDesignSchema>;

/** Oberkante des Bereichs, der für Untertitel frei bleibt, in Bildpunkten. */
export function captionZoneTop(design: ExplainerDesign, frameHeight: number): number {
  return Math.round(frameHeight * (1 - design.captions.zoneShare));
}
