import {pageAtFrame, pageFrames} from '../../shared/captions';
import type {Design} from '../../shared/design';
import type {Size} from '../../shared/framing';
import type {TalkingHeadProps} from '../../shared/renderProps';
import type {Rect} from './frames';

/**
 * Wo und wann die Einblendungen im fertigen Video stehen müssen. Reine Rechenlogik aus den Angaben,
 * mit denen gerendert wurde, und derselben Geometrie wie in src/components.
 *
 * Es gibt zwei Arten von Flächen. Das Messfeld liegt sicher innerhalb der Einblendung, auch wenn der Text kürzer
 * ausfällt als geschätzt: Dort muss sich das Bild vom Quellvideo unterscheiden. Die Aussparung ist großzügig und
 * deckt die Einblendung samt Bewegung ab: Überall außerhalb muss das Bild dem Quellvideo gleichen.
 */

export type {Rect};

export interface OverlayProbe {
  kind: 'untertitel' | 'bauchbinde' | 'text' | 'logo';
  /** Bezeichnung im Bericht. */
  label: string;
  /** Bild des fertigen Videos, an dem gemessen wird. */
  frame: number;
  /** Messfeld in Bildpunkten des fertigen Videos. */
  rect: Rect;
  /** Ab diesem Anteil veränderter Bildpunkte gilt die Einblendung als vorhanden. */
  minChangedShare: number;
}

/** Mittlere Breite eines Buchstabens im Verhältnis zur Schriftgröße. Bewusst knapp, damit das Messfeld im Text bleibt. */
const GLYPH_WIDTH = 0.42;
/** Für die Breite von Flächen mit Hintergrund: etwas mehr, aber immer noch unter der wirklichen Breite fetter Schrift. */
const PANEL_GLYPH_WIDTH = 0.5;
/** Schrift und Flächen verändern deutlich mehr als diesen Anteil. Rauschen der Kompression liegt weit darunter. */
const MIN_CHANGED_SHARE = 0.05;
/** Ein Logo kann schmal oder teilweise durchsichtig sein. */
const MIN_CHANGED_SHARE_LOGO = 0.02;
const LABEL_CHARS = 40;

const quoted = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return `„${flat.length > LABEL_CHARS ? `${flat.slice(0, LABEL_CHARS - 1)}…` : flat}“`;
};

function clampRect(rect: Rect, output: Size): Rect {
  const x = Math.min(output.width, Math.max(0, rect.x));
  const y = Math.min(output.height, Math.max(0, rect.y));
  return {x, y, width: Math.min(output.width, rect.x + rect.width) - x, height: Math.min(output.height, rect.y + rect.height) - y};
}

/** Lässt an jedem Rand einen Anteil weg. */
function shrink(rect: Rect, share: number): Rect {
  return {x: rect.x + rect.width * share, y: rect.y + rect.height * share, width: rect.width * (1 - 2 * share), height: rect.height * (1 - 2 * share)};
}

const safeWidth = (design: Design, output: Size) => output.width - design.safeArea.left - design.safeArea.right;
const safeCenterX = (design: Design, output: Size) => design.safeArea.left + safeWidth(design, output) / 2;

/** Zeitraum einer Einblendung in Bildern, gerundet wie in der Komposition. */
function span(startSec: number, durationSec: number, fps: number): {from: number; frames: number} {
  const from = Math.round(startSec * fps);
  return {from, frames: Math.max(1, Math.round((startSec + durationSec) * fps) - from)};
}

/** Ein Bild, in dem die Einblendung vollständig steht: zwischen Ein- und Ausblenden, sonst in der Mitte. */
function steadyFrame(from: number, frames: number, inSec: number, outSec: number, fps: number): number {
  const low = from + Math.ceil(inSec * fps) + 1;
  const high = from + frames - Math.ceil(outSec * fps) - 2;
  return low <= high ? Math.floor((low + high) / 2) : from + Math.floor(frames / 2);
}

type Page = TalkingHeadProps['captionPages'][number];
const lineChars = (line: Page['lines'][number]) => line.reduce((sum, word) => sum + word.text.length, 0) + Math.max(0, line.length - 1);

function captionProbeRect(page: Page, design: Design, output: Size): Rect {
  const fontSize = design.captions.fontSize * page.scale;
  const longest = Math.max(...page.lines.map(lineChars));
  const width = Math.min(safeWidth(design, output), Math.max(fontSize, longest * fontSize * GLYPH_WIDTH));
  const height = page.lines.length * fontSize * design.captions.lineHeight * 0.8;
  return {x: safeCenterX(design, output) - width / 2, y: design.captions.positionY * output.height - height / 2, width, height};
}

/** Der Streifen, in dem Untertitel stehen können, mit Luft für Kontur, Schatten und das Aufspringen. */
function captionArea(design: Design, output: Size): Rect {
  const height = design.captions.maxLines * design.captions.fontSize * design.captions.lineHeight * 1.35 + 40;
  return clampRect({x: 0, y: design.captions.positionY * output.height - height / 2, width: output.width, height}, output);
}

