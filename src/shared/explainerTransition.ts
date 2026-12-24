import {z} from 'zod';

/**
 * Übergänge mit Zweck zwischen zwei gezeichneten Szenen (VIDEO.md des CI, Abschnitt 6, entschieden am 18. 12. 2026).
 * Statt des harten Schnitts zu einer anderen Bühne darf ein Übergang aus dem Zeichentrick stehen, sparsam und jeder nur
 * für seinen festen Zweck. Hier stehen Takt und Geometrie als reine Funktionen; die Komposition zeichnet nur.
 */

export const TRANSITION_KINDS = ['zoom-durch', 'uebersicht', 'blende-eckig', 'blende-rund', 'vorhang', 'wischen', 'schieben', 'blatt-zurueck', 'blatt-vor'] as const;
export type TransitionKind = (typeof TRANSITION_KINDS)[number];

/** Länge in Bildern und Zweck je Übergang, wie VIDEO.json des CI unter ablauf.uebergaenge. */
export const TRANSITION_SPEC: Record<TransitionKind, {frames: number; purpose: string; targets: boolean}> = {
  'zoom-durch': {frames: 69, purpose: 'hinein in ein Ding', targets: true},
  uebersicht: {frames: 69, purpose: 'zwei Orte oder Akteure in Beziehung', targets: false},
  'blende-eckig': {frames: 57, purpose: 'ein Gedanke endet auf seinem Ergebnis', targets: true},
  'blende-rund': {frames: 57, purpose: 'ein Gedanke endet auf einer Figur oder einem Wesen', targets: true},
  vorhang: {frames: 39, purpose: 'Zeitsprung, vorher und nachher', targets: false},
  wischen: {frames: 24, purpose: 'Vergleich, Gegenüberstellung', targets: false},
  schieben: {frames: 30, purpose: 'von Station zu Station in einem Ablauf', targets: false},
  'blatt-zurueck': {frames: 30, purpose: 'Rückblende: das Frühere schiebt sich als Blatt über das Bild', targets: false},
  'blatt-vor': {frames: 30, purpose: 'Ende der Rückblende: das Blatt wird weggezogen', targets: false},
};

/** Die Rückblende beginnt mit blatt-zurueck und endet mit blatt-vor; das Paar zählt als ein Übergang. */
const FLASHBACK_OPEN: TransitionKind = 'blatt-zurueck';
const FLASHBACK_CLOSE: TransitionKind = 'blatt-vor';

export const TRANSITIONS_PER_FILM = 3;
export const TRANSITIONS_PER_PART = 1;

/** Maße aus VIDEO.md des CI, Abschnitt 6. */
export const TRANSITION = {
  zoom: 4.5,
  /** Seitenlänge des Fensters, in dem eine Blende ihr Ziel hält. */
  window: 300,
  band: 360,
  web: 64,
  /** Abstand der beiden Blätter in der Übersicht. */
  gap: 240,
  /** Harter Schatten der Blätter in der Übersicht, im Bild gemessen. */
  shadow: 6,
  /** Kante der Blätter, im Bild gemessen. */
  edge: 3,
  /** Harter Schatten rechts neben dem Blatt der Rückblende. */
  leafShadow: 12,
  /** Eine Kamerafahrt (1000 ms) und die Bewegung eines Blatts oder einer Blende (500 ms). */
  move: 30,
  sheet: 15,
  /** Stand zwischen zwei Bewegungen wie auf den Rahmenkarten. */
  pause: 9,
  /**
   * Unterkante der Bühne im Bild: Darunter bleibt die Zone der Untertitel frei, wie in jeder Szene von build-kamera
   * (Ausschnitt b-frei). Kamerabewegungen des Übergangs schneiden dort ab, sonst vergrößert der Zoom die Bühne hinein.
   */
  free: 864,
} as const;

const WIDTH = 1920;
const HEIGHT = 1080;

const point = z.tuple([z.number().min(0).max(WIDTH), z.number().min(0).max(HEIGHT)]);

