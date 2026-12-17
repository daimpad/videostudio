/**
 * Bewegung im Erklärfilm als reine Funktionen. Videoregel der Serie: alles läuft auf der Hauskurve, Zustände dürfen
 * hart wechseln (Dauer 0), Kamerafahrten und Gleiten sind erlaubt. Federn, Überschwingen und Pulsieren gibt es nicht;
 * das Schema der Gestaltung lässt deshalb nur Kurven zu, die zwischen 0 und 1 bleiben.
 */

export type Bezier = readonly [number, number, number, number];

/**
 * Kubische Bézierkurve wie in CSS (cubic-bezier(x1, y1, x2, y2)). Gibt zu einem Zeitanteil t den Weganteil zurück.
 * x wird über Newton-Schritte mit Halbierung als Rückfall gelöst.
 */
export function cubicBezier([x1, y1, x2, y2]: Bezier): (t: number) => number {
  const coord = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  const slope = (a: number, b: number, s: number) => 3 * a * (1 - s) ** 2 + 6 * (b - a) * s * (1 - s) + 3 * (1 - b) * s * s;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let s = t;
    for (let i = 0; i < 8; i++) {
      const error = coord(x1, x2, s) - t;
      if (Math.abs(error) < 1e-7) return coord(y1, y2, s);
      const d = slope(x1, x2, s);
      if (Math.abs(d) < 1e-6) break;
      s -= error / d;
    }
    let low = 0;
    let high = 1;
    s = t;
    for (let i = 0; i < 40; i++) {
      const x = coord(x1, x2, s);
      if (Math.abs(x - t) < 1e-7) break;
      if (x < t) low = s;
      else high = s;
      s = (low + high) / 2;
    }
    return coord(y1, y2, s);
  };
}

/** Bleibt die Kurve zwischen 0 und 1 und läuft sie nur vorwärts? Sonst federte oder holte sie aus. */
export function staysWithinBounds([x1, y1, x2, y2]: Bezier): boolean {
  const inUnit = (v: number) => v >= 0 && v <= 1;
  return inUnit(x1) && inUnit(x2) && inUnit(y1) && inUnit(y2);
}

export function secToFrame(sec: number, fps: number): number {
  return Math.round(sec * fps);
}

/** Weganteil einer Bewegung, die bei atSec beginnt und durSec dauert, auf der gegebenen Kurve. */
export function easedProgress({
  frame,
  fps,
  atSec,
  durSec,
  easing,
}: {
  frame: number;
  fps: number;
  atSec: number;
  durSec: number;
  easing: Bezier;
}): number {
  const start = secToFrame(atSec, fps);
  const length = secToFrame(durSec, fps);
  if (frame < start) return 0;
  if (length <= 0 || frame >= start + length) return 1;
  return cubicBezier(easing)((frame - start) / length);
}

/**
 * Text und Flächen erscheinen ohne Deckkraft (Videoregel: keine Überblendung). Eine Zeile steigt aus ihrer Zeile: Sie
 * wird an der Zeilenkante abgeschnitten und steht am Anfang eine ganze Zeilenhöhe tiefer. Gibt die CSS-Verschiebung
 * des Inhalts zurück, der Rahmen darum schneidet ab.
 */
export function riseTransform(progress: number): string {
  return `translateY(${round((1 - clamp01(progress)) * 100)}%)`;
}

/**
 * Eine Fläche (Blatt, Schrittzahl) öffnet sich von oben nach unten, als clip-path. overhang ist der harte Schatten
 * nach rechts unten: Er liegt außerhalb der Fläche und wird mit aufgedeckt.
 */
export function openClip(progress: number, overhang = 0): string {
  const p = clamp01(progress);
  const hidden = round((1 - p) * 100);
  if (overhang <= 0) return `inset(0 0 ${hidden}% 0)`;
  const below = round(p * overhang);
  const bottom = p >= 1 ? `-${overhang}px` : below === 0 ? `${hidden}%` : `calc(${hidden}% - ${below}px)`;
  return `inset(0 -${overhang}px ${bottom} 0)`;
}

export type StrokeDraw = {strokeDasharray: string; strokeDashoffset: number};

/**
 * Strichmuster, mit dem eine Linie der Länge length bis zum Anteil progress gezeichnet erscheint.
 * Durchgezogen über den Versatz, gestrichelt über ein ausgeschriebenes Muster, damit die Striche beim Zeichnen
 * stehen bleiben und nicht mitwandern.
 */
export function drawStroke(length: number, progress: number, dashed?: {dash: number; gap: number}): StrokeDraw {
  const p = Math.min(1, Math.max(0, progress));
  if (!dashed) return {strokeDasharray: `${length} ${length}`, strokeDashoffset: round(length * (1 - p))};
  if (p >= 1) return {strokeDasharray: `${dashed.dash} ${dashed.gap}`, strokeDashoffset: 0};
  const visible = length * p;
  const parts: number[] = [];
  let used = 0;
  let isDash = true;
  while (used < visible) {
    const size = Math.min(isDash ? dashed.dash : dashed.gap, visible - used);
    parts.push(round(size));
    used += size;
    isDash = !isDash;
  }
  const rest = round(length - visible);
  if (parts.length === 0) parts.push(0, rest);
  else if (parts.length % 2 === 1) parts.push(rest);
  else parts[parts.length - 1] = round(parts[parts.length - 1] + rest);
  return {strokeDasharray: parts.join(' '), strokeDashoffset: 0};
}

/** Blickpunkt der Kamera in Koordinaten der Bildwelt und Vergrößerung. */
export type View = {x: number; y: number; zoom: number};

/** CSS-Transformation (Ursprung oben links), die den Blickpunkt in die Bildmitte stellt. */
export function cameraTransform(view: View, width: number, height: number): string {
  const tx = round(width / 2 - view.x * view.zoom);
  const ty = round(height / 2 - view.y * view.zoom);
  return `translate(${tx + 0}px, ${ty + 0}px) scale(${round(view.zoom)})`;
}

/** Zwischenstand einer Kamerafahrt; der Zoom läuft im logarithmischen Maßstab. */
export function interpolateView(from: View, to: View, progress: number): View {
  if (progress <= 0) return from;
  if (progress >= 1) return to;
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
    zoom: Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * progress),
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
