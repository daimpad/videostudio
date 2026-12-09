import {z} from 'zod';
import type {Size} from './framing';
import {MONTAGE_EFFECT_KINDS, MONTAGE_IMAGE_MOTIONS, type MontageEffect, type MontageImage, type MontageImageMotion} from './montage';

/**
 * Effekte und Bilder einer Montage als reine Rechnung: wann sie in ihrem Ausschnitt gelten und wie das Bild
 * an einem Zeitpunkt aussieht. Die Komposition zeichnet nur, was hier herauskommt, und die Qualitätsprüfung liest
 * an denselben Funktionen ab, an welchen Bildern das Video absichtlich anders aussieht als die Arbeitskopie.
 * Alle Zeiten zählen ab dem Beginn des Ausschnitts im fertigen Video, Längen sind Pixel im fertigen Bild.
 */

/** Kleiner als jeder Abstand zwischen zwei Bildern: gleicht Rundungsfehler an den Rändern eines Zeitfensters aus. */
const EPSILON = 1e-9;

/**
 * Ein Effekt, so wie er gespielt wird: Beginn ab dem Anfang seines Ausschnitts, feste Dauer, nie über dessen Ende hinaus.
 * Die Angaben der einzelnen Effekte stehen nebeneinander, jeder liest nur seine eigenen.
 */
export const placedEffectSchema = z.object({
  id: z.string(),
  kind: z.enum(MONTAGE_EFFECT_KINDS),
  startSec: z.number().nonnegative(),
  durationSec: z.number().positive(),
  fromScale: z.number().optional(),
  toScale: z.number().optional(),
  ease: z.enum(['linear', 'beschleunigt']).optional(),
  originX: z.number().optional(),
  originY: z.number().optional(),
  strength: z.number().optional(),
  opacity: z.number().optional(),
  shiftPx: z.number().optional(),
  saturation: z.number().optional(),
  contrast: z.number().optional(),
  brightness: z.number().optional(),
});
export type PlacedEffect = z.infer<typeof placedEffectSchema>;

/**
 * Legt einen Effekt in seinen Ausschnitt, der `clipSec` lang ist. null, wenn er erst nach dessen Ende beginnt.
 * Ohne eigene Dauer gilt er bis zum Ende des Ausschnitts. Beginn und Ende liegen auf ganzen Bildern, gerundet auf das nächste,
 * wie bei Schnitten und Untertiteln: Ein Blitz von 0,07 s steht bei 30 Bildern pro Sekunde auf zwei Bildern, nicht auf drei.
 * Auch der kürzeste Effekt ist ein Bild lang zu sehen.
 */
export function placeEffect(effect: MontageEffect, clipSec: number, fps: number): PlacedEffect | null {
  if (effect.offsetSec >= clipSec - 0.5 / fps) return null;
  const {clip: _clip, offsetSec, durationSec, ...rest} = effect;
  const toFrame = (sec: number) => Math.round(sec * fps + EPSILON);
  const clipFrames = toFrame(clipSec);
  const startFrame = Math.min(toFrame(offsetSec), clipFrames - 1);
  const endFrame = durationSec === undefined ? clipFrames : Math.min(clipFrames, Math.max(startFrame + 1, toFrame(offsetSec + durationSec)));
  return {...rest, startSec: startFrame / fps, durationSec: (endFrame - startFrame) / fps};
}

/** So viele Stufen hat der Verlauf der Vignette von der Bildmitte bis zur Ecke. */
const VIGNETTE_STEPS = 10;

/**
 * Die Vignette als Verlauf über dem Bild. Sie dunkelt ab wie ein Objektiv: Die Helligkeit fällt mit cos⁴ des Winkels
 * zur Bildmitte, also schon vor dem Rand und zur Ecke hin immer schneller. `strength` ist der Anteil des Lichts,
 * der in den Ecken fehlt (1 = schwarz). So rechnet auch der FFmpeg-Filter `vignette`: Dessen Vorgabe (PI/5)
 * entspricht der Stärke 0,57, `vignette=PI/3.5` der Stärke 0,85.
 */
export function vignetteBackground(strength: number): string {
  const corner = Math.min(1, Math.max(0, strength));
  const angle = Math.acos(Math.pow(1 - corner, 0.25));
  const stops: string[] = [];
  for (let step = 0; step <= VIGNETTE_STEPS; step++) {
    const dark = step === VIGNETTE_STEPS ? corner : 1 - Math.cos((angle * step) / VIGNETTE_STEPS) ** 4;
    stops.push(`rgba(0, 0, 0, ${Number(dark.toFixed(4))}) ${(step * 100) / VIGNETTE_STEPS}%`);
  }
  return `radial-gradient(circle farthest-corner at center, ${stops.join(', ')})`;
}