/** Übergang aus der Spalte uebergang, mit Ziel im letzten Bild der Szene davor (aus) und im ersten Bild dieser Szene (in). */
export const explainerTransitionSchema = z
  .strictObject({
    kind: z.enum(TRANSITION_KINDS),
    out: point.optional(),
    in: point.optional(),
  })
  .superRefine((value, ctx) => {
    if (TRANSITION_SPEC[value.kind].targets && (value.out === undefined || value.in === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: `Der Übergang ${value.kind} braucht sein Ziel in beiden Szenen: Spalten uebergang_aus und uebergang_in, etwa „969,456“.`,
      });
    }
    if (!TRANSITION_SPEC[value.kind].targets && (value.out !== undefined || value.in !== undefined)) {
      ctx.addIssue({code: 'custom', message: `Der Übergang ${value.kind} hat kein Ziel. Die Spalten uebergang_aus und uebergang_in bleiben leer.`});
    }
  });
export type ExplainerTransition = z.infer<typeof explainerTransitionSchema>;

/** Liest einen Punkt aus „969,456“ oder „969 456“, oder undefined bei leerer Zelle. */
export function parseTransitionPoint(cell: string): [number, number] | undefined {
  if (!cell.trim()) return undefined;
  const match = /^\s*(\d+(?:\.\d+)?)\s*[,; ]\s*(\d+(?:\.\d+)?)\s*$/.exec(cell);
  if (!match) throw new Error(`„${cell}“ ist kein Punkt. Erwartet sind x und y im Bild, etwa „969,456“.`);
  return [Number(match[1]), Number(match[2])];
}

export type View = [number, number, number, number];
export type Rect = [number, number, number, number];
export type Sheet = {scene: 'A' | 'B'; x: number; y: number};

/** Was ein Bild des Übergangs zeigt. `A` ist das letzte Bild der Szene davor, `B` das erste der neuen. */
export type TransitionState =
  | {mode: 'welt'; sheets: Sheet[]; view: View; framed: boolean; black: Rect[]}
  | {
      mode: 'flach';
      base: 'A' | 'B';
      /** Wischen: B steht links von reveal, das schwarze Band als Rechteck. */
      wipe?: {reveal: number; band: Rect};
      /** Vorhang: Breite jeder schwarzen Hälfte. */
      curtain?: number;
      /** Blende: Mittelpunkt und halbe Seite oder Halbmesser des Fensters, außen Schwarz. */
      iris?: {round: boolean; cx: number; cy: number; r: number};
      /** Rückblende: Eine Szene liegt als Blatt mit Kante und Schatten an ihrer rechten Seite über der anderen, x ist ihre linke Kante. */
      leaf?: {scene: 'A' | 'B'; x: number};
    };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpView = (a: View, b: View, t: number): View => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t)];
const FULL: View = [0, 0, WIDTH, HEIGHT];

/**
 * Zustand des Übergangs im Bild `frame` (ab 0, bis frames - 1). `ease` ist die Hauskurve, sie bekommt den Anteil einer
 * Bewegung zwischen 0 und 1. Alles läuft ohne Deckkraft: Flächen sind hart, Schwarz steht nur, solange der Übergang läuft.
 */