type LowerThird = TalkingHeadProps['lowerThirds'][number];

/** Die Fläche der Bauchbinde, wenn jeder Text in eine Zeile passt. Bei Umbruch wird sie höher, nie schmaler oder niedriger. */
function lowerThirdBox(item: LowerThird, design: Design, output: Size): Rect {
  const {lowerThird, safeArea} = design;
  const maxWidth = Math.min(lowerThird.maxWidth, safeWidth(design, output));
  const hasSubtitle = item.subtitle.trim() !== '';
  const textWidth = Math.max(item.title.length * lowerThird.titleSize, hasSubtitle ? item.subtitle.length * lowerThird.subtitleSize : 0) * PANEL_GLYPH_WIDTH;
  const width = Math.min(maxWidth, lowerThird.barWidth + 2 * lowerThird.paddingX + textWidth);
  const height = 2 * lowerThird.paddingY + lowerThird.titleSize * 1.2 + (hasSubtitle ? lowerThird.subtitleSize * 1.3 : 0);
  return {
    x: lowerThird.position.endsWith('right') ? output.width - safeArea.right - width : safeArea.left,
    y: lowerThird.position.startsWith('top') ? safeArea.top : output.height - safeArea.bottom - height,
    width,
    height,
  };
}

function lowerThirdArea(item: LowerThird, design: Design, output: Size): Rect {
  const box = lowerThirdBox(item, design, output);
  // Über die ganze Breite, weil die Bauchbinde hereinfährt, und mit Platz für umbrochene Zeilen nach oben wie unten.
  return clampRect({x: 0, y: box.y - box.height - 20, width: output.width, height: box.height * 3 + 40}, output);
}

type TextOverlay = TalkingHeadProps['textOverlays'][number];

function textOverlayProbeRect(item: TextOverlay, design: Design, output: Size): Rect {
  const {textOverlay} = design;
  const hasPanel = textOverlay.background !== 'none';
  const paddingX = hasPanel ? textOverlay.paddingX : 0;
  const paddingY = hasPanel ? textOverlay.paddingY : 0;
  const maxWidth = Math.min(textOverlay.maxWidth, safeWidth(design, output));
  const longest = Math.max(...item.text.split('\n').map((line) => line.trim().length));
  const textWidth = Math.min(maxWidth - 2 * paddingX, Math.max(textOverlay.fontSize, longest * textOverlay.fontSize * (hasPanel ? PANEL_GLYPH_WIDTH : GLYPH_WIDTH)));
  const width = textWidth + 2 * paddingX;
  const height = textOverlay.fontSize * textOverlay.lineHeight + 2 * paddingY;
  return shrink({x: safeCenterX(design, output) - width / 2, y: textOverlay.positionY * output.height - height / 2, width, height}, 0.1);
}

function textOverlayArea(design: Design, output: Size): Rect {
  const {textOverlay} = design;
  const height = 4 * textOverlay.fontSize * textOverlay.lineHeight + 2 * textOverlay.paddingY + 60;
  return clampRect({x: 0, y: textOverlay.positionY * output.height - height / 2, width: output.width, height}, output);
}

/** Das Logo in seiner Ecke. Seine Höhe ist nicht bekannt, angenommen wird ein Quadrat. */
function logoBox(design: Design, output: Size): Rect {
  const {logo, safeArea} = design;
  return {
    x: logo.position.endsWith('right') ? output.width - safeArea.right - logo.width : safeArea.left,
    y: logo.position.startsWith('top') ? safeArea.top : output.height - safeArea.bottom - logo.width,
    width: logo.width,
    height: logo.width,
  };
}

function logoArea(design: Design, output: Size): Rect {
  const box = logoBox(design, output);
  const onTop = design.logo.position.startsWith('top');
  // Ein hohes Logo reicht weiter ins Bild hinein als das angenommene Quadrat.
  return clampRect({x: box.x - 16, y: (onTop ? box.y : box.y - box.height) - 16, width: box.width + 32, height: box.height * 2 + 32}, output);
}

/** Gleichmäßig verteilte Auswahl aus einer Liste, immer mit dem ersten und dem letzten Eintrag. */
function spread<T>(items: readonly T[], count: number): T[] {
  if (items.length <= count) return [...items];
  if (count <= 1) return items.slice(0, Math.max(0, count));
  const picked = new Set<number>();
  for (let index = 0; index < count; index++) picked.add(Math.round((index * (items.length - 1)) / (count - 1)));
  return [...picked].sort((a, b) => a - b).map((index) => items[index]);
}

export interface ProbeOptions {
  /** So viele Untertitel werden höchstens geprüft. Bauchbinden, Texte und Logo immer alle. */
  maxCaptionPages: number;
}

