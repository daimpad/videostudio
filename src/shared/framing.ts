/**
 * Bildausschnitt und digitaler Zoom als reine Rechenlogik.
 * "scale 1" heißt immer: Das Quellbild füllt das Zielformat gerade vollständig aus.
 * Kleiner als 1 gibt es nicht, deshalb können keine schwarzen Ränder entstehen.
 */

export interface Size {
  width: number;
  height: number;
}

export interface FramingState {
  scale: number;
  /** Punkt des Quellbildes, der in die Bildmitte rückt: 0 = links bzw. oben, 1 = rechts bzw. unten. */
  focusX: number;
  focusY: number;
}

export interface ZoomSpec extends FramingState {
  startSec: number;
  endSec: number;
  /** Dauer des Hinein- und Herausfahrens. 0 = harter Wechsel. */
  easeSec: number;
}

export interface VideoPlacement {
  /** Größe des Videos, bei der es das Zielformat gerade füllt. */
  coverWidth: number;
  coverHeight: number;
  /** Zusätzliche Vergrößerung, angewendet von der linken oberen Ecke aus. */
  scale: number;
  /** Verschiebung der linken oberen Ecke des vergrößerten Videos, nie größer als 0. */
  left: number;
  top: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const coverFactor = (source: Size, output: Size) => Math.max(output.width / source.width, output.height / source.height);

/** Wohin und wie groß das Video ins Bild gelegt wird. Der Fokuspunkt wird so weit wie möglich zentriert. */
export function videoPlacement(source: Size, output: Size, state: FramingState): VideoPlacement {
  const cover = coverFactor(source, output);
  const coverWidth = source.width * cover;
  const coverHeight = source.height * cover;
  const width = coverWidth * state.scale;
  const height = coverHeight * state.scale;
  return {
    coverWidth,
    coverHeight,
    scale: state.scale,
    left: clamp(output.width / 2 - state.focusX * width, output.width - width, 0),
    top: clamp(output.height / 2 - state.focusY * height, output.height - height, 0),
  };
}

/** Anteil des Quellbildes, der im fertigen Video nicht zu sehen ist (0 bis 1). */
export function croppedFraction(source: Size, output: Size, scale: number): number {
  const factor = coverFactor(source, output) * scale;
  const visibleArea = (output.width / factor) * (output.height / factor);
  return 1 - visibleArea / (source.width * source.height);
}

/** Ab diesem abgeschnittenen Anteil warnt die Oberfläche: Mehr als die Hälfte des Quellbildes ist dann nicht zu sehen. */
export const CROP_WARNING_FRACTION = 0.5;

/** Ein Rechteck im Quellbild, in Anteilen von dessen Breite und Höhe (0 bis 1). */
export interface FractionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Der Teil des Quellbildes, der im fertigen Video zu sehen ist. Die Oberfläche zeichnet ihn als Rahmen über das ganze Bild. */
export function visibleRect(source: Size, output: Size, state: FramingState): FractionRect {
  const placement = videoPlacement(source, output, state);
  const width = placement.coverWidth * placement.scale;
  const height = placement.coverHeight * placement.scale;
  // "+ 0" macht aus -0 eine 0, wenn das Bild genau am Rand liegt.
  return {x: -placement.left / width + 0, y: -placement.top / height + 0, width: output.width / width, height: output.height / height};
}

/**
 * Der Fokuspunkt, bei dem der sichtbare Ausschnitt um die gewünschte Mitte liegt.
 * Die Mitte wird so begrenzt, dass der Ausschnitt im Bild bleibt. Sonst stünden in edit.json Werte, die nichts mehr bewirken.
 */
export function focusForCenter(source: Size, output: Size, scale: number, center: {x: number; y: number}): Pick<FramingState, 'focusX' | 'focusY'> {
  const factor = coverFactor(source, output) * scale;
  const halfWidth = output.width / (source.width * factor) / 2;
  const halfHeight = output.height / (source.height * factor) / 2;
  return {
    focusX: clamp(center.x, Math.min(halfWidth, 0.5), Math.max(1 - halfWidth, 0.5)),
    focusY: clamp(center.y, Math.min(halfHeight, 0.5), Math.max(1 - halfHeight, 0.5)),
  };
}

/** Sanftes Anfahren und Abbremsen. */
const smoothstep = (progress: number) => progress * progress * (3 - 2 * progress);

/** Wie stark ein Zoom zu einem Zeitpunkt wirkt: 0 = gar nicht, 1 = voll. */
function zoomWeight(timeSec: number, zoom: ZoomSpec): number {
  if (timeSec < zoom.startSec || timeSec >= zoom.endSec) return 0;
  const ease = Math.min(zoom.easeSec, (zoom.endSec - zoom.startSec) / 2);
  if (ease <= 0) return 1;
  const sinceStart = timeSec - zoom.startSec;
  const untilEnd = zoom.endSec - timeSec;
  if (sinceStart < ease) return smoothstep(sinceStart / ease);
  if (untilEnd < ease) return smoothstep(untilEnd / ease);
  return 1;
}

/** Ausschnitt zu einem Zeitpunkt: der Grundausschnitt, überblendet mit dem gerade wirkenden Zoom. */
export function framingAt(timeSec: number, base: FramingState, zooms: ZoomSpec[]): FramingState {
  let active: ZoomSpec | null = null;
  let weight = 0;
  for (const zoom of zooms) {
    const candidate = zoomWeight(timeSec, zoom);
    if (candidate > weight) {
      active = zoom;
      weight = candidate;
    }
  }
  if (active === null) return {scale: base.scale, focusX: base.focusX, focusY: base.focusY};
  return {
    // Multiplikativ überblendet: Die Fahrt wirkt dann über die ganze Strecke gleich schnell.
    scale: base.scale ** (1 - weight) * active.scale ** weight,
    focusX: base.focusX + (active.focusX - base.focusX) * weight,
    focusY: base.focusY + (active.focusY - base.focusY) * weight,
  };
}
