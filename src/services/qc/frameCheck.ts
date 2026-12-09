import path from 'node:path';
import {framingAt, type Size} from '../../shared/framing';
import type {TalkingHeadProps} from '../../shared/renderProps';
import {
  compareFrames,
  darkEdges,
  effectAt,
  frameSourceFor,
  grabFrame,
  imageAreas,
  overlaps,
  sampleRect,
  sampleSize,
  sourceCrop,
  sourceFrameFor,
  SAMPLE_FACTOR,
  type Edge,
  type FrameComparison,
  type FrameSource,
  type Rect,
} from './frames';
import {overlayAreas, planControlFrames, planOverlayProbes, type OverlayProbe} from './overlays';

/**
 * Entnimmt dem fertigen Video einzelne Bilder und vergleicht sie mit dem Bild der Arbeitskopie zur selben Zeit.
 * Daraus ergeben sich zwei Aussagen: Stehen die Einblendungen dort, wo sie geplant sind? Und zeigt das Video
 * überall sonst das richtige Bild im richtigen Ausschnitt?
 */

export interface ProbeMeasurement {
  kind: OverlayProbe['kind'];
  label: string;
  /** Anteil der Bildpunkte im Messfeld, die sich vom Quellvideo unterscheiden. */
  changedShare: number;
  present: boolean;
}

export interface FrameMeasurement {
  /** Bild im fertigen Video. */
  frame: number;
  timeSec: number;
  /** Das Bild der Arbeitskopie, das dort zu sehen sein muss. */
  sourceFrame: number;
  /** Vergleich mit dem Quellvideo außerhalb aller Einblendungen. */
  background: FrameComparison;
  darkEdges: Edge[];
  probes: ProbeMeasurement[];
}

export interface FrameCheckRequest {
  ffmpeg: string;
  /** Das fertige Video. */
  output: string;
  /** Die Arbeitskopie des Projekts. */
  working: string;
  /** Die Angaben, mit denen das Video gerendert wurde. Bei einer Montage ihre Übersicht (montageOverview). */
  props: TalkingHeadProps;
  /**
   * Nur bei einer Montage: woher jeder Abschnitt stammt. Verglichen wird dann mit der Arbeitskopie und dem Bildausschnitt
   * des jeweiligen Clips statt mit `working` und dem Ausschnitt aus `props`. Zeitlupe und Standbild zählen mit,
   * unter einem Bild der Schnittliste wird nicht verglichen, an einem Bild mit Effekt gar nicht.
   */
  clips?: readonly FrameSource[];
  fps: number;
  /** Bildgröße, auf die sich die Gestaltung bezieht (1080 × 1920), unabhängig von der Größe der Datei. */
  format: Size;
  /** Ordner für Zwischendateien, der Aufrufer räumt ihn weg. */
  tempDir: string;
  /** Zahl der gleichmäßig verteilten Kontrollbilder. */
  controlFrames: number;
  /** So viele Untertitel werden höchstens geprüft. */
  maxCaptionPages: number;
  onProgress?: (percent: number) => void;
}

/** So viele Bilder werden gleichzeitig gelesen. Jedes Lesen ist ein eigener FFmpeg-Lauf. */
const PARALLEL = 3;

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
const rounded = (comparison: FrameComparison): FrameComparison => ({
  meanDifference: Math.round(comparison.meanDifference * 100) / 100,
  changedShare: round4(comparison.changedShare),
  pixels: comparison.pixels,
});

export interface FrameCheckResult {
  /** Die Bilder, die mit dem Quellvideo verglichen wurden. */
  frames: FrameMeasurement[];
  /** So viele geplante Bilder blieben aus, weil dort ein Effekt das Bild absichtlich verändert (Montage). */
  effectFrames: number;
  /** So viele Einblendungen ließen sich nicht prüfen: Sie liegen an einem solchen Bild oder unter einem Bild der Schnittliste. */
  unverifiableProbes: number;
}

