import {z} from 'zod';
import {formatIssues} from './validation';

/**
 * Erklärfilm im Querformat: eine Folge von Szenen aus einem Szenenplan mit Sprechertext.
 * Die Szenenliste kommt als Tabelle (TSV) aus der Drehbucharbeit, die Texte je Szene als eigene Dateien.
 * Die Vorschau zeigt jede Szene als Tafel mit Abschnitt, Inhalt, Bild- und Animationsbeschreibung
 * und dem Sprechertext als Untertitel. So lassen sich Ablauf und Dauern prüfen, bevor gezeichnet und vertont wird.
 * Nennt eine Zeile in der Spalte szenendatei eine gezeichnete Szene, spielt der Film statt der Tafel deren Bilder
 * und legt ihre Klänge an. So wächst die Vorschau Zeile für Zeile zum Film.
 * Pixelwerte beziehen sich auf 1920 x 1080.
 */

export const EXPLAINER_FORMAT = {width: 1920, height: 1080, fps: 30} as const;

/** Name der Komposition in src/compositions/Root.tsx. */
export const EXPLAINER_COMPOSITION_ID = 'Erklaerfilm';

const hexColor = z.string().regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'Farbe als #RRGGBB oder #RRGGBBAA angeben');

export const explainerDesignSchema = z.strictObject({
  colors: z.strictObject({
    /** Grund hinter allen Flächen. */
    background: hexColor,
    /** Fläche der Szenentafel. */
    sheet: hexColor,
    /** Schrift und Linien. */
    ink: hexColor,
    /** Marker: Fortschritt, hervorgehobene Kennung. Nur kleine Flächen. */
    marker: hexColor,
    /** Schrift für Nebenangaben. */
    muted: hexColor,
  }),
  fonts: z.strictObject({
    /** Überschriften und Inhalt der Szene. */
    display: z.string().min(1),
    /** Fließtext und Untertitel. */
    text: z.string().min(1),
    /** Kennungen in Großbuchstaben. */
    label: z.string().min(1),
  }),
  /** Schriftdateien aus assets/fonts, die für diese Schriften geladen werden. */
  fontFiles: z.array(
    z.strictObject({
      family: z.string().min(1),
      file: z.string().min(1).regex(/^[^\\/:*?"<>|]+$/, 'Nur ein Dateiname, kein Pfad'),
      weight: z.string().min(1),
      /** Zeichenbereich einer Teildatei, wie in config/design.json. */
      unicodeRange: z.string().min(1).optional(),
    }),
  ),
  /** Höchstens so viele Zeichen stehen in einer Zeile des Untertitels. */
  captionCharsPerLine: z.number().int().min(20).max(90),
});
export type ExplainerDesign = z.infer<typeof explainerDesignSchema>;

/** Gestaltung der Vorschau: heller Grund, weiße Tafel, schwarze Schrift, ein Marker in kleinen Flächen. Gedämpfte Schrift ist Tinte mit 66 % Deckkraft (A8), kein eigenes Grau. */
export const DEFAULT_EXPLAINER_DESIGN: ExplainerDesign = {
  colors: {background: '#FFFEE5', sheet: '#FFFFFF', ink: '#000000', marker: '#00FF9C', muted: '#000000A8'},
  fonts: {display: 'Zilla Slab', text: 'Inter', label: 'Space Mono'},
  fontFiles: [
    {family: 'Zilla Slab', file: 'ZillaSlab-Bold.ttf', weight: '700'},
    {family: 'Space Mono', file: 'SpaceMono-Bold.ttf', weight: '700'},
    {family: 'Inter', file: 'Inter-latin-wght-normal.woff2', weight: '100 900', unicodeRange: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'},
    {family: 'Inter', file: 'Inter-latin-ext-wght-normal.woff2', weight: '100 900', unicodeRange: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'},
  ],
  captionCharsPerLine: 42,
};

export const explainerSceneSchema = z.strictObject({
  /** Kennung aus dem Szenenplan, etwa "3" oder "E". */
  id: z.string().min(1).max(12),
  section: z.string(),
  durationSec: z.number().positive().max(600),
  picture: z.string(),
  animation: z.string(),
  content: z.string(),
  /** Sprechertext der Szene, leer bei Szenen ohne Text. */
  text: z.string(),
  /** Gezeichnete Szene aus der Spalte szenendatei, relativ zur Szenenliste. Ohne sie ist die Szene eine Tafel. */
  sceneFile: z.string().min(1).optional(),
});
export type ExplainerScene = z.infer<typeof explainerSceneSchema>;

/** Ein Klang einer gezeichneten Szene. Die Tondatei wird beim Rendern gelesen, nie kopiert. */
export const explainerSoundSchema = z.strictObject({
  /** Bild der Szene, auf dem der Klang einsetzt. */
  frame: z.number().int().min(0),
  /** Kennung des Klangs, etwa aus der Klangbibliothek. */
  id: z.string().min(1).max(64),
  /** Tondatei relativ zur Szenendatei. */
  file: z.string().min(1),
  /** Lautheit relativ zur Stimme in dB, zum Beispiel -8 an einer Schlüsselstelle, -12 im Lauf. */
  levelDb: z.number().min(-40).max(0),
});
export type ExplainerSound = z.infer<typeof explainerSoundSchema>;

/**
 * Szenendatei: alle Bilder einer gezeichneten Szene als SVG und ihre Klänge. Sie entsteht außerhalb des Studios
 * aus der Szenenbeschreibung (Bühne, Figuren, Dinge, Kamera) und wird hier nur gelesen.
 */
export const explainerSceneFileSchema = z
  .strictObject({
    /** Kennung der Szene. */
    scene: z.string().min(1).max(64),
    fps: z.literal(EXPLAINER_FORMAT.fps),
    width: z.literal(EXPLAINER_FORMAT.width),
    height: z.literal(EXPLAINER_FORMAT.height),
    /** Ein vollständiges SVG je Bild. */
    frames: z.array(z.string().regex(/^<svg[\s>]/, 'Jedes Bild ist ein vollständiges SVG und beginnt mit <svg')).min(1),
    sounds: z.array(explainerSoundSchema),
  })
  .superRefine((file, context) => {
    file.sounds.forEach((sound, index) => {
      if (sound.frame >= file.frames.length) {
        context.addIssue({
          code: 'custom',
          path: ['sounds', index, 'frame'],
          message: `Der Klang ${sound.id} setzt auf Bild ${sound.frame} ein, die Szene hat aber nur ${file.frames.length} Bilder.`,
        });
      }
    });
  });
export type ExplainerSceneFile = z.infer<typeof explainerSceneFileSchema>;

/** Prüft eine gelesene Szenendatei. `name` steht in der Fehlermeldung. */
export function parseSceneFile(data: unknown, name: string): ExplainerSceneFile {
  const parsed = explainerSceneFileSchema.safeParse(data);
  if (!parsed.success) throw new Error(`Die Szenendatei ${name} ist ungültig: ${formatIssues(parsed.error)}`);
  return parsed.data;
}

/** Wo der Film die Bilder einer gezeichneten Szene abholt und wie viele es sind. */
export const explainerFilmSchema = z.strictObject({src: z.string().min(1), frames: z.number().int().min(1)});
export type ExplainerFilm = z.infer<typeof explainerFilmSchema>;

export const captionChunkSchema = z.strictObject({text: z.string().min(1), from: z.number().int().min(0), to: z.number().int().min(1)});
export type CaptionChunk = z.infer<typeof captionChunkSchema>;

export const placedSceneSchema = z.strictObject({
  ...explainerSceneSchema.shape,
  startFrame: z.number().int().min(0),
  frames: z.number().int().min(1),
  /** Untertitel, Bilder bezogen auf den Beginn der Szene. */
  captions: z.array(captionChunkSchema),
  /** Bilder einer gezeichneten Szene. Ohne sie zeigt der Film die Tafel. */
  film: explainerFilmSchema.optional(),
});
export type PlacedScene = z.infer<typeof placedSceneSchema>;

export const explainerPropsSchema = z.strictObject({
  title: z.string(),
  durationInFrames: z.number().int().min(1),
  design: explainerDesignSchema,
  scenes: z.array(placedSceneSchema).min(1),
});
export type ExplainerProps = z.infer<typeof explainerPropsSchema>;

const REQUIRED_COLUMNS = ['szene', 'abschnitt', 'dauer_geplant_s', 'bild', 'animation', 'inhalt'] as const;

/**
 * Liest die Szenenliste. Erwartet eine Kopfzeile mit mindestens den Spalten szene, abschnitt, dauer_geplant_s,
 * bild, animation und inhalt. Die Spalte datei_vertonung nennt die Textdatei der Szene; readText liefert deren Inhalt
 * oder null, wenn es sie nicht gibt. Die Spalte szenendatei nennt, wo es sie gibt, die gezeichnete Szene.
 */
export function parseSceneList(tsv: string, readText: (relativePath: string) => string | null): ExplainerScene[] {
  const lines = tsv.replace(/^﻿/, '').split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length < 2) throw new Error('Die Szenenliste enthält keine Szenen.');
  const header = lines[0].split('\t').map((name) => name.trim());
  const missing = REQUIRED_COLUMNS.filter((name) => !header.includes(name));
  if (missing.length > 0) throw new Error(`In der Szenenliste fehlen die Spalten: ${missing.join(', ')}.`);
  const column = (cells: string[], name: string) => {
    const index = header.indexOf(name);
    return index < 0 ? '' : (cells[index] ?? '').trim();
  };
  return lines.slice(1).map((line, row) => {
    const cells = line.split('\t');
    const id = column(cells, 'szene');
    const duration = Number(column(cells, 'dauer_geplant_s').replace(',', '.'));
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error(`Szene ${id || row + 1}: Die geplante Dauer fehlt oder ist keine positive Zahl.`);
    }
    const file = column(cells, 'datei_vertonung');
    const text = file ? (readText(file) ?? '') : '';
    const sceneFile = column(cells, 'szenendatei');
    const parsed = explainerSceneSchema.safeParse({
      id,
      section: column(cells, 'abschnitt'),
      durationSec: duration,
      picture: column(cells, 'bild'),
      animation: column(cells, 'animation'),
      content: column(cells, 'inhalt'),
      text: text.replace(/\s+/g, ' ').trim(),
      ...(sceneFile ? {sceneFile} : {}),
    });
    if (!parsed.success) throw new Error(`Szene ${id || row + 1}: ${formatIssues(parsed.error)}`);
    return parsed.data;
  });
}

/** Bricht einen Untertitel an Wortgrenzen in Zeilen von höchstens `charsPerLine` Zeichen um. Ein längeres Wort steht allein. */
export function captionLines(text: string, charsPerLine: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && candidate.length > charsPerLine) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Teilt den Sprechertext einer Szene in Untertitel von höchstens zwei Zeilen und verteilt die Zeit nach der Zahl
 * der Zeichen. Ohne Stimme ist das eine Schätzung: Sie zeigt, ob der Text in die geplante Dauer passt.
 * Ein Satzende beendet einen Untertitel, ein einzelnes Wort über der Grenze bekommt einen eigenen.
 */
export function splitCaptions(text: string, frames: number, charsPerLine: number): CaptionChunk[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0 || frames < 1) return [];
  const chunks: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (current && captionLines(candidate, charsPerLine).length > 2) {
      chunks.push(current);
      current = word;
    } else {
      current = candidate;
    }
    if (/[.!?…]["“”»«]?$/.test(word) && current.length >= charsPerLine / 2) {
      chunks.push(current);
      current = '';
    }
  }
  if (current) chunks.push(current);
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const placed: CaptionChunk[] = [];
  let used = 0;
  let from = 0;
  for (const chunk of chunks) {
    used += chunk.length;
    const to = Math.max(from + 1, Math.round((used / total) * frames));
    placed.push({text: chunk, from, to: Math.min(to, Math.max(frames, from + 1))});
    from = placed[placed.length - 1].to;
  }
  return placed;
}

/**
 * Legt die Szenen hintereinander auf ganze Bilder. Jede Szene ist mindestens ein Bild lang.
 * Eine gezeichnete Szene ist so lang wie ihre Bilder, die geplante Dauer gilt dann nicht. `films` nennt zu jeder
 * Szenendatei aus der Szenenliste, wo der Film ihre Bilder abholt.
 */
export function buildExplainerProps(
  title: string,
  scenes: ExplainerScene[],
  design: ExplainerDesign = DEFAULT_EXPLAINER_DESIGN,
  fps: number = EXPLAINER_FORMAT.fps,
  films: ReadonlyMap<string, ExplainerFilm> = new Map(),
): ExplainerProps {
  if (scenes.length === 0) throw new Error('Ein Erklärfilm braucht mindestens eine Szene.');
  let startFrame = 0;
  const placed = scenes.map((scene) => {
    const film = scene.sceneFile === undefined ? undefined : films.get(scene.sceneFile);
    if (scene.sceneFile !== undefined && film === undefined) {
      throw new Error(`Szene ${scene.id}: Die Szenendatei ${scene.sceneFile} wurde nicht geladen.`);
    }
    const frames = film ? film.frames : Math.max(1, Math.round(scene.durationSec * fps));
    const result: PlacedScene = {...scene, startFrame, frames, captions: splitCaptions(scene.text, frames, design.captionCharsPerLine), ...(film ? {film} : {})};
    startFrame += frames;
    return result;
  });
  return explainerPropsSchema.parse({title, durationInFrames: startFrame, design, scenes: placed});
}

/** Ein Klang an seiner Stelle im Film. `file` steht noch so da wie in der Szenendatei. */
export interface PlacedExplainerSound extends Omit<ExplainerSound, 'frame'> {
  sceneId: string;
  sceneFile: string;
  /** Bild im Film, auf dem der Klang einsetzt. */
  startFrame: number;
}

/** Legt die Klänge aller gezeichneten Szenen auf ihre Bilder im Film, nach der Zeit geordnet. */
export function placeExplainerSounds(props: Pick<ExplainerProps, 'scenes'>, soundsOf: (sceneFile: string) => readonly ExplainerSound[]): PlacedExplainerSound[] {
  const placed: PlacedExplainerSound[] = [];
  for (const scene of props.scenes) {
    if (scene.sceneFile === undefined || scene.film === undefined) continue;
    for (const {frame, ...sound} of soundsOf(scene.sceneFile)) {
      placed.push({...sound, sceneId: scene.id, sceneFile: scene.sceneFile, startFrame: scene.startFrame + frame});
    }
  }
  return placed.sort((a, b) => a.startFrame - b.startFrame);
}

/** Die Szene, die in einem Bild des Films steht. */
export function sceneAtFrame(props: Pick<ExplainerProps, 'scenes'>, frame: number): PlacedScene {
  const {scenes} = props;
  for (let i = scenes.length - 1; i >= 0; i--) {
    if (frame >= scenes[i].startFrame) return scenes[i];
  }
  return scenes[0];
}

/** Der Untertitel, der in einem Bild der Szene steht, oder null. */
export function captionAt(scene: Pick<PlacedScene, 'captions'>, frameInScene: number): CaptionChunk | null {
  return scene.captions.find((chunk) => frameInScene >= chunk.from && frameInScene < chunk.to) ?? null;
}
