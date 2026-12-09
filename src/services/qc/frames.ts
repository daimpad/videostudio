import fs from 'node:fs/promises';
import {visibleRect, type FramingState, type Size} from '../../shared/framing';
import {clipLook, imageBox, imageState, isPlainLook, type PlacedEffect, type PlacedImage} from '../../shared/montageEffects';
import {sourceFrameAt} from '../../shared/montageTimeline';
import {run} from '../exec';
import type {ShownSegment} from './picture';

/**
 * Einzelne Bilder des fertigen Videos mit dem vergleichen, was dort zu sehen sein müsste:
 * dem Bild der Arbeitskopie zur selben Zeit, auf denselben Ausschnitt gebracht.
 * Wo beide übereinstimmen, zeigt das Video das richtige Bild. Wo sie sich unterscheiden, liegt etwas darüber.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Messbilder sind verkleinert: Das mittelt das Rauschen der Kompression weg und spart Zeit. */
export const SAMPLE_FACTOR = 0.25;

export function sampleSize(output: Size): Size {
  return {width: Math.round(output.width * SAMPLE_FACTOR), height: Math.round(output.height * SAMPLE_FACTOR)};
}

/**
 * Rechnet eine Fläche des Videos in das verkleinerte Messbild um und schneidet am Bildrand ab.
 * "inner" rundet nach innen (Messfeld: nur Bildpunkte, die sicher dazugehören), "outer" nach außen (Aussparung).
 */
export function sampleRect(rect: Rect, factor: number, mode: 'inner' | 'outer', size: Size): Rect {
  const near = mode === 'inner' ? Math.ceil : Math.floor;
  const far = mode === 'inner' ? Math.floor : Math.ceil;
  const left = Math.min(size.width, Math.max(0, near(rect.x * factor)));
  const top = Math.min(size.height, Math.max(0, near(rect.y * factor)));
  const right = Math.min(size.width, Math.max(left, far((rect.x + rect.width) * factor)));
  const bottom = Math.min(size.height, Math.max(top, far((rect.y + rect.height) * factor)));
  return {x: left, y: top, width: right - left, height: bottom - top};
}

/** Das Bild der Arbeitskopie, das in einem Bild des fertigen Videos zu sehen ist. null hinter dem Ende. */
export function sourceFrameFor(segments: readonly ShownSegment[], frame: number): number | null {
  for (const segment of segments) {
    if (frame >= segment.fromFrame && frame < segment.fromFrame + segment.durationInFrames) {
      return segment.sourceFromFrame + (frame - segment.fromFrame);
    }
  }
  return null;
}

/** Woher ein Abschnitt des fertigen Videos stammt, wenn es aus mehreren Arbeitskopien zusammengesetzt ist (Montage). */
export interface FrameSource extends ShownSegment {
  /** Die Arbeitskopie des Clips. */
  working: string;
  /** Bildgröße dieser Arbeitskopie. */
  source: Size;
  /** Der Bildausschnitt, mit dem dieser Abschnitt gezeigt wird. */
  framing: FramingState;
  /** Die Effekte des Ausschnitts, Zeiten ab seinem Beginn. */
  effects?: readonly PlacedEffect[];
  /** Die Bilder, die über dem Ausschnitt liegen. */
  images?: readonly PlacedImage[];
}

/**
 * Der Abschnitt, aus dem ein Bild des fertigen Videos stammt, und das Bild seiner Arbeitskopie. null hinter dem Ende.
 * Zeitlupe und Standbild zählen wie in der Zeitleiste der Montage.
 */
export function frameSourceFor(sources: readonly FrameSource[], frame: number): {source: FrameSource; sourceFrame: number} | null {
  for (const source of sources) {
    if (frame >= source.fromFrame && frame < source.fromFrame + source.durationInFrames) {
      return {source, sourceFrame: sourceFrameAt(source, frame)};
    }
  }
  return null;
}

/**
 * Verändert an diesem Bild ein Effekt den Ausschnitt? Dann sieht das Video dort absichtlich anders aus als die Arbeitskopie
 * und lässt sich nicht mit ihr vergleichen. Gerechnet wird mit derselben Funktion, nach der die Komposition zeichnet.
 */