export async function measureFrames(request: FrameCheckRequest): Promise<FrameCheckResult> {
  const {props, fps, format} = request;
  const size = sampleSize(format);
  const whole = {x: 0, y: 0, width: size.width, height: size.height};
  const probes = planOverlayProbes(props, fps, format, {maxCaptionPages: request.maxCaptionPages});
  const frames = [...new Set([...planControlFrames(props, request.controlFrames), ...probes.map((probe) => probe.frame)])].sort((a, b) => a - b);

  interface Origin {
    working: string;
    sourceFrame: number;
    crop: Rect;
    /** Ein Effekt verändert das Bild: Es gibt nichts, womit sich vergleichen ließe. */
    effect: boolean;
    /** Flächen, auf denen ein Bild der Schnittliste liegt. */
    images: Rect[];
  }

  /** Welches Bild welcher Arbeitskopie in welchem Ausschnitt an dieser Stelle zu sehen sein muss. */
  const originOf = (frame: number): Origin | null => {
    if (request.clips !== undefined) {
      const origin = frameSourceFor(request.clips, frame);
      if (origin === null) return null;
      return {
        working: origin.source.working,
        sourceFrame: origin.sourceFrame,
        crop: sourceCrop(origin.source.source, format, origin.source.framing),
        effect: effectAt(origin.source, frame, fps, format),
        images: imageAreas(origin.source, frame, fps, format),
      };
    }
    const sourceFrame = sourceFrameFor(props.segments, frame);
    if (sourceFrame === null) return null;
    return {
      working: request.working,
      sourceFrame,
      crop: sourceCrop(props.source, format, framingAt(frame / fps, props.framing, props.framing.zooms)),
      effect: false,
      images: [],
    };
  };

  let effectFrames = 0;
  let unverifiableProbes = 0;

  const measureOne = async (frame: number): Promise<FrameMeasurement | null> => {
    const origin = originOf(frame);
    if (origin === null) return null;
    const planned = probes.filter((probe) => probe.frame === frame);
    if (origin.effect) {
      effectFrames++;
      unverifiableProbes += planned.length;
      return null;
    }
    const {sourceFrame, crop} = origin;
    // Beide Aufrufe zu Ende laufen lassen, auch wenn einer scheitert: Sonst liest der andere noch, während der Aufrufer aufräumt.
    const [actualRead, expectedRead] = await Promise.allSettled([
      grabFrame(request.ffmpeg, {file: request.output, frame, fps, size, tempFile: path.join(request.tempDir, `bild-${frame}.rgb`)}),
      grabFrame(request.ffmpeg, {file: origin.working, frame: sourceFrame, fps, size, crop, tempFile: path.join(request.tempDir, `quelle-${frame}.rgb`)}),
    ]);
    if (actualRead.status === 'rejected') throw actualRead.reason;
    if (expectedRead.status === 'rejected') throw expectedRead.reason;
    const actual = actualRead.value;
    const expected = expectedRead.value;
    const exclude = [...overlayAreas(props, frame, fps, format), ...origin.images].map((area) => sampleRect(area, SAMPLE_FACTOR, 'outer', size));
    // Unter einem Bild der Schnittliste unterscheidet sich das Video ohnehin vom Quellvideo: Das beweist keine Einblendung.
    const verifiable = planned.filter((probe) => !origin.images.some((area) => overlaps(area, probe.rect)));
    unverifiableProbes += planned.length - verifiable.length;
    return {
      frame,
      timeSec: Math.round((frame / fps) * 1000) / 1000,
      sourceFrame,
      background: rounded(compareFrames(actual, expected, size, whole, exclude)),
      darkEdges: darkEdges(actual, expected, size),
      probes: verifiable.map((probe) => {
        const changedShare = round4(compareFrames(actual, expected, size, sampleRect(probe.rect, SAMPLE_FACTOR, 'inner', size)).changedShare);
        return {kind: probe.kind, label: probe.label, changedShare, present: changedShare >= probe.minChangedShare};
      }),
    };
  };

  const results: (FrameMeasurement | null)[] = new Array(frames.length).fill(null);
  const failures: unknown[] = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    // Nach dem ersten Fehler beginnt kein neues Bild mehr. Was schon läuft, läuft zu Ende.
    while (next < frames.length && failures.length === 0) {
      const index = next++;
      try {
        results[index] = await measureOne(frames[index]);
      } catch (error) {
        failures.push(error);
      }
      request.onProgress?.(Math.round((++done / frames.length) * 100));
    }
  };
  await Promise.all(Array.from({length: Math.min(PARALLEL, frames.length)}, worker));
  if (failures.length > 0) throw failures[0];
  return {frames: results.filter((result): result is FrameMeasurement => result !== null), effectFrames, unverifiableProbes};
}