/** Wie ein Ausschnitt an einem Zeitpunkt aussieht. */
export interface ClipLook {
  /**
   * Vergrößerung über den Bildausschnitt hinaus und Verschiebung in Pixeln: Ein Punkt p des Bildes liegt bei p × scale + translate.
   * Die Vergrößerung ist nie kleiner als 1, das Bild füllt den Rahmen also immer.
   */
  scale: number;
  translateX: number;
  translateY: number;
  grayscale: boolean;
  saturation: number;
  contrast: number;
  brightness: number;
  /** Stärke der Vignette, 0 = keine. */
  vignette: number;
  /** Farbversatz in Pixeln, 0 = keiner. */
  shiftPx: number;
  /** Deckkraft des weißen Blitzes, 0 = keiner. */
  flash: number;
}

export const NEUTRAL_LOOK: ClipLook = {
  scale: 1,
  translateX: 0,
  translateY: 0,
  grayscale: false,
  saturation: 1,
  contrast: 1,
  brightness: 1,
  vignette: 0,
  shiftPx: 0,
  flash: 0,
};

const active = (effect: PlacedEffect, tSec: number) => tSec >= effect.startSec - EPSILON && tSec < effect.startSec + effect.durationSec - EPSILON;

/** Faktor, um den ein Zoom-Effekt das Bild an einem Zeitpunkt vergrößert. */
function zoomFactor(effect: PlacedEffect, tSec: number): number {
  if (effect.kind === 'zoomfahrt') {
    const from = effect.fromScale ?? 1;
    const to = effect.toScale ?? 1;
    const progress = Math.min(1, Math.max(0, (tSec - effect.startSec) / effect.durationSec));
    return from + (to - from) * (effect.ease === 'beschleunigt' ? progress * progress : progress);
  }
  if (effect.kind === 'zoom-schlag' && active(effect, tSec)) {
    const progress = (tSec - effect.startSec) / effect.durationSec;
    // Fällt zuerst schnell und läuft am Ende genau auf 1 aus: kein Sprung, wenn der Schlag vorbei ist.
    return 1 + (effect.strength ?? 0) * Math.exp(-3 * progress) * (1 - progress);
  }
  return 1;
}

/**
 * Das Aussehen eines Ausschnitts zum Zeitpunkt `tSec` nach seinem Beginn. Mehrere Effekte wirken zusammen:
 * Zooms und Farbwerte multiplizieren sich, von Vignette, Farbversatz und Blitz zählt jeweils der stärkste.
 */
export function clipLook(effects: readonly PlacedEffect[], tSec: number, frame: Size): ClipLook {
  const look = {...NEUTRAL_LOOK};
  for (const effect of effects) {
    if (effect.kind === 'zoomfahrt' || effect.kind === 'zoom-schlag') {
      const factor = zoomFactor(effect, tSec);
      if (factor === 1) continue;
      // Der gewählte Punkt bleibt an seiner Stelle: p × s + t wird zu o + f × (p × s + t − o).
      const originX = (effect.originX ?? 0.5) * frame.width;
      const originY = (effect.originY ?? 0.5) * frame.height;
      look.scale *= factor;
      look.translateX = factor * look.translateX + originX * (1 - factor);
      look.translateY = factor * look.translateY + originY * (1 - factor);
      continue;
    }
    if (!active(effect, tSec)) continue;
    if (effect.kind === 'schwarzweiss') look.grayscale = true;
    if (effect.kind === 'farbkraft') {
      look.saturation *= effect.saturation ?? 1;
      look.contrast *= effect.contrast ?? 1;
      look.brightness *= effect.brightness ?? 1;
    }
    if (effect.kind === 'vignette') look.vignette = Math.max(look.vignette, effect.strength ?? 0);
    if (effect.kind === 'farbversatz') look.shiftPx = Math.max(look.shiftPx, effect.shiftPx ?? 0);
    if (effect.kind === 'blitz') look.flash = Math.max(look.flash, effect.opacity ?? 0);
  }
  return look;
}

const differs = (value: number, neutral: number) => Math.abs(value - neutral) > 1e-6;

/** Ändert an diesem Zeitpunkt kein Effekt das Bild? Dann sieht der Ausschnitt aus wie seine Arbeitskopie. */
export function isPlainLook(look: ClipLook): boolean {
  return (
    !differs(look.scale, 1) &&
    !look.grayscale &&
    !differs(look.saturation, 1) &&
    !differs(look.contrast, 1) &&
    !differs(look.brightness, 1) &&
    look.vignette === 0 &&
    look.shiftPx === 0 &&
    look.flash === 0
  );
}

const cssNumber = (value: number) => String(Number(value.toFixed(3)));

/** Der Farbfilter des Browsers für dieses Aussehen. null, wenn die Farben bleiben, wie sie sind. */
export function cssFilter(look: ClipLook): string | null {
  const parts: string[] = [];
  if (look.grayscale) parts.push('grayscale(1)');
  else if (differs(look.saturation, 1)) parts.push(`saturate(${cssNumber(look.saturation)})`);
  if (differs(look.contrast, 1)) parts.push(`contrast(${cssNumber(look.contrast)})`);
  if (differs(look.brightness, 1)) parts.push(`brightness(${cssNumber(look.brightness)})`);
  return parts.length > 0 ? parts.join(' ') : null;
}