export function transitionState(transition: ExplainerTransition, frame: number, ease: (t: number) => number): TransitionState {
  const {move, sheet, pause} = TRANSITION;
  const step = (from: number, length: number) => ease(Math.min(1, Math.max(0, (frame - from) / length)));
  switch (transition.kind) {
    case 'zoom-durch': {
      const zoomed = (target: [number, number]): View => {
        const w = WIDTH / TRANSITION.zoom;
        const h = HEIGHT / TRANSITION.zoom;
        return [target[0] - w / 2, target[1] - h / 2, w, h];
      };
      const out = zoomed(transition.out!);
      if (frame < move + pause) return {mode: 'welt', sheets: [{scene: 'A', x: 0, y: 0}], view: lerpView(FULL, out, step(0, move)), framed: false, black: []};
      return {mode: 'welt', sheets: [{scene: 'B', x: 0, y: 0}], view: lerpView(zoomed(transition.in!), FULL, step(move + pause, move)), framed: false, black: []};
    }
    case 'uebersicht': {
      const width = 2 * WIDTH + 3 * TRANSITION.gap;
      const height = (HEIGHT * width) / WIDTH;
      const overview: View = [-TRANSITION.gap, -(height - HEIGHT) / 2, width, height];
      const bx = WIDTH + TRANSITION.gap;
      const sheets: Sheet[] = [
        {scene: 'A', x: 0, y: 0},
        {scene: 'B', x: bx, y: 0},
      ];
      const view = frame < move + pause ? lerpView(FULL, overview, step(0, move)) : lerpView(overview, [bx, 0, WIDTH, HEIGHT], step(move + pause, move));
      return {mode: 'welt', sheets, view, framed: true, black: []};
    }
    case 'schieben': {
      const bx = WIDTH + TRANSITION.web;
      return {
        mode: 'welt',
        sheets: [
          {scene: 'A', x: 0, y: 0},
          {scene: 'B', x: bx, y: 0},
        ],
        view: [lerp(0, bx, step(0, move)), 0, WIDTH, HEIGHT],
        framed: false,
        black: [[WIDTH, -HEIGHT, TRANSITION.web, 3 * HEIGHT]],
      };
    }
    case 'wischen': {
      const x = lerp(-TRANSITION.band, WIDTH, step(0, TRANSITION_SPEC.wischen.frames));
      return {mode: 'flach', base: 'A', wipe: {reveal: Math.max(0, x), band: [x, 0, TRANSITION.band, HEIGHT]}};
    }
    case 'vorhang': {
      const half = WIDTH / 2;
      if (frame < sheet) return {mode: 'flach', base: 'A', curtain: half * step(0, sheet)};
      if (frame < sheet + pause) return {mode: 'flach', base: 'B', curtain: half};
      return {mode: 'flach', base: 'B', curtain: half * (1 - step(sheet + pause, sheet))};
    }
    case 'blatt-zurueck':
    case 'blatt-vor': {
      // Das Frühere ist ein Blatt: Es schiebt sich von links über das Bild, bis Kante und Schatten rechts draußen liegen,
      // und wird am Ende der Rückblende ebenso nach links weggezogen. Kein Schwarz, keine Deckkraft.
      const out = -(WIDTH + TRANSITION.edge + TRANSITION.leafShadow);
      const t = step(0, TRANSITION_SPEC[transition.kind].frames);
      return transition.kind === 'blatt-zurueck'
        ? {mode: 'flach', base: 'A', leaf: {scene: 'B', x: lerp(out, 0, t)}}
        : {mode: 'flach', base: 'B', leaf: {scene: 'A', x: lerp(0, out, t)}};
    }
    case 'blende-eckig':
    case 'blende-rund': {
      const round = transition.kind === 'blende-rund';
      const open = Math.hypot(WIDTH, HEIGHT);
      const held = TRANSITION.window / 2;
      const [ax, ay] = transition.out!;
      const [bx, by] = transition.in!;
      const iris = (cx: number, cy: number, r: number) => ({round, cx, cy, r});
      // Schließt auf das Ziel (15), hält es im Fenster (12), schließt ganz (9), Schwarz (6), öffnet am neuen Ziel (15).
      if (frame < 15) return {mode: 'flach', base: 'A', iris: iris(ax, ay, lerp(open, held, step(0, 15)))};
      if (frame < 27) return {mode: 'flach', base: 'A', iris: iris(ax, ay, held)};
      if (frame < 36) return {mode: 'flach', base: 'A', iris: iris(ax, ay, lerp(held, 0, step(27, 9)))};
      if (frame < 42) return {mode: 'flach', base: 'B', iris: iris(bx, by, 0)};
      return {mode: 'flach', base: 'B', iris: iris(bx, by, lerp(0, open, step(42, 15)))};
    }
  }
}