/** Alle Messungen, die zeigen sollen, dass die geplanten Einblendungen im fertigen Video stehen. */
export function planOverlayProbes(props: TalkingHeadProps, fps: number, output: Size, options: ProbeOptions): OverlayProbe[] {
  const {design} = props;
  const lastFrame = props.durationInFrames - 1;
  const within = (frame: number) => Math.min(lastFrame, Math.max(0, frame));
  const probes: OverlayProbe[] = [];

  for (const page of spread(props.captionPages, options.maxCaptionPages)) {
    const {from, durationInFrames} = pageFrames(page, fps);
    // Aufspringen und Einblenden dauern höchstens 0,2 s.
    const frame = within(steadyFrame(from, durationInFrames, 0.2, 0, fps));
    // Durch Rundung kann ein sehr kurzer Untertitel vom nächsten verdeckt sein. Dann gibt es an ihm nichts zu messen.
    if (pageAtFrame(props.captionPages, frame, fps)?.page.index !== page.index) continue;
    probes.push({
      kind: 'untertitel',
      label: `Untertitel ${quoted(page.lines.map((line) => line.map((word) => word.text).join(' ')).join(' '))}`,
      frame,
      rect: captionProbeRect(page, design, output),
      minChangedShare: MIN_CHANGED_SHARE,
    });
  }

  for (const item of props.lowerThirds) {
    const {from, frames} = span(item.startSec, item.durationSec, fps);
    const animated = design.lowerThird.animation !== 'none';
    probes.push({
      kind: 'bauchbinde',
      label: `Bauchbinde ${quoted(item.title)}`,
      frame: within(steadyFrame(from, frames, animated ? design.lowerThird.inSec : 0, animated ? design.lowerThird.outSec : 0, fps)),
      rect: shrink(lowerThirdBox(item, design, output), 0.1),
      minChangedShare: MIN_CHANGED_SHARE,
    });
  }

  for (const item of props.textOverlays ?? []) {
    const {from, frames} = span(item.startSec, item.durationSec, fps);
    const animated = design.textOverlay.animation !== 'none';
    probes.push({
      kind: 'text',
      label: `Texteinblendung ${quoted(item.text)}`,
      frame: within(steadyFrame(from, frames, animated ? design.textOverlay.inSec : 0, animated ? design.textOverlay.outSec : 0, fps)),
      rect: textOverlayProbeRect(item, design, output),
      minChangedShare: MIN_CHANGED_SHARE,
    });
  }

  if (props.logoFile !== null) {
    const fadeIn = design.logo.animation === 'fade' ? Math.ceil(design.logo.inSec * fps) : 0;
    const frames = new Set([within(fadeIn + 2), within(Math.floor(props.durationInFrames / 2)), within(props.durationInFrames - 3)]);
    for (const frame of frames) {
      probes.push({kind: 'logo', label: `Logo ${quoted(props.logoFile)}`, frame, rect: logoBox(design, output), minChangedShare: MIN_CHANGED_SHARE_LOGO});
    }
  }

  return probes.sort((a, b) => a.frame - b.frame);
}

/** Die Flächen, auf denen in einem Bild etwas eingeblendet sein kann. Außerhalb davon muss das Bild dem Quellvideo gleichen. */
export function overlayAreas(props: TalkingHeadProps, frame: number, fps: number, output: Size): Rect[] {
  const {design} = props;
  const areas: Rect[] = [];
  const active = (startSec: number, durationSec: number) => {
    const {from, frames} = span(startSec, durationSec, fps);
    return frame >= from && frame < from + frames;
  };
  if (props.logoFile !== null) areas.push(logoArea(design, output));
  for (const item of props.lowerThirds) {
    if (active(item.startSec, item.durationSec)) areas.push(lowerThirdArea(item, design, output));
  }
  for (const item of props.textOverlays ?? []) {
    if (active(item.startSec, item.durationSec)) areas.push(textOverlayArea(design, output));
  }
  if (pageAtFrame(props.captionPages, frame, fps) !== null) areas.push(captionArea(design, output));
  return areas;
}

/** So viele Schnitte bekommen eigene Kontrollbilder. Mehr würde die Prüfung nur verlängern. */
const MAX_CUTS_CHECKED = 12;

/**
 * Bilder, an denen das fertige Video mit dem Quellvideo verglichen wird: gleichmäßig verteilt und zusätzlich
 * an jedem Schnitt das letzte Bild davor und das erste danach. Dort zeigt sich, ob der richtige Abschnitt folgt.
 */
export function planControlFrames(props: Pick<TalkingHeadProps, 'durationInFrames' | 'segments'>, count: number): number[] {
  const frames = new Set<number>();
  for (let index = 0; index < count; index++) frames.add(Math.floor(((index + 0.5) / count) * props.durationInFrames));
  for (const segment of spread(props.segments.slice(1), MAX_CUTS_CHECKED)) {
    frames.add(segment.fromFrame - 1);
    frames.add(segment.fromFrame);
  }
  return [...frames].filter((frame) => frame >= 0 && frame < props.durationInFrames).sort((a, b) => a - b);
}
