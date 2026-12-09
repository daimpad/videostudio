import {z} from 'zod';
import {formatIssues} from './validation';

/**
 * Aufbau von config/design.json, dem zentralen Gestaltungssystem.
 * Alle Pixelwerte beziehen sich auf das Ausgabeformat 1080 x 1920.
 * Unbekannte Felder sind Fehler, damit Tippfehler nicht stillschweigend wirkungslos bleiben.
 */

const hexColor = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'Farbe als #RRGGBB oder #RRGGBBAA angeben');
const pixels = z.number().min(0).max(2000);
const fontWeight = z.number().int().min(100).max(900);
const seconds = z.number().min(0).max(10);

/** Reiner Dateiname ohne Ordneranteil. Die Datei liegt in einem festen Unterordner von assets/. */
export const assetFileName = z
  .string()
  .min(1)
  .regex(/^[^\\/:*?"<>|]+$/, 'Nur ein Dateiname, kein Pfad')
  .refine((name) => !name.startsWith('.'), 'Dateiname darf nicht mit einem Punkt beginnen');

export const cornerSchema = z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']);

const textOverlayDesignSchema = z.strictObject({
  fontFamily: z.string().min(1),
  fontWeight,
  fontSize: pixels.min(8),
  lineHeight: z.number().min(0.8).max(2),
  /** Senkrechte Mitte der Einblendung, 0 = oben, 1 = unten. */
  positionY: z.number().min(0).max(1),
  maxWidth: pixels.min(100),
  /** Fläche hinter dem Text: Farbe der Bauchbinde, Akzentfarbe oder keine. Ohne Fläche bekommt der Text die Kontur der Untertitel. */
  background: z.enum(['panel', 'accent', 'none']),
  paddingX: pixels,
  paddingY: pixels,
  cornerRadius: pixels,
  animation: z.enum(['pop', 'fade', 'slide', 'none']),
  inSec: seconds,
  outSec: seconds,
});

/** Gilt für Gestaltungsdateien, die Texteinblendungen noch nicht kennen. */
export const DEFAULT_TEXT_OVERLAY: z.infer<typeof textOverlayDesignSchema> = {
  fontFamily: 'Inter',
  fontWeight: 800,
  fontSize: 56,
  lineHeight: 1.15,
  positionY: 0.2,
  maxWidth: 880,
  background: 'panel',
  paddingX: 30,
  paddingY: 16,
  cornerRadius: 10,
  animation: 'pop',
  inSec: 0.3,
  outSec: 0.25,
};

export const designSchema = z.strictObject({
  version: z.literal(1),
  /** Schriftdateien aus assets/fonts. Schriften, die hier fehlen, müssen auf dem Rechner installiert sein. */
  fonts: z.array(
    z.strictObject({
      family: z.string().min(1),
      file: assetFileName,
      /** Ein Wert wie "700" oder bei variablen Schriften ein Bereich wie "100 900". */
      weight: z.string().min(1),
      style: z.enum(['normal', 'italic']),
      unicodeRange: z.string().min(1).optional(),
    }),
  ),
  colors: z.strictObject({
    /** Untertitel und helle Schrift auf dem Video. */
    text: hexColor,
    /** Akzent: hervorgehobenes Wort, Balken der Bauchbinde. */
    accent: hexColor,
    /** Schrift auf Akzentflächen. */
    accentText: hexColor,
    /** Fläche der Bauchbinde. */
    panel: hexColor,
    panelText: hexColor,
    /** Kontur und Schatten der Untertitel. */
    outline: hexColor,
  }),
  /** Ränder, in denen Plattformen eigene Bedienelemente einblenden. Texte und Logo bleiben innerhalb. */
  safeArea: z.strictObject({top: pixels, bottom: pixels, left: pixels, right: pixels}),
  captions: z.strictObject({
    fontFamily: z.string().min(1),
    fontWeight,
    fontSize: pixels.min(8),
    lineHeight: z.number().min(0.8).max(2),
    uppercase: z.boolean(),
    maxCharsPerLine: z.number().int().min(6).max(60),
    maxLines: z.number().int().min(1).max(3),
    /** Senkrechte Mitte des Untertitelblocks, 0 = oben, 1 = unten. */
    positionY: z.number().min(0).max(1),
    /** Sichtbare Breite der Kontur um die Buchstaben. 0 = keine Kontur. */
    outlineWidth: pixels,
    shadow: z.boolean(),
    /** Wie das gerade gesprochene Wort hervorgehoben wird. */
    highlight: z.enum(['color', 'box', 'none']),
    animation: z.enum(['pop', 'fade', 'none']),
    /** So lange bleibt ein Untertitel nach seinem letzten Wort stehen, falls nicht vorher der nächste beginnt. */
    lingerSec: seconds,
    /** Eine längere Sprechpause beginnt immer einen neuen Untertitel. */
    maxPauseSec: z.number().min(0.1).max(10),
  }),
  lowerThird: z.strictObject({
    fontFamily: z.string().min(1),
    titleWeight: fontWeight,
    titleSize: pixels.min(8),
    subtitleWeight: fontWeight,
    subtitleSize: pixels.min(8),
    position: cornerSchema,
    animation: z.enum(['slide', 'wipe', 'fade', 'none']),
    inSec: seconds,
    outSec: seconds,
    barWidth: pixels,
    paddingX: pixels,
    paddingY: pixels,
    cornerRadius: pixels,
    maxWidth: pixels.min(100),
  }),
  /** Frei gesetzte Texte über dem Video (edit.json: textOverlays). */
  textOverlay: textOverlayDesignSchema.default(DEFAULT_TEXT_OVERLAY),
  logo: z.strictObject({
    /** Datei aus assets/logos oder null für kein Logo. */
    file: assetFileName.nullable(),
    position: cornerSchema,
    width: pixels.min(10),
    opacity: z.number().min(0).max(1),
    animation: z.enum(['fade', 'none']),
    inSec: seconds,
  }),
  zoom: z.strictObject({
    /** Übergangszeit eines Zooms, wenn der Zoom selbst keine nennt. 0 bedeutet harter Wechsel. */
    easeSec: seconds,
  }),
});

export type Design = z.infer<typeof designSchema>;
export type Corner = z.infer<typeof cornerSchema>;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function mergeDeep(base: unknown, overrides: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(overrides)) return overrides;
  const merged: Record<string, unknown> = {...base};
  for (const [key, value] of Object.entries(overrides)) {
    merged[key] = mergeDeep(base[key], value);
  }
  return merged;
}

/**
 * Legt die Abweichungen eines Projekts über die zentrale Gestaltung.
 * Objekte werden Feld für Feld zusammengeführt, Listen und Einzelwerte ersetzt.
 */
export function resolveDesign(base: Design, overrides: Record<string, unknown>): Design {
  const result = designSchema.safeParse(mergeDeep(base, overrides));
  if (!result.success) {
    throw new Error(`Die Gestaltungsabweichungen des Projekts sind ungültig:\n${formatIssues(result.error)}`);
  }
  return result.data;
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Setzt einen Wert der Gestaltung als Abweichung eines Projekts, zum Beispiel ['captions', 'fontSize'].
 * Entspricht der Wert wieder der zentralen Gestaltung, entfällt die Abweichung, damit das Projekt späteren
 * Änderungen an der Vorgabe folgt. Die übergebenen Abweichungen bleiben unverändert.
 */
export function withDesignOverride(
  overrides: Record<string, unknown>,
  base: unknown,
  path: readonly string[],
  value: unknown,
): Record<string, unknown> {
  const [key, ...rest] = path;
  const baseValue = isPlainObject(base) ? base[key] : undefined;
  const result: Record<string, unknown> = {...overrides};
  if (rest.length === 0) {
    if (sameValue(value, baseValue)) delete result[key];
    else result[key] = value;
    return result;
  }
  const current = overrides[key];
  const nested = withDesignOverride(isPlainObject(current) ? current : {}, baseValue, rest, value);
  if (Object.keys(nested).length === 0) delete result[key];
  else result[key] = nested;
  return result;
}

/** CSS-Angabe für eine Schriftfamilie mit Ausweichschriften, die auf Windows immer vorhanden sind. */
export function fontStack(family: string): string {
  return `"${family}", "Segoe UI", Arial, sans-serif`;
}