/**
 * Gibt jeder Kennung in einem SVG ein Präfix, auch in den Verweisen darauf. Zwei Bilder zweier Szenen stehen im Übergang
 * im selben Dokument; ohne Präfix griffe das eine auf Muster und Ausschnitte des anderen zu.
 */
export function prefixSvgIds(svg: string, prefix: string): string {
  return svg
    .replace(/\bid="([^"]+)"/g, `id="${prefix}$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${prefix}$1)`)
    .replace(/href="#([^"]+)"/g, `href="#${prefix}$1"`);
}

/** Was transitionIssues von einer Szene der Liste wissen muss. */
export interface TransitionSceneInfo {
  id: string;
  drawn: boolean;
  chapter: boolean;
  transition?: ExplainerTransition;
}

/**
 * Prüft die Übergänge einer Szenenliste: nur zwischen zwei gezeichneten Szenen, nie an der ersten Szene und nie an
 * einer Kapitelkarte (ein neuer Teil beginnt mit Karte und hartem Schnitt), höchstens drei je Film und einer je Teil.
 * Eine Rückblende (blatt-zurueck) endet in ihrem Teil mit blatt-vor; beide zusammen zählen als ein Übergang.
 */
export function transitionIssues(scenes: readonly TransitionSceneInfo[]): string[] {
  const issues: string[] = [];
  let total = 0;
  let inPart = 0;
  /** Szene, vor der die laufende Rückblende begann. */
  let flashback: string | undefined;
  const unfinished = (id: string) => `Szene ${id}: Die Rückblende endet mit ${FLASHBACK_CLOSE} in ihrem Teil, vor der nächsten Kapitelkarte und vor dem Ende des Films.`;
  scenes.forEach((scene, index) => {
    if (scene.chapter) {
      inPart = 0;
      if (flashback !== undefined) issues.push(unfinished(flashback));
      flashback = undefined;
    }
    if (!scene.transition) return;
    const kind = scene.transition.kind;
    // Das Ende einer Rückblende zählt nicht eigens: Rückblende und Rückkehr sind ein Übergang.
    const closes = kind === FLASHBACK_CLOSE;
    if (!closes) {
      total += 1;
      inPart += 1;
    }
    if (index === 0) issues.push(`Szene ${scene.id}: Die erste Szene hat keinen Übergang davor.`);
    else if (scene.chapter) issues.push(`Szene ${scene.id}: Ein neuer Teil beginnt mit der Kapitelkarte und einem harten Schnitt, nicht mit dem Übergang ${kind}.`);
    else if (!scene.drawn || !scenes[index - 1].drawn) {
      issues.push(`Szene ${scene.id}: Der Übergang ${kind} steht nur zwischen zwei gezeichneten Szenen, nicht an einer Tafel oder Karte.`);
    }
    if (closes) {
      if (flashback === undefined) issues.push(`Szene ${scene.id}: ${FLASHBACK_CLOSE} beendet eine Rückblende; davor beginnt keine mit ${FLASHBACK_OPEN}.`);
      flashback = undefined;
      return;
    }
    if (kind === FLASHBACK_OPEN) {
      if (flashback !== undefined) issues.push(`Szene ${scene.id}: In einer Rückblende beginnt keine zweite.`);
      flashback = scene.id;
    }
    if (inPart === TRANSITIONS_PER_PART + 1) issues.push(`Szene ${scene.id}: Höchstens ${TRANSITIONS_PER_PART} Übergang je Teil. Sonst bleibt es beim harten Schnitt.`);
    if (total === TRANSITIONS_PER_FILM + 1) issues.push(`Szene ${scene.id}: Höchstens ${TRANSITIONS_PER_FILM} Übergänge je Film. Sonst bleibt es beim harten Schnitt.`);
  });
  if (flashback !== undefined) issues.push(unfinished(flashback));
  return issues;
}