export function effectAt(source: Pick<FrameSource, 'fromFrame' | 'effects'>, frame: number, fps: number, format: Size): boolean {
  if (source.effects === undefined || source.effects.length === 0) return false;
  return !isPlainLook(clipLook(source.effects, (frame - source.fromFrame) / fps, format));
}

/** Luft um ein Bild der Schnittliste: Kantenglättung und Rundung beim Verkleinern reichen ein wenig über seine Fläche hinaus. */
const IMAGE_MARGIN = 8;

/**
 * Die Flächen, auf denen an diesem Bild ein Bild der Schnittliste liegt, in Bildpunkten des Formats. Dort muss das Video
 * der Arbeitskopie nicht gleichen. Gilt für Bilder ohne Effekt darunter: Ein Zoom würde mitgezoomte Bilder verschieben,
 * an solchen Stellen wird aber gar nicht verglichen (effectAt).
 */
export function imageAreas(source: Pick<FrameSource, 'fromFrame' | 'images'>, frame: number, fps: number, format: Size): Rect[] {
  const tSec = (frame - source.fromFrame) / fps;
  const areas: Rect[] = [];
  for (const image of source.images ?? []) {
    const state = imageState(image, tSec, format);
    if (state === null) continue;
    const box = imageBox(image, state);
    areas.push({x: box.x - IMAGE_MARGIN, y: box.y - IMAGE_MARGIN, width: box.width + 2 * IMAGE_MARGIN, height: box.height + 2 * IMAGE_MARGIN});
  }
  return areas;
}

/** Der Anteil des fertigen Videos, an dem Effekte das Bild verändern. */
export function effectShare(sources: readonly FrameSource[], fps: number, format: Size): number {
  let total = 0;
  let changed = 0;
  for (const source of sources) {
    total += source.durationInFrames;
    if (source.effects === undefined || source.effects.length === 0) continue;
    for (let frame = source.fromFrame; frame < source.fromFrame + source.durationInFrames; frame++) {
      if (effectAt(source, frame, fps, format)) changed++;
    }
  }
  return total === 0 ? 0 : changed / total;
}

const even = (value: number) => Math.round(value / 2) * 2;

/** Der sichtbare Ausschnitt der Arbeitskopie in ganzen Bildpunkten. Gerade Werte, weil die Farbe nur jede zweite Zeile und Spalte kennt. */
export function sourceCrop(source: Size, output: Size, state: FramingState): Rect {
  const visible = visibleRect(source, output, state);
  const width = Math.min(source.width, Math.max(2, even(visible.width * source.width)));
  const height = Math.min(source.height, Math.max(2, even(visible.height * source.height)));
  return {
    x: Math.min(source.width - width, Math.max(0, even(visible.x * source.width))),
    y: Math.min(source.height - height, Math.max(0, even(visible.y * source.height))),
    width,
    height,
  };
}

/** Ab diesem Unterschied (von 255) gilt ein Bildpunkt als verändert. Darunter liegt, was Kompression und Skalierung ausmachen. */
export const CHANGED_THRESHOLD = 40;

export interface FrameComparison {
  /** Mittlerer Unterschied je Bildpunkt, 0 bis 255. */
  meanDifference: number;
  /** Anteil der Bildpunkte, die sich deutlich unterscheiden. */
  changedShare: number;
  /** Zahl der verglichenen Bildpunkte. */
  pixels: number;
}

const contains = (rect: Rect, x: number, y: number) => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;

/** Haben zwei Flächen einen gemeinsamen Teil? Flächen, die sich nur berühren, überlappen nicht. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * Vergleicht zwei gleich große RGB-Bilder in einem Feld, ohne die ausgesparten Flächen.
 * Je Bildpunkt zählt der Farbkanal mit dem größten Unterschied.
 */