/** So lange dauert die Bewegung eines Bildes, wenn die Schnittliste nichts anderes nennt. */
export const IMAGE_MOTION_SEC: Record<MontageImageMotion, number> = {keine: 0, erscheinen: 0.3, fallen: 0.5, 'von-links': 0.75, 'von-rechts': 0.75};

/** Ein Bild, so wie es gezeigt wird: Zeiten ab dem Anfang seines Ausschnitts, Größe und Lage in Pixeln des fertigen Bildes. */
export const placedImageSchema = z.object({
  id: z.string(),
  /** Dateiname im Materialordner der Montage. */
  file: z.string(),
  startSec: z.number().nonnegative(),
  durationSec: z.number().positive(),
  /** Breite und Höhe des Bildes ohne Rand. */
  width: z.number().positive(),
  height: z.number().positive(),
  /** Bildmitte am Ende der Bewegung. */
  centerX: z.number(),
  centerY: z.number(),
  motion: z.enum(MONTAGE_IMAGE_MOTIONS),
  motionSec: z.number().nonnegative(),
  borderPx: z.number().nonnegative(),
  withZoom: z.boolean(),
});
export type PlacedImage = z.infer<typeof placedImageSchema>;

/**
 * Legt ein Bild in seinen Ausschnitt, der `clipSec` lang ist. `picture` ist die Größe der Datei: Aus ihrem Seitenverhältnis
 * folgt die Höhe. null, wenn das Bild erst nach dem Ende des Ausschnitts beginnt.
 */
export function placeImage(image: MontageImage, clipSec: number, fps: number, picture: Size): PlacedImage | null {
  if (image.offsetSec >= clipSec - 0.5 / fps) return null;
  return {
    id: image.id,
    file: image.file,
    startSec: image.offsetSec,
    durationSec: Math.min(image.durationSec ?? Infinity, clipSec - image.offsetSec),
    width: image.width,
    height: (image.width * picture.height) / picture.width,
    centerX: image.centerX,
    centerY: image.centerY,
    motion: image.motion,
    motionSec: image.motion === 'keine' ? 0 : (image.motionSec ?? IMAGE_MOTION_SEC[image.motion]),
    borderPx: image.borderPx,
    withZoom: image.withZoom,
  };
}

/** Wo ein Bild an einem Zeitpunkt steht. */
export interface ImageState {
  centerX: number;
  centerY: number;
  /** Vergrößerung um die Bildmitte. */
  scale: number;
  opacity: number;
}

type MovingImage = Pick<PlacedImage, 'startSec' | 'durationSec' | 'width' | 'height' | 'centerX' | 'centerY' | 'motion' | 'motionSec' | 'borderPx'>;

/** Der Zustand eines Bildes zum Zeitpunkt `tSec` nach dem Beginn seines Ausschnitts. null, wenn es gerade nicht zu sehen ist. */
export function imageState(image: MovingImage, tSec: number, frame: Size): ImageState | null {
  if (tSec < image.startSec - EPSILON || tSec >= image.startSec + image.durationSec - EPSILON) return null;
  const rest: ImageState = {centerX: image.centerX, centerY: image.centerY, scale: 1, opacity: 1};
  const progress = image.motionSec > 0 ? (tSec - image.startSec) / image.motionSec : 1;
  if (image.motion === 'keine' || progress >= 1 - EPSILON) return rest;
  const p = Math.max(0, progress);
  if (image.motion === 'erscheinen') {
    // Springt auf: von 60 % kurz über die eigene Größe hinaus und zurück. Dabei blendet es schnell ein.
    const scale = p < 0.5 ? 0.6 + 0.48 * (p / 0.5) : 1.08 - 0.08 * ((p - 0.5) / 0.5);
    return {...rest, scale, opacity: Math.min(1, p / 0.4)};
  }
  if (image.motion === 'fallen') {
    // Beginnt gerade über dem Rahmen und wird schneller, wie etwas, das fällt.
    const startY = -(image.height / 2 + image.borderPx);
    return {...rest, centerY: startY + (image.centerY - startY) * p * p};
  }
  const outside = image.width / 2 + image.borderPx;
  const startX = image.motion === 'von-links' ? -outside : frame.width + outside;
  return {...rest, centerX: startX + (image.centerX - startX) * p};
}

/** Das Rechteck, das ein Bild mit seinem Rand im fertigen Bild belegt. */
export function imageBox(image: Pick<PlacedImage, 'width' | 'height' | 'borderPx'>, state: ImageState): {x: number; y: number; width: number; height: number} {
  const width = (image.width + 2 * image.borderPx) * state.scale;
  const height = (image.height + 2 * image.borderPx) * state.scale;
  return {x: state.centerX - width / 2, y: state.centerY - height / 2, width, height};
}