export function compareFrames(actual: Buffer, expected: Buffer, size: Size, region: Rect, exclude: readonly Rect[] = []): FrameComparison {
  let pixels = 0;
  let sum = 0;
  let changed = 0;
  for (let y = region.y; y < region.y + region.height; y++) {
    for (let x = region.x; x < region.x + region.width; x++) {
      if (exclude.some((rect) => contains(rect, x, y))) continue;
      const offset = (y * size.width + x) * 3;
      const difference = Math.max(
        Math.abs(actual[offset] - expected[offset]),
        Math.abs(actual[offset + 1] - expected[offset + 1]),
        Math.abs(actual[offset + 2] - expected[offset + 2]),
      );
      pixels++;
      sum += difference;
      if (difference > CHANGED_THRESHOLD) changed++;
    }
  }
  if (pixels === 0) return {meanDifference: 0, changedShare: 0, pixels: 0};
  return {meanDifference: sum / pixels, changedShare: changed / pixels, pixels};
}

export type Edge = 'links' | 'rechts' | 'oben' | 'unten';

const EDGE_STRIP = 2;
const DARK_BELOW = 16;
const BRIGHT_ABOVE = 48;

function meanBrightness(image: Buffer, size: Size, rect: Rect): number {
  let sum = 0;
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const offset = (y * size.width + x) * 3;
      sum += (image[offset] + image[offset + 1] + image[offset + 2]) / 3;
    }
  }
  return sum / (rect.width * rect.height);
}

/** Ränder, die im fertigen Video schwarz sind, obwohl das Quellbild dort etwas zeigt. */
export function darkEdges(actual: Buffer, expected: Buffer, size: Size): Edge[] {
  const strips: [Edge, Rect][] = [
    ['links', {x: 0, y: 0, width: EDGE_STRIP, height: size.height}],
    ['rechts', {x: size.width - EDGE_STRIP, y: 0, width: EDGE_STRIP, height: size.height}],
    ['oben', {x: 0, y: 0, width: size.width, height: EDGE_STRIP}],
    ['unten', {x: 0, y: size.height - EDGE_STRIP, width: size.width, height: EDGE_STRIP}],
  ];
  return strips
    .filter(([, rect]) => meanBrightness(actual, size, rect) < DARK_BELOW && meanBrightness(expected, size, rect) > BRIGHT_ABOVE)
    .map(([edge]) => edge);
}

export interface GrabRequest {
  file: string;
  /** Nummer des Bildes, gezählt ab 0. */
  frame: number;
  fps: number;
  /** Größe des Messbildes. */
  size: Size;
  /** Ausschnitt in Bildpunkten der Datei, der vorher herausgeschnitten wird. */
  crop?: Rect;
  /** Zwischendatei für die Abtastwerte. Sie wird danach wieder entfernt. */
  tempFile: string;
}

export function buildGrabArgs(request: GrabRequest): string[] {
  // Ein Viertelbild vor dem gesuchten: FFmpeg liefert dann als erstes Bild genau dieses und nicht das davor.
  const seekSec = Math.max(0, (request.frame - 0.25) / request.fps);
  const crop = request.crop ? `crop=${request.crop.width}:${request.crop.height}:${request.crop.x}:${request.crop.y},` : '';
  return [
    '-hide_banner', '-nostdin', '-v', 'error', '-y',
    '-ss', seekSec.toFixed(6),
    '-i', request.file,
    '-an',
    '-frames:v', '1',
    '-vf', `${crop}scale=${request.size.width}:${request.size.height}:flags=area,format=rgb24`,
    '-f', 'rawvideo',
    request.tempFile,
  ];
}

/** Liest ein einzelnes Bild eines Videos verkleinert als RGB-Abtastwerte. Die Datei wird nur gelesen. */
export async function grabFrame(ffmpegPath: string, request: GrabRequest): Promise<Buffer> {
  await run(ffmpegPath, buildGrabArgs(request));
  try {
    const bytes = await fs.readFile(request.tempFile);
    const expected = request.size.width * request.size.height * 3;
    if (bytes.length !== expected) {
      throw new Error(`Bild ${request.frame} ließ sich nicht aus ${request.file} lesen (${bytes.length} statt ${expected} Bytes).`);
    }
    return bytes;
  } finally {
    await fs.rm(request.tempFile, {force: true});
  }
}
