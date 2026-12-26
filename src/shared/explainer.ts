import {z} from 'zod';
import {readingText, readingWords, splitReadingWords} from './readingForm';
import type {SrtCue} from './srt';
import {formatIssues} from './validation';
import {effectAtEdge, effectIssues, explainerEffectSchema, type ExplainerEffect} from './explainerEffect';
import {explainerProfileMarkSchema} from './explainerProfile';
import {explainerTransitionSchema, parseTransitionPoint, TRANSITION_SPEC, TRANSITION_KINDS, transitionIssues, type ExplainerTransition} from './explainerTransition';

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
      /** Adresse einer Schrift aus einem CI-Profil. Ohne sie liegt die Datei in assets/fonts. */
      url: z.string().min(1).optional(),
      weight: z.string().min(1),
      /** Zeichenbereich einer Teildatei, wie in config/design.json. */
      unicodeRange: z.string().min(1).optional(),
    }),
  ),
  /** Höchstens so viele Zeichen stehen in einer Zeile des Untertitels. */
  captionCharsPerLine: z.number().int().min(20).max(90),
  /** Karten, Tafeln und Tabellen: Versatz des harten Schattens und Rundung der Ecken in Bildpunkten. Die Striche gehören zum Zeichenstil und sind fest. */
  card: z.strictObject({shadow: z.number().int().min(0).max(24), radius: z.number().int().min(0).max(24)}),
  /** Laufweite der Kennungen in em. */
  labelSpacingEm: z.number().min(0).max(0.3),
  /** Claim unter der Wortmarke im Abspann, leer: keiner. */
  claim: z.string(),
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
  card: {shadow: 12, radius: 0},
  labelSpacingEm: 0.12,
  claim: 'Gute digitale Dienste.',
};

/**
 * Kapitelkarte: Ein neuer Teil beginnt mit Schrittzahl und Zwischentitel (VIDEO.md des CI, Abschnitt 6). Die Schrittzahl
 * öffnet sich von oben, danach steigt der Zwischentitel aus seiner Zeile, dann steht die Karte wie jedes Szenenende.
 */
export const explainerChapterSchema = z.strictObject({
  /** Schrittzahl, weiß auf Schwarz. */
  number: z.string().regex(/^\d{1,2}$/, 'Die Schrittzahl ist eine Zahl mit höchstens zwei Ziffern.'),
  /** Zwischentitel, ein Stichwort. */
  title: z.string().min(1).max(60),
  /** Klang mit der Schrittzahl, Tondatei relativ zur Szenenliste. Er wird beim Rendern gelesen, nie kopiert. */
  sound: z.string().min(1).optional(),
});
export type ExplainerChapter = z.infer<typeof explainerChapterSchema>;

/** Pegel des Klangs einer Kapitelkarte relativ zur Stimme: ein Klang im Lauf, keine Schlüsselstelle. */
export const CHAPTER_SOUND_LEVEL_DB = -12;

/**
 * Rahmenkarten am Anfang und Ende eines Films: Titel, Leitfrage, Zusammenfassung und Abspann. Sie stehen still für sich,
 * ohne Stimme. Jede Zeile erscheint mit einer eigenen Bewegung auf der Hauskurve, zwischen zwei Bewegungen steht das Bild
 * kurz, dann steht die Karte wie jedes Szenenende.
 */
export const FRAME_CARD_KINDS = ['titel', 'leitfrage', 'zusammenfassung', 'abspann'] as const;
export type FrameCardKind = (typeof FRAME_CARD_KINDS)[number];

export const explainerFrameCardSchema = z
  .strictObject({
    kind: z.enum(FRAME_CARD_KINDS),
    /** Zeilen aus der Spalte inhalt. Ein Wort zwischen Sternchen trägt den Marker. */
    lines: z.array(z.string().min(1).max(80)),
    /** Klang mit dem ersten Bild, Tondatei relativ zur Szenenliste. Nur Titel und Abspann. */
    sound: z.string().min(1).optional(),
    /** Wortmarke des Abspanns, Bilddatei relativ zur Szenenliste. Sie wird beim Rendern gelesen, nie kopiert. Vor einem Outro fehlt sie. */
    image: z.string().min(1).optional(),
  })
  .superRefine((card, ctx) => {
    const issue = (message: string) => ctx.addIssue({code: 'custom', message});
    const limits: Record<FrameCardKind, [number, number]> = {titel: [2, 3], leitfrage: [1, 3], zusammenfassung: [1, 4], abspann: [0, 3]};
    const [min, max] = limits[card.kind];
    if (card.kind === 'titel' && card.lines.length < min) issue('Der Titel braucht eine Bezeichnung und eine Titelzeile, getrennt mit „|“, etwa „Serie · Teil 1 von 3 | Titel.“');
    else if (card.lines.length < min) issue(`Die Karte ${card.kind} braucht mindestens eine Zeile in der Spalte inhalt.`);
    if (card.lines.length > max) issue(`Die ${FRAME_CARD_NAMES[card.kind]} hat höchstens ${['null', 'eine', 'zwei', 'drei', 'vier'][max]} Zeilen.`);
    const stars = card.lines.join('').split('*').length - 1;
    if (stars % 2 === 1) issue('Ein Sternchen ist nicht geschlossen: Das Wort mit dem Marker steht zwischen zwei Sternchen, etwa „*Wort*“.');
    else if (stars > 2) issue('Höchstens ein Wort je Karte trägt den Marker.');
    if (card.sound !== undefined && (card.kind === 'leitfrage' || card.kind === 'zusammenfassung')) {
      issue('Leitfrage und Zusammenfassung bleiben still (Verknüpfung von Bewegung und Klang). Die Spalte karte_klang bleibt dort leer.');
    }
    // Ohne Wortmarke steht der Abspann nur vor einem Outro (checkClipPlaces) und zeigt allein seine Zeilen.
    if (card.kind === 'abspann' && card.image === undefined && card.lines.length === 0) issue('Der Abspann ist leer: Er braucht Zeilen in der Spalte inhalt oder die Wortmarke in der Spalte karte_bild.');
    if (card.kind !== 'abspann' && card.image !== undefined) issue('Nur der Abspann hat ein Bild, die Wortmarke. Die Spalte karte_bild bleibt sonst leer.');
  });
export type ExplainerFrameCard = z.infer<typeof explainerFrameCardSchema>;

const FRAME_CARD_NAMES: Record<FrameCardKind, string> = {titel: 'Titel', leitfrage: 'Leitfrage', zusammenfassung: 'Zusammenfassung', abspann: 'Abspann'};

/**
 * Einspieler: ein fertiger Film vor dem Titel (Intro) oder nach dem Abspann (Outro), für alle Serien derselbe. Er bringt Bild
 * und Ton mit und wird beim Rendern gelesen, wo er liegt, nie kopiert. Seine Länge kommt aus der Datei.
 */
export const EXPLAINER_CLIP_KINDS = ['intro', 'outro'] as const;
export type ExplainerClipKind = (typeof EXPLAINER_CLIP_KINDS)[number];

export const explainerClipSchema = z.strictObject({
  kind: z.enum(EXPLAINER_CLIP_KINDS),
  /** Videodatei relativ zur Szenenliste, aus der Spalte karte_film. */
  file: z.string().min(1),
});
export type ExplainerClip = z.infer<typeof explainerClipSchema>;

const CLIP_NAMES: Record<ExplainerClipKind, string> = {intro: 'Intro', outro: 'Outro'};

/** Pegel eines Einspielers relativ zur Stimme: Er steht für sich und ist so laut wie sie. */
export const CLIP_SOUND_LEVEL_DB = 0;

/** Stand zwischen zwei Bewegungen einer Rahmenkarte: eins nach dem anderen, für Auge und Videoprüfung getrennt (0,3 s). */
export const FRAME_CARD_PAUSE_FRAMES = 9;

/**
 * Bild, ab dem der Zwischentitel einer Kapitelkarte steigt: nachdem sich die Schrittzahl in 15 Bildern (500 ms) geöffnet
 * hat und dieselbe Pause wie zwischen den Zeilen einer Rahmenkarte gestanden hat. Ohne die Pause las die Prüfung fertiger
 * Videos Zahl und Titel als eine Bewegung.
 */
export const CHAPTER_TITLE_FRAME = 15 + FRAME_CARD_PAUSE_FRAMES;

/** Länge einer Kapitelkarte: Schrittzahl, Pause, Zwischentitel in 15 Bildern, dann 33 Bilder Stand wie am Ende jeder Szene. */
export const CHAPTER_CARD_FRAMES = CHAPTER_TITLE_FRAME + 15 + 33;

/** Eine Bewegung auf der Hauskurve (500 ms). */
const FRAME_CARD_MOVE_FRAMES = 15;

/** Standbild am Ende jeder Szene (VIDEO.md des CI, Abschnitt 6). */
const SCENE_END_STILL_FRAMES = 33;

/** Pegel von Signet und Outro relativ zur Stimme: Schlüsselstellen am Anfang und Ende, deutlich (Verknüpfung, Abschnitt text). */
export const FRAME_SOUND_LEVEL_DB = -8;

/** Ob eine Zeile ein Wort mit Marker hat. */
function hasMarker(card: {lines: readonly string[]}): boolean {
  return card.lines.some((line) => /\*[^*]+\*/.test(line));
}

/**
 * Bewegungen einer Rahmenkarte: jede Zeile eine, der Marker eine. Dazu das Blatt der Zusammenfassung und beim Abspann
 * Wortmarke und Claim, wenn er sie trägt; vor einem Outro hat er nur seine Zeilen. Hat das Erscheinungsbild keinen Claim,
 * steht die Karte um diese Bewegung länger: Die Länge einer Szenenliste hängt nicht am CI-Profil.
 */
export function frameCardMovements(card: {kind: FrameCardKind; lines: readonly string[]; image?: string}): number {
  const extra = card.kind === 'zusammenfassung' ? 1 : card.kind === 'abspann' && card.image !== undefined ? 2 : 0;
  return extra + card.lines.length + (hasMarker(card) ? 1 : 0);
}

/** Bild, mit dem Bewegung `index` einer Rahmenkarte beginnt. */
export function frameCardMoveStart(index: number): number {
  return index * (FRAME_CARD_MOVE_FRAMES + FRAME_CARD_PAUSE_FRAMES);
}

/** Kürzeste Länge einer Rahmenkarte: alle Bewegungen mit Pausen dazwischen, dann das Standbild am Ende jeder Szene. */
export function frameCardMinFrames(card: {kind: FrameCardKind; lines: readonly string[]; image?: string}): number {
  const moves = frameCardMovements(card);
  return moves * FRAME_CARD_MOVE_FRAMES + Math.max(0, moves - 1) * FRAME_CARD_PAUSE_FRAMES + SCENE_END_STILL_FRAMES;
}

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
  /** Kapitelkarte vor dieser Szene, aus den Spalten kapitel und kapitel_klang. */
  chapter: explainerChapterSchema.optional(),
  /** Rahmenkarte statt der Tafel, aus den Spalten karte, inhalt, karte_klang und karte_bild. */
  frameCard: explainerFrameCardSchema.optional(),
  /** Einspieler statt der Tafel, aus den Spalten karte (intro oder outro) und karte_film. */
  clip: explainerClipSchema.optional(),
  /** Regie der Hintergrundmusik aus der Spalte musik. Gedeutet wird sie vom Werkzeug, das die Musik setzt, nicht vom Studio. */
  music: z.string().min(1).optional(),
  /** Was im Bild zu sehen ist, in einem Satz für das Transkript, aus der Spalte im_bild. Im Film erscheint es nicht. */
  pictureText: z.string().min(1).optional(),
  /** Übergang mit Zweck aus der Szene davor, aus den Spalten uebergang, uebergang_aus und uebergang_in. */
  transition: explainerTransitionSchema.optional(),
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

/** Ein Stück der Aufnahme einer gezeichneten Szene. Die Aufnahme wird beim Rendern gelesen, nie kopiert. */
export const explainerVoiceSchema = z.strictObject({
  /** Aufnahme relativ zur Szenendatei. */
  file: z.string().min(1),
  /** Stück der Aufnahme in Sekunden. Geteilt wird in der Mitte einer Satzpause, dort ist die Aufnahme still. */
  fromSec: z.number().min(0),
  toSec: z.number().min(0),
  /** Bild der Szene, auf dem das Stück einsetzt. */
  frame: z.number().int().min(0),
});
export type ExplainerVoice = z.infer<typeof explainerVoiceSchema>;

/** Ein gesprochenes Wort. Der Text stammt aus dem Sprechertext, die Zeiten aus der Aufnahme, in Sekunden ab Beginn der Szene. */
export const explainerWordSchema = z.strictObject({
  text: z.string().min(1),
  startSec: z.number().min(0),
  endSec: z.number().min(0),
});
export type ExplainerWord = z.infer<typeof explainerWordSchema>;

/** Rundungsspielraum, wenn Zeiten in Sekunden mit der Länge der Szene in Bildern verglichen werden. */
const SCENE_TIME_TOLERANCE_SEC = 0.001;

const seconds = (value: number) => `${String(Number(value.toFixed(2))).replace('.', ',')} s`;

/** Arten einer Einblendung und das Feld, das jede braucht. */
const OVERLAY_REQUIRED = {
  bezeichnung: 'text',
  karte: 'title',
  zeile: 'text',
  schritt: 'number',
  linie: 'to',
  tabelle: 'table',
  balken: 'bars',
  stapelbalken: 'stack',
  liniendiagramm: 'chart',
  formen: 'shapes',
  zeichen: 'svg',
} as const;
export type ExplainerOverlayKind = keyof typeof OVERLAY_REQUIRED;

/** Größen eines Zeichens in Bildpunkten (regeln.json des CI, einblendungen.zeichen). */
export const SIGN_SIZES = [64, 96, 128] as const;
/** Elemente und Farben, die ein Zeichen haben darf: Formen in Tinte. Den grünen Punkt daneben gibt es seit dem 25. 12. 2026 nicht mehr. */
const SIGN_ELEMENTS = ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'];
const SIGN_COLORS = ['#000000', 'none'];

/** Befunde zu einem Zeichen: nur Formen, keine Schrift, keine Skripte und Verweise, ganz in Tinte. */
function signIssues(svg: string, size: number | undefined): string[] {
  const issues: string[] = [];
  const trimmed = svg.trim();
  if (!trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>')) issues.push('das Zeichen ist ein SVG von <svg> bis </svg>.');
  for (const [, name] of trimmed.matchAll(/<\/?\s*([A-Za-z][\w:-]*)/g)) {
    if (!SIGN_ELEMENTS.includes(name)) issues.push(`das Zeichen enthält <${name}>, erlaubt sind nur Formen (${SIGN_ELEMENTS.join(', ')}).`);
  }
  if (/<!|<\?/.test(trimmed)) issues.push('das Zeichen enthält Anweisungen oder Kommentare.');
  for (const [, attribute] of trimmed.matchAll(/\s([A-Za-z][\w:-]*)\s*=/g)) {
    if (/^on/i.test(attribute) || /href$/i.test(attribute) || attribute === 'style') issues.push(`das Zeichen enthält das Attribut ${attribute}.`);
  }
  for (const [, color] of trimmed.matchAll(/(?:fill|stroke)="([^"]*)"/g)) {
    if (!SIGN_COLORS.includes(color.toUpperCase() === 'NONE' ? 'none' : color.toUpperCase())) issues.push(`das Zeichen hat die Farbe ${color}, erlaubt ist nur Tinte.`);
  }
  const width = /^<svg[^>]*\swidth="([\d.]+)"/.exec(trimmed)?.[1];
  const height = /^<svg[^>]*\sheight="([\d.]+)"/.exec(trimmed)?.[1];
  if (size !== undefined && (Number(width) !== size || Number(height) !== size)) {
    issues.push(`das SVG ist ${width ?? '?'} × ${height ?? '?'} px groß, das Zeichen ${size} px.`);
  }
  return issues;
}

/** Eine Bewegung einer Einblendung: Erscheinen oder Marker, auf der Hauskurve in 500 ms. */
export const OVERLAY_MOVE_FRAMES = FRAME_CARD_MOVE_FRAMES;

/** Arten mit Blatt, Teilen und eigenem Bild des Markers: Tabelle, Balkenbild, gestapelter Balken, Liniendiagramm, Blatt aus Formen. */
const GRAPHIC_KINDS = ['tabelle', 'balken', 'stapelbalken', 'liniendiagramm', 'formen'] as const satisfies readonly ExplainerOverlayKind[];
const isGraphic = (kind: ExplainerOverlayKind) => (GRAPHIC_KINDS as readonly ExplainerOverlayKind[]).includes(kind);

/** Felder, die nur diese Arten haben, und die Felder der übrigen Arten, die diese nicht haben. */
const OVERLAY_ONLY: Record<string, readonly ExplainerOverlayKind[]> = {
  table: ['tabelle'],
  bars: ['balken'],
  markedBar: ['balken'],
  stack: ['stapelbalken'],
  markedSection: ['stapelbalken'],
  chart: ['liniendiagramm'],
  markedPoint: ['liniendiagramm'],
  shapes: ['formen'],
  markerFrame: GRAPHIC_KINDS,
  sign: ['zeichen'],
  svg: ['zeichen'],
  size: ['zeichen'],
  green: ['zeichen'],
};
const OVERLAY_TEXT_FIELDS = ['text', 'label', 'title', 'lines', 'number', 'to', 'dashed'] as const;

/** Ein Zeichen, das allein in seinem Feld steht und als Zeichen in Tinte gezeichnet wird (Prüfzeichen). */
export const TABLE_SIGNS = ['✓'] as const;

const frameSchema = z.number().int().min(0);

/**
 * Tabelle einer Einblendung (VIDEO.md des CI, Abschnitte 5 und 6): Kopf und Zeilen aus einzeiligen Stichworten, Lücken
 * als [zeile, spalte], Spaltenbreiten in Bildpunkten ohne Kante und das Bild, ab dem jeder Kopf und jedes Feld
 * erscheint. Breiten und Bilder rechnet build-kamera des CI, hier wird nur gezeichnet.
 */
const explainerTableSchema = z.strictObject({
  head: z.array(z.string().min(1)).min(1),
  rows: z.array(z.array(z.string())).min(1),
  gaps: z.array(z.tuple([z.number().int(), z.number().int()])),
  widths: z.array(z.number().int().positive()),
  headFrames: z.array(frameSchema),
  cellFrames: z.array(z.array(frameSchema)),
});
export type ExplainerTable = z.infer<typeof explainerTableSchema>;

/** Ein Balken eines Balkenbilds: Bezeichnung, Wert, wie er im Bild steht, Länge in Bildpunkten und das Bild, ab dem er wächst. */
const explainerBarSchema = z.strictObject({
  label: z.string().min(1),
  value: z.string().min(1),
  length: z.number().int().positive(),
  frame: frameSchema,
});
export type ExplainerBar = z.infer<typeof explainerBarSchema>;

/**
 * Ein Abschnitt eines gestapelten Balkens: Bezeichnung, Breite in Bildpunkten und Zeile seiner Bezeichnung unter dem
 * Balken je Stand (Breite 0 und Zeile null: in diesem Stand herausgenommen), auf Wunsch der Wert je Stand, wie er im
 * Bild steht, gestrichelt oder nicht und das Bild, ab dem er wächst.
 */
const explainerStackSectionSchema = z.strictObject({
  label: z.string().min(1),
  widths: z.array(z.number().int().min(0)).min(1),
  rows: z.array(z.number().int().min(0).nullable()).min(1),
  values: z.array(z.string().min(1).nullable()).optional(),
  dashed: z.boolean(),
  frame: frameSchema,
});
export type ExplainerStackSection = z.infer<typeof explainerStackSectionSchema>;

/**
 * Gestapelter Balken (VIDEO.md des CI, Abschnitte 5 und 6): Abschnitte, die von links wachsen, die Bilder, ab denen sie
 * auf den nächsten Stand gleiten (ein Wechsel je Stand nach dem ersten), und Breite und Höhe des Blatts mit Kante.
 */
const explainerStackSchema = z.strictObject({
  sections: z.array(explainerStackSectionSchema).min(2),
  changeFrames: z.array(frameSchema),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type ExplainerStack = z.infer<typeof explainerStackSchema>;

const pointSchema = z.tuple([z.number(), z.number()]);

/** Eine Linie des Liniendiagramms: Bezeichnung am Ende, Punkte im Blatt, Mitte der Bezeichnung und Schritte bis zu einem Punkt. */
const explainerChartLineSchema = z.strictObject({
  label: z.string().min(1),
  points: z.array(pointSchema).min(2),
  labelY: z.number(),
  steps: z.array(z.strictObject({to: z.number().int().min(1), frame: frameSchema})).min(1),
});
export type ExplainerChartLine = z.infer<typeof explainerChartLineSchema>;

/** Höchstens so viele Linien in einem Liniendiagramm (regeln.json des CI, liniendiagramm.linien_hoechstens). */
export const CHART_MAX_LINES = 3;

/**
 * Liniendiagramm (VIDEO.md des CI, Abschnitte 5 und 6): Achsenfeld [links, oben, Breite, Höhe] im Blatt, Linien,
 * Einheit über dem Feld, Zeitpunkte unter der Achse (Mitte des Teilstrichs, linker Rand der Bezeichnung) und Breite
 * und Höhe des Blatts mit Kante. Alle Lagen rechnet build-kamera des CI.
 */
const explainerChartSchema = z.strictObject({
  field: z.tuple([z.number(), z.number(), z.number().positive(), z.number().positive()]),
  lines: z.array(explainerChartLineSchema).min(1),
  unit: z.string().min(1).optional(),
  axis: z.array(z.strictObject({x: z.number(), left: z.number(), label: z.string().min(1)})),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type ExplainerChart = z.infer<typeof explainerChartSchema>;

/** Der Wert am markierten Punkt einer Linie: wie er im Bild steht, Mitte und Oberkante, Bild, ab dem er hart steht. */
const explainerMarkedPointSchema = z.strictObject({
  line: z.number().int().min(0),
  point: z.number().int().min(0),
  value: z.string().min(1),
  x: z.number(),
  y: z.number(),
  frame: frameSchema,
});

/** Eine Linie durch ihre Punkte, 2 oder 3 px stark, auf Wunsch gestrichelt und mit eckigem Ende. */
const explainerShapeLineSchema = z.strictObject({
  shape: z.literal('linie'),
  points: z.array(z.tuple([z.number(), z.number()])).min(2),
  width: z.union([z.literal(2), z.literal(3)]),
  dash: z.tuple([z.number().positive(), z.number().positive()]).optional(),
  cap: z.boolean().optional(),
});
/** Ein Feld mit seinen Außenmaßen: die Kante liegt innen (0 heißt ohne Kante), die Füllung ist weiß, Tinte oder das Grün des Bilds. */
const explainerShapeFieldSchema = z.strictObject({
  shape: z.literal('feld'),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  edge: z.union([z.literal(0), z.literal(2), z.literal(3)]),
  fill: z.enum(['weiss', 'tinte', 'gruen']).optional(),
  dash: z.tuple([z.number().positive(), z.number().positive()]).optional(),
});
/**
 * Ein Stichwort in seinem Kasten, in der Höhe mittig: Bezeichnung (Space Mono, Versalien), Text (Inter) oder Titel
 * (Zilla Slab, für Begriff, Zitat und Zahl der Karten, bis 240 px), in Tinte oder weiß auf Tinte.
 */
const explainerShapeTextSchema = z.strictObject({
  shape: z.literal('text'),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  text: z.string().min(1),
  font: z.enum(['bezeichnung', 'text', 'titel']),
  size: z.number().min(16).max(240),
  align: z.enum(['links', 'mitte', 'rechts']),
  color: z.literal('weiss').optional(),
});
const explainerShapeSchema = z.discriminatedUnion('shape', [explainerShapeLineSchema, explainerShapeFieldSchema, explainerShapeTextSchema]);
export type ExplainerShape = z.infer<typeof explainerShapeSchema>;

/** Wie eine Gruppe kommt: mit ihrem Blatt, aus ihrem Kasten steigend, wachsend, gezogen oder hart. */
export const SHAPE_ENTER = ['steht', 'steigt', 'waechst', 'zieht', 'hart'] as const;
const SHAPE_ENTER_WORD: Record<(typeof SHAPE_ENTER)[number], string> = {steht: 'steht', steigt: 'steigt', waechst: 'wächst', zieht: 'zieht', hart: 'hart'};

/** Formen, die zusammen kommen: auf ihrem Blatt, ab ihrem Bild. `box` ist der Kasten, aus dem eine Gruppe steigt, `from` die Seite, von der ihre Felder wachsen. */
const explainerShapeGroupSchema = z.strictObject({
  sheet: z.number().int().min(0),
  enter: z.enum(SHAPE_ENTER),
  frame: frameSchema.optional(),
  from: z.enum(['links', 'unten']).optional(),
  box: z.tuple([z.number(), z.number(), z.number().positive(), z.number().positive()]).optional(),
  items: z.array(explainerShapeSchema).min(1),
});
export type ExplainerShapeGroup = z.infer<typeof explainerShapeGroupSchema>;

/**
 * Blatt aus Formen (scripts/formen.py des CI: Zeitstrahl, Matrix, Gegenüberstellung, Prüfliste, Treppe, Netz, Fenster):
 * weiße Blätter mit Kante und hartem Schatten, darauf Gruppen aus Linie, Feld und Text. Lagen in Bildpunkten ab der
 * linken oberen Ecke des ersten Blatts. Alle Maße, Lagen und Bilder rechnet build-kamera des CI, das Studio zeichnet nur
 * und kennt die Arten nicht; `name` nennt die Art zum Nachlesen.
 */
const explainerShapesSchema = z.strictObject({
  name: z.string().min(1).max(32),
  width: z.number().positive(),
  height: z.number().positive(),
  sheets: z
    .array(
      z.strictObject({
        x: z.number(),
        y: z.number(),
        width: z.number().positive(),
        height: z.number().positive(),
        frame: frameSchema,
        /** Ohne Fläche: Die Gruppen stehen auf dem Papier (Begriffs- und Zahlkarte), nichts öffnet sich. */
        plain: z.literal(true).optional(),
      }),
    )
    .min(1)
    .max(4),
  groups: z.array(explainerShapeGroupSchema).min(1),
});
export type ExplainerShapes = z.infer<typeof explainerShapesSchema>;

/**
 * Einblendung über einer gezeichneten Szene (VIDEO.md des CI, Abschnitt 6, Einblendungen): Bezeichnung, Karte, Zeile,
 * Schritt oder Linie. Ort in Bildpunkten 1920 × 1080: „oben-links“ ist die linke obere Ecke, „oben-mitte“ die Mitte
 * der Oberkante (ein Schritt über seiner Zahl), „unten-mitte“ die Mitte der Unterkante (eine Bezeichnung über einem
 * Ding), bei einer Linie ihr Anfang. Ort und Bild rechnet die
 * Szenenbeschreibung aus dem Takt (scripts/build-kamera.py des CI), hier wird nur gezeichnet. Ab `frame` erscheint
 * sie in einer Bewegung, ein Marker (*wort*) wächst danach in einer zweiten. Mit `leaveFrame` geht sie wieder.
 */
export const explainerOverlaySchema = z
  .strictObject({
    id: z.string().min(1).max(64),
    kind: z.enum(Object.keys(OVERLAY_REQUIRED) as [ExplainerOverlayKind, ...ExplainerOverlayKind[]]),
    frame: z.number().int().min(0),
    /** Bild, ab dem die Einblendung wieder geht, wie sie kam. Ohne Angabe steht sie bis zum Ende der Szene. */
    leaveFrame: z.number().int().min(0).optional(),
    x: z.number(),
    y: z.number(),
    anchor: z.enum(['oben-links', 'oben-mitte', 'unten-mitte']),
    /** Bezeichnung, Zeile oder die Bezeichnung unter einem Schritt. */
    text: z.string().min(1).optional(),
    /** Bezeichnung über dem Titel einer Karte. */
    label: z.string().min(1).optional(),
    /** Titel einer Karte. */
    title: z.string().min(1).optional(),
    /** Zeilen einer Karte. */
    lines: z.array(z.string().min(1)).min(1).optional(),
    /** Schrittzahl eines Schritts oder einer Zeile. */
    number: z.number().int().min(0).max(99).optional(),
    /** Ende einer Linie. */
    to: z.tuple([z.number(), z.number()]).optional(),
    dashed: z.boolean().optional(),
    /** Tabelle mit Spaltenbreiten und den Bildern, ab denen Kopf und Felder erscheinen. */
    table: explainerTableSchema.optional(),
    /** Balken eines Balkenbilds, waagerecht auf einem Blatt. */
    bars: z.array(explainerBarSchema).min(1).optional(),
    /** Index des Balkens, dessen Wert den Marker trägt. */
    markedBar: z.number().int().min(0).optional(),
    /** Gestapelter Balken mit Breiten, Zeilen und Bildern je Stand. */
    stack: explainerStackSchema.optional(),
    /** Index des Abschnitts, dessen Bezeichnung (oder Wert) den Marker trägt. */
    markedSection: z.number().int().min(0).optional(),
    /** Liniendiagramm mit allen Lagen und den Bildern seiner Schritte. */
    chart: explainerChartSchema.optional(),
    /** Der Wert, der zählt, an seinem Punkt; er trägt den Marker. */
    markedPoint: explainerMarkedPointSchema.optional(),
    /** Blatt aus Formen mit den Bildern seiner Blätter und Gruppen. */
    shapes: explainerShapesSchema.optional(),
    /** Bild, ab dem der Marker einer Tabelle, eines Balkenbilds, eines gestapelten Balkens, eines Liniendiagramms oder eines Blatts aus Formen wächst. */
    markerFrame: frameSchema.optional(),
    /** Name des Zeichens im Zeichensatz des CI (icon-… oder nz-…), zum Nachlesen. */
    sign: z.string().regex(/^(icon|nz)-[a-z0-9-]+$/).optional(),
    /** Das Zeichen, wie build-kamera des CI es ausgibt: ein SVG in seiner Größe, ganz in Tinte. */
    svg: z.string().min(1).max(20000).optional(),
    /** Größe des Zeichens in Bildpunkten. */
    size: z.union(SIGN_SIZES.map((size) => z.literal(size)) as [z.ZodLiteral<64>, z.ZodLiteral<96>, z.ZodLiteral<128>]).optional(),
    /** Nur in Szenendateien von vor dem 25. 12. 2026: Seitdem ist jedes Zeichen ganz in Tinte. */
    green: z.literal(false).optional(),
  })
  .superRefine((overlay, context) => {
    const required = OVERLAY_REQUIRED[overlay.kind];
    if (overlay[required] === undefined) {
      context.addIssue({code: 'custom', path: [required], message: `Einblendung ${overlay.id}: ${overlay.kind} braucht ${required}.`});
    }
    if (overlayTexts(overlay).join('').split('*').length - 1 > 2) {
      context.addIssue({code: 'custom', path: ['text'], message: `Einblendung ${overlay.id}: höchstens ein Marker (*wort*) je Einblendung.`});
    }
    for (const [field, kinds] of Object.entries(OVERLAY_ONLY)) {
      if (overlay[field as keyof typeof overlay] !== undefined && !kinds.includes(overlay.kind)) {
        context.addIssue({code: 'custom', path: [field], message: `Einblendung ${overlay.id}: ${overlay.kind} hat kein ${field}, das ${kinds.length === 1 ? 'hat nur' : 'haben nur'} ${kinds.join(', ')}.`});
      }
    }
    const standsFrom = overlayLastStart(overlay) + OVERLAY_MOVE_FRAMES;
    if (overlay.leaveFrame !== undefined && overlay.leaveFrame < standsFrom) {
      context.addIssue({code: 'custom', path: ['leaveFrame'], message: `Einblendung ${overlay.id} geht ab Bild ${overlay.leaveFrame}, sie steht erst ab Bild ${standsFrom}.`});
    }
    if (isGraphic(overlay.kind) || overlay.kind === 'zeichen') {
      for (const field of OVERLAY_TEXT_FIELDS) {
        if (overlay[field] !== undefined) {
          context.addIssue({code: 'custom', path: [field], message: `Einblendung ${overlay.id}: ${overlay.kind} hat kein ${field}.`});
        }
      }
    }
    if (overlay.kind === 'zeichen' && overlay.size === undefined) {
      context.addIssue({code: 'custom', path: ['size'], message: `Einblendung ${overlay.id}: zeichen braucht size.`});
    }
    for (const message of overlay.svg !== undefined ? signIssues(overlay.svg, overlay.size) : []) {
      context.addIssue({code: 'custom', path: ['svg'], message: `Einblendung ${overlay.id}: ${message}`});
    }
    for (const message of overlay.table ? tableIssues(overlay.frame, overlay.table, overlay.markerFrame) : []) {
      context.addIssue({code: 'custom', path: ['table'], message: `Einblendung ${overlay.id}: ${message}`});
    }
    for (const message of overlay.bars ? barIssues(overlay.frame, overlay.bars, overlay.markedBar, overlay.markerFrame) : []) {
      context.addIssue({code: 'custom', path: ['bars'], message: `Einblendung ${overlay.id}: ${message}`});
    }
    for (const message of overlay.stack ? stackIssues(overlay.frame, overlay.stack, overlay.markedSection, overlay.markerFrame) : []) {
      context.addIssue({code: 'custom', path: ['stack'], message: `Einblendung ${overlay.id}: ${message}`});
    }
    for (const message of overlay.chart ? chartIssues(overlay.frame, overlay.chart, overlay.markedPoint, overlay.markerFrame) : []) {
      context.addIssue({code: 'custom', path: ['chart'], message: `Einblendung ${overlay.id}: ${message}`});
    }
    for (const message of overlay.shapes ? shapeIssues(overlay.frame, overlay.shapes, overlay.markerFrame) : []) {
      context.addIssue({code: 'custom', path: ['shapes'], message: `Einblendung ${overlay.id}: ${message}`});
    }
  });
export type ExplainerOverlay = z.infer<typeof explainerOverlaySchema>;

/** Befunde zu einer Tabelle: Felder passend zu den Spalten, Stichworte einzeilig, Teile nicht vor ihrem Blatt, Marker nach seinem Feld. */
function tableIssues(frame: number, table: ExplainerTable, markerFrame: number | undefined): string[] {
  const issues: string[] = [];
  const columns = table.head.length;
  table.rows.forEach((row, index) => {
    if (row.length !== columns) issues.push(`Zeile ${index} hat ${row.length} Felder, die Tabelle ${columns} Spalten.`);
  });
  if (table.widths.length !== columns) issues.push(`Die Tabelle hat ${columns} Spalten, aber ${table.widths.length} Breiten.`);
  if (table.headFrames.length !== columns) issues.push(`Die Tabelle hat ${columns} Spalten, für den Kopf stehen ${table.headFrames.length} Bilder.`);
  if (table.cellFrames.length !== table.rows.length || table.cellFrames.some((row) => row.length !== columns)) {
    issues.push(`Die Tabelle hat ${table.rows.length} Zeilen zu ${columns} Feldern, die Bilder der Felder ${table.cellFrames.length} ${table.cellFrames.length === 1 ? 'Zeile' : 'Zeilen'}.`);
  }
  for (const [row, column] of table.gaps) {
    if (row < 0 || row >= table.rows.length || column < 0 || column >= columns) issues.push(`Lücke ${row}, ${column} ist kein Feld der Tabelle.`);
  }
  const texts = [...table.head, ...table.rows.flat()];
  for (const text of texts) {
    if (text.includes('\n')) issues.push(`„${text.split('\n')[0]} …“: ein Feld ist ein Stichwort in einer Zeile.`);
    for (const sign of TABLE_SIGNS) if (text.includes(sign) && text !== sign) issues.push(`„${text}“: das Zeichen ${sign} steht allein in seinem Feld.`);
  }
  if (texts.join('').split('*').length - 1 > 2) issues.push('höchstens ein Marker (*wort*) je Einblendung.');
  const parts = [...table.headFrames.map((at, column) => ({at, name: `Kopf ${column}`})), ...table.cellFrames.flatMap((row, r) => row.map((at, c) => ({at, name: `Feld ${r}, ${c}`})))];
  for (const part of parts) if (part.at < frame) issues.push(`${part.name} erscheint auf Bild ${part.at}, vor dem Blatt (Bild ${frame}).`);
  const marked = table.head.findIndex((text) => text.includes('*'));
  const markedAt = marked >= 0 ? table.headFrames[marked] : table.rows.flatMap((row, r) => row.map((text, c) => (text.includes('*') ? table.cellFrames[r]?.[c] : undefined))).find((at) => at !== undefined);
  issues.push(...markerIssues(markedAt, markerFrame, 'ein Feld mit *wort*'));
  return issues;
}

/** Befunde zu einem Balkenbild: Balken nicht vor ihrem Blatt, Marker an einem Balken, den es gibt, und erst, wenn er steht. */
function barIssues(frame: number, bars: readonly ExplainerBar[], markedBar: number | undefined, markerFrame: number | undefined): string[] {
  const issues = bars.filter((bar) => bar.frame < frame).map((bar) => `Balken „${bar.label}“ wächst ab Bild ${bar.frame}, vor dem Blatt (Bild ${frame}).`);
  if (markedBar !== undefined && markedBar >= bars.length) issues.push(`Marker an Balken ${markedBar}, das Bild hat ${bars.length} Balken.`);
  issues.push(...markerIssues(markedBar !== undefined ? bars[markedBar]?.frame : undefined, markerFrame, 'markedBar'));
  return issues;
}

/** Eine Bezeichnung im Bild ist ein Stichwort in einer Zeile; der Marker sitzt am Abschnitt oder am Punkt, nicht im Text. */
function labelIssues(texts: readonly string[], marker: string): string[] {
  return texts.flatMap((text) => [
    ...(text.includes('\n') ? [`„${text.split('\n')[0]} …“: eine Bezeichnung ist ein Stichwort in einer Zeile.`] : []),
    ...(text.includes('*') ? [`„${text}“: der Marker steht nicht im Text, sondern über ${marker}.`] : []),
  ]);
}

/**
 * Befunde zu einem gestapelten Balken: je Abschnitt Breite und Zeile für jeden Stand, ohne Breite keine Zeile,
 * Abschnitte von links nach rechts nach dem Blatt, Wechsel erst, wenn alle stehen, nacheinander, Herausgenommenes
 * kommt nicht zurück, Marker an einem Abschnitt, der bleibt, erst wenn er steht.
 */
function stackIssues(frame: number, stack: ExplainerStack, markedSection: number | undefined, markerFrame: number | undefined): string[] {
  const issues: string[] = [];
  const states = stack.changeFrames.length + 1;
  const counts = new Set(stack.sections.flatMap((section) => [section.widths.length, section.rows.length]));
  if (counts.size === 1 && !counts.has(states)) issues.push(`Der Balken hat ${[...counts][0]} Stände, aber ${stack.changeFrames.length} Wechsel.`);
  stack.sections.forEach((section, index) => {
    const name = `Abschnitt „${section.label}“`;
    const expected = counts.size === 1 ? [...counts][0] : states;
    if (section.widths.length !== expected) issues.push(`${name} hat ${section.widths.length} Breiten für ${expected} Stände.`);
    if (section.rows.length !== expected) issues.push(`${name} hat ${section.rows.length} Zeilen für ${expected} Stände.`);
    if (section.values && section.values.length !== expected) issues.push(`${name} hat ${section.values.length} Werte für ${expected} Stände.`);
    section.widths.forEach((width, state) => {
      if (state < section.rows.length && (width === 0) !== (section.rows[state] === null)) {
        issues.push(`${name} hat in Stand ${state} ${width === 0 ? 'ohne Breite eine Zeile' : 'eine Breite, aber keine Zeile'}; ohne Breite hat er keine Zeile.`);
      }
      if (state > 0 && width > 0 && section.widths[state - 1] === 0) issues.push(`${name} ist in Stand ${state - 1} herausgenommen und kommt nicht zurück.`);
    });
    if (section.widths[0] === 0) issues.push(`${name} hat im ersten Stand keine Breite.`);
    if (section.frame < frame) issues.push(`${name} wächst ab Bild ${section.frame}, vor dem Blatt (Bild ${frame}).`);
    const before = stack.sections[index - 1];
    if (before && section.frame < before.frame) issues.push(`${name} wächst ab Bild ${section.frame}, vor Abschnitt „${before.label}“ (Bild ${before.frame}); der Balken wächst von links nach rechts.`);
  });
  issues.push(...labelIssues(stack.sections.map((section) => section.label), 'markedSection'));
  const last = stack.sections.reduce((latest, section) => (section.frame > latest.frame ? section : latest), stack.sections[0]);
  stack.changeFrames.forEach((at, index) => {
    const earliest = index === 0 ? last.frame + OVERLAY_MOVE_FRAMES : stack.changeFrames[index - 1] + OVERLAY_MOVE_FRAMES;
    if (at < earliest) {
      issues.push(index === 0 ? `Der Wechsel auf Bild ${at} kommt zu früh: Abschnitt „${last.label}“ steht erst ab Bild ${earliest}.` : `Wechsel ${index} auf Bild ${at} kommt vor dem Ende des Wechsels davor (Bild ${earliest}).`);
    }
  });
  if (markedSection !== undefined && markedSection >= stack.sections.length) {
    issues.push(`Marker an Abschnitt ${markedSection}, der Balken hat ${stack.sections.length} Abschnitte.`);
  }
  const marked = markedSection !== undefined ? stack.sections[markedSection] : undefined;
  if (marked?.widths.includes(0)) issues.push(`Der Marker sitzt an Abschnitt „${marked.label}“, der herausgenommen wird.`);
  // Der Marker wächst nach der letzten Bewegung seines Abschnitts: Erscheinen oder ein Wechsel, der seine Breite ändert.
  const moves = marked ? [marked.frame, ...stack.changeFrames.filter((_, index) => marked.widths[index + 1] !== marked.widths[index])] : [];
  issues.push(...markerIssues(marked ? Math.max(...moves) : undefined, markerFrame, 'markedSection'));
  return issues;
}

/**
 * Befunde zu einem Liniendiagramm: höchstens drei Linien mit gleich vielen Punkten, jede zieht sich nach dem Blatt
 * Schritt für Schritt weiter bis ans Ende, der Wert am Punkt steht erst, wenn die Linie ihn erreicht, der Marker danach.
 */
function chartIssues(frame: number, chart: ExplainerChart, markedPoint: z.infer<typeof explainerMarkedPointSchema> | undefined, markerFrame: number | undefined): string[] {
  const issues: string[] = [];
  if (chart.lines.length > CHART_MAX_LINES) issues.push(`Ein Liniendiagramm hat höchstens ${CHART_MAX_LINES} Linien, dieses ${chart.lines.length}.`);
  const count = chart.lines[0].points.length;
  for (const line of chart.lines) {
    const name = `Linie „${line.label}“`;
    if (line.points.length !== count) issues.push(`${name} hat ${line.points.length} Punkte, die erste Linie ${count}.`);
    let reached = 0;
    let previous = frame;
    for (const step of line.steps) {
      if (step.frame < frame) issues.push(`${name} zieht sich ab Bild ${step.frame}, vor dem Blatt (Bild ${frame}).`);
      else if (step.frame < previous) issues.push(`${name} zieht sich ab Bild ${step.frame}, vor ihrem Schritt davor (Bild ${previous}).`);
      if (step.to <= reached) issues.push(`${name} zieht sich bis Punkt ${step.to}, steht aber schon bis Punkt ${reached}.`);
      reached = Math.max(reached, step.to);
      previous = Math.max(previous, step.frame);
    }
    if (reached !== line.points.length - 1) issues.push(`${name} endet bei Punkt ${reached}; ihr letzter Schritt zieht sie bis Punkt ${line.points.length - 1}.`);
  }
  issues.push(...labelIssues([...chart.lines.map((line) => line.label), ...chart.axis.map((tick) => tick.label), ...(chart.unit ? [chart.unit] : [])], 'markedPoint'));
  const line = markedPoint ? chart.lines[markedPoint.line] : undefined;
  if (markedPoint && (!line || markedPoint.point >= line.points.length)) {
    issues.push(`Marker an Punkt ${markedPoint.point} der Linie ${markedPoint.line}, den es nicht gibt.`);
  }
  const reaching = markedPoint && line ? line.steps.find((step) => step.to >= markedPoint.point) : undefined;
  if (markedPoint && reaching && markedPoint.frame < reaching.frame + OVERLAY_MOVE_FRAMES) {
    issues.push(`Der Wert ${markedPoint.value} steht ab Bild ${markedPoint.frame}, die Linie erreicht seinen Punkt erst ab Bild ${reaching.frame + OVERLAY_MOVE_FRAMES}.`);
  }
  issues.push(...markerIssues(markedPoint ? (reaching?.frame ?? markedPoint.frame) : undefined, markerFrame, 'markedPoint'));
  return issues;
}

/**
 * Befunde zu einem Blatt aus Formen: das erste Blatt öffnet sich mit der Einblendung, jede Gruppe liegt auf einem Blatt,
 * das es gibt, und kommt nicht vor ihm; was nicht mit dem Blatt steht, hat sein Bild und was seine Bewegung braucht;
 * Stichworte in einer Zeile; höchstens eine grüne Stelle, ein Marker im Text oder ein grünes Feld, das ab `markerFrame` wächst.
 */
function shapeIssues(frame: number, shapes: ExplainerShapes, markerFrame: number | undefined): string[] {
  const issues: string[] = [];
  const count = shapes.sheets.length;
  shapes.sheets.forEach((sheet, index) => {
    if (index === 0 && sheet.frame !== frame) issues.push(`das erste Blatt öffnet sich ab Bild ${sheet.frame}, die Einblendung beginnt mit Bild ${frame}.`);
    if (index > 0 && sheet.frame < frame) issues.push(`Blatt ${index} öffnet sich ab Bild ${sheet.frame}, vor der Einblendung (Bild ${frame}).`);
  });
  let markedFrom: number | undefined;
  let marked = 0;
  let green = 0;
  shapes.groups.forEach((group, index) => {
    const sheet = shapes.sheets[group.sheet];
    const word = SHAPE_ENTER_WORD[group.enter];
    if (!sheet) {
      issues.push(`Gruppe ${index} liegt auf Blatt ${group.sheet}, die Einblendung hat ${count} ${count === 1 ? 'Blatt' : 'Blätter'}.`);
      return;
    }
    if (group.enter === 'steht') {
      if (group.frame !== undefined) issues.push(`Gruppe ${index} steht mit ihrem Blatt und hat kein frame.`);
      if (sheet.plain) issues.push(`Gruppe ${index} steht mit ihrem Blatt, aber Blatt ${group.sheet} ist ohne Fläche: Nichts deckt sie auf, sie braucht ihre eigene Bewegung.`);
    } else if (group.frame === undefined) {
      issues.push(`Gruppe ${index} (${word}) braucht frame.`);
    } else if (group.frame < sheet.frame) {
      issues.push(`Gruppe ${index} erscheint ab Bild ${group.frame}, vor ihrem Blatt (Bild ${sheet.frame}).`);
    }
    if (group.enter === 'steigt' && !group.box) issues.push(`Gruppe ${index} steigt und braucht box, den Kasten, aus dem sie steigt.`);
    if (group.enter !== 'steigt' && group.box) issues.push(`Gruppe ${index} (${word}) hat kein box, das hat nur eine Gruppe, die steigt.`);
    if (group.enter !== 'waechst' && group.from) issues.push(`Gruppe ${index} (${word}) hat kein from, das hat nur eine Gruppe, die wächst.`);
    if (group.enter === 'zieht' && !group.items.some((item) => item.shape === 'linie')) issues.push(`Gruppe ${index} zieht, hat aber keine Linie.`);
    if (group.enter === 'waechst' && !group.items.some((item) => item.shape === 'feld')) issues.push(`Gruppe ${index} wächst, hat aber kein Feld.`);
    const from = group.frame ?? sheet.frame;
    for (const item of group.items) {
      if (item.shape === 'text') {
        if (item.text.includes('\n')) issues.push(`„${item.text.split('\n')[0]} …“: ein Stichwort steht in einer Zeile.`);
        const stars = item.text.split('*').length - 1;
        if (stars >= 2) {
          marked += Math.floor(stars / 2);
          markedFrom = from;
        }
      } else if (item.shape === 'feld' && item.fill === 'gruen') {
        green += 1;
        if (group.enter !== 'waechst') issues.push(`das grüne Feld wächst wie ein Marker: Gruppe ${index} ${word}.`);
        else if (group.frame !== undefined && group.frame !== markerFrame) {
          issues.push(`das grüne Feld wächst ab Bild ${group.frame}, markerFrame nennt ${markerFrame === undefined ? 'kein Bild' : `Bild ${markerFrame}`}.`);
        }
        markedFrom = sheet.frame;
      }
    }
  });
  if (marked + green > 1) issues.push('höchstens eine grüne Stelle: ein Marker (*wort*) oder ein grünes Feld.');
  else issues.push(...markerIssues(marked + green === 1 ? markedFrom : undefined, markerFrame, 'ein Text mit *wort* oder ein grünes Feld'));
  return issues;
}

/** Marker und sein Bild gehören zusammen; der Marker wächst frühestens, wenn sein Teil steht, nach einer Pause wie auf den Rahmenkarten. */
function markerIssues(partFrame: number | undefined, markerFrame: number | undefined, marker: string): string[] {
  if (partFrame === undefined) return markerFrame === undefined ? [] : [`markerFrame ohne Marker (${marker}).`];
  if (markerFrame === undefined) return [`Marker ohne markerFrame.`];
  const earliest = partFrame + OVERLAY_MOVE_FRAMES + FRAME_CARD_PAUSE_FRAMES;
  return markerFrame < earliest ? [`der Marker wächst ab Bild ${markerFrame}, sein Teil steht mit Pause erst ab Bild ${earliest}.`] : [];
}

/** Letztes Bild, in dem eine Einblendung noch etwas zeigt, das neu beginnt: Erscheinen, Teile, Marker. */
export function overlayLastStart(overlay: ExplainerOverlay): number {
  const starts = [
    overlay.frame,
    ...(overlay.table ? [...overlay.table.headFrames, ...overlay.table.cellFrames.flat()] : []),
    ...(overlay.bars ?? []).map((bar) => bar.frame),
    ...(overlay.stack ? [...overlay.stack.sections.map((section) => section.frame), ...overlay.stack.changeFrames] : []),
    ...(overlay.chart ? overlay.chart.lines.flatMap((line) => line.steps.map((step) => step.frame)) : []),
    ...(overlay.markedPoint ? [overlay.markedPoint.frame] : []),
    ...(overlay.shapes ? [...overlay.shapes.sheets.map((sheet) => sheet.frame), ...overlay.shapes.groups.flatMap((group) => (group.frame === undefined ? [] : [group.frame]))] : []),
  ];
  const marker = overlayMarkerStart(overlay);
  return Math.max(...starts, ...(marker === null ? [] : [marker]));
}

/** Die Texte einer Einblendung, in denen ein Marker stehen kann. */
function overlayTexts(overlay: {text?: string; label?: string; title?: string; lines?: readonly string[]}): string[] {
  return [overlay.label, overlay.title, overlay.text, ...(overlay.lines ?? [])].filter((text): text is string => text !== undefined);
}

/** Bild, mit dem der Marker einer Einblendung zu wachsen beginnt: nach dem Erscheinen und einer Pause wie auf den Rahmenkarten. Ohne Marker null. */
export function overlayMarkerStart(overlay: ExplainerOverlay): number | null {
  if (isGraphic(overlay.kind)) return overlay.markerFrame ?? null;
  return hasMarker({lines: overlayTexts(overlay)}) ? overlay.frame + OVERLAY_MOVE_FRAMES + FRAME_CARD_PAUSE_FRAMES : null;
}

/**
 * Gesprochene Rahmenkarte einer Szenendatei: Leitfrage oder Zusammenfassung, die der Sprecher spricht. Die Szene hat keine
 * Bühne, ihre Bilder sind leeres Papier, die Karte zeichnet das Studio wie eine stille. build-kamera des CI rechnet aus den
 * Wortzeiten, ab welchem Bild jede Bewegung beginnt: Jede Zeile steigt mit ihrem Stichwort, der Marker wächst nach seiner
 * Zeile, das Blatt der Zusammenfassung öffnet sich mit dem Schnitt (VIDEO.md des CI, Abschnitt 6).
 */
export const explainerSpokenCardSchema = z.strictObject({
  kind: z.enum(['leitfrage', 'zusammenfassung']),
  /** Zeilen wie in der Spalte inhalt der Szenenliste, ein Wort zwischen Sternchen trägt den Marker. */
  lines: z.array(z.string().min(1).max(80)).min(1),
  /** Bild, ab dem jede Zeile steigt. */
  lineFrames: z.array(z.number().int().min(0)).min(1),
  /** Bild, ab dem sich das Blatt der Zusammenfassung öffnet. */
  sheetFrame: z.number().int().min(0).optional(),
  /** Bild, ab dem der Marker wächst, wenn ein Wort ihn trägt. */
  markerFrame: z.number().int().min(0).optional(),
});
export type ExplainerSpokenCard = z.infer<typeof explainerSpokenCardSchema>;

/** Mindestabstand zweier Bewegungen einer Rahmenkarte: eine Bewegung und der Stand dazwischen. */
const FRAME_CARD_STEP_FRAMES = FRAME_CARD_MOVE_FRAMES + FRAME_CARD_PAUSE_FRAMES;

/** Was an einer gesprochenen Rahmenkarte nicht stimmt, als Meldungen in der Sprache der Szenenliste. */
function spokenCardIssues(card: ExplainerSpokenCard, frameCount: number): string[] {
  const issues: string[] = [];
  const asCard = explainerFrameCardSchema.safeParse({kind: card.kind, lines: card.lines});
  if (!asCard.success) issues.push(...asCard.error.issues.map((issue) => issue.message));
  const name = FRAME_CARD_NAMES[card.kind];
  if (card.lineFrames.length !== card.lines.length) {
    const count = card.lineFrames.length === 1 ? '1 Bild' : `${card.lineFrames.length} Bilder`;
    issues.push(`Die Karte hat ${card.lines.length} Zeilen und ${count} in lineFrames: Jede Zeile braucht das Bild, ab dem sie steigt.`);
    return issues;
  }
  if (card.kind === 'zusammenfassung' && card.sheetFrame === undefined) issues.push('Die Zusammenfassung steht auf einem Blatt: sheetFrame nennt das Bild, ab dem es sich öffnet.');
  if (card.kind === 'leitfrage' && card.sheetFrame !== undefined) issues.push(`Die ${name} hat kein Blatt, sheetFrame entfällt.`);
  const markedLine = card.lines.findIndex((line) => /\*[^*]+\*/.test(line));
  if (markedLine >= 0 && card.markerFrame === undefined) issues.push('Ein Wort der Karte trägt den Marker: markerFrame nennt das Bild, ab dem er wächst.');
  if (markedLine < 0 && card.markerFrame !== undefined) issues.push('Kein Wort der Karte trägt den Marker (*Wort*), markerFrame entfällt.');
  card.lineFrames.forEach((frame, index) => {
    if (index > 0 && frame < card.lineFrames[index - 1]) {
      issues.push(`Zeile ${index + 1} steigt auf Bild ${frame}, vor Zeile ${index} (Bild ${card.lineFrames[index - 1]}): Die Zeilen steigen von oben nach unten.`);
    }
  });
  if (markedLine >= 0 && card.markerFrame !== undefined && card.markerFrame < card.lineFrames[markedLine] + FRAME_CARD_STEP_FRAMES) {
    issues.push(`Der Marker wächst auf Bild ${card.markerFrame}, frühestens ${FRAME_CARD_STEP_FRAMES} Bilder nach seiner Zeile (Bild ${card.lineFrames[markedLine] + FRAME_CARD_STEP_FRAMES}).`);
  }
  // Alle Bewegungen nach der Zeit: Zwischen zweien liegt immer eine Bewegung und der Stand, sonst liest die Prüfung fertiger Videos sie als eine.
  const moves = [
    ...(card.sheetFrame !== undefined ? [{subject: 'Das Blatt', object: 'dem Blatt', frame: card.sheetFrame}] : []),
    ...card.lineFrames.map((frame, index) => ({subject: `Zeile ${index + 1}`, object: `Zeile ${index + 1}`, frame})),
    ...(card.markerFrame !== undefined ? [{subject: 'Der Marker', object: 'dem Marker', frame: card.markerFrame}] : []),
  ].sort((a, b) => a.frame - b.frame);
  moves.forEach((move, index) => {
    const before = moves[index - 1];
    if (before && move.frame - before.frame < FRAME_CARD_STEP_FRAMES) {
      issues.push(
        `${move.subject} beginnt auf Bild ${move.frame}, nur ${move.frame - before.frame} Bilder nach ${before.object}: ` +
          `Zwischen zwei Bewegungen liegen ${FRAME_CARD_MOVE_FRAMES} Bilder Bewegung und ${FRAME_CARD_PAUSE_FRAMES} Bilder Stand.`,
      );
    }
  });
  const lastEnd = Math.max(...moves.map((move) => move.frame)) + FRAME_CARD_MOVE_FRAMES;
  if (lastEnd > frameCount) {
    issues.push(`Die Karte bewegt sich bis Bild ${lastEnd}, die Szene hat aber nur ${frameCount} Bilder.`);
  } else if (frameCount - lastEnd < SCENE_END_STILL_FRAMES) {
    issues.push(`Nach der letzten Bewegung (bis Bild ${lastEnd}) steht die Karte ${frameCount - lastEnd} Bilder, nötig sind ${SCENE_END_STILL_FRAMES} wie am Ende jeder Szene.`);
  }
  return issues;
}

/**
 * Szenendatei: alle Bilder einer gezeichneten Szene als SVG und ihre Klänge. Sie entsteht außerhalb des Studios
 * aus der Szenenbeschreibung (Bühne, Figuren, Dinge, Kamera) und wird hier nur gelesen. Hat die Szene eine Stimme,
 * nennt sie die Stücke der Aufnahme mit dem Bild, auf dem jedes einsetzt, und die Zeiten der gesprochenen Wörter.
 * Einblendungen liegen über den Bildern.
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
    /** Stücke der Aufnahme in der Reihenfolge, in der sie zu hören sind. */
    voice: z.array(explainerVoiceSchema).optional(),
    /** Gesprochene Wörter in Sprechfolge, für die Untertitel. */
    words: z.array(explainerWordSchema).optional(),
    /** Einblendungen über den Bildern, in der Reihenfolge ihres Erscheinens. */
    overlays: z.array(explainerOverlaySchema).optional(),
    /** Gesprochene Rahmenkarte: Die Szene zeigt sie statt ihrer Bilder. */
    card: explainerSpokenCardSchema.optional(),
    /** Metapher oder Spezialeffekt: Die Bilder stehen schon in frames, hier steht, welche es sind. */
    effect: explainerEffectSchema.optional(),
    /** CI-Profil, in dessen Farben und Schriften die Bilder gezeichnet sind. Ohne Angabe die Hausfarben. */
    profile: explainerProfileMarkSchema.optional(),
    /** Stand der CI-Bibliothek, mit dem die Bilder gezeichnet sind: Commit und ob daran etwas nicht eingetragen war. */
    library: z.strictObject({commit: z.string().regex(/^[0-9a-f]{40}$/), changed: z.boolean()}).optional(),
  })
  .superRefine((file, context) => {
    if (file.effect && file.effect.to > file.frames.length) {
      context.addIssue({
        code: 'custom',
        path: ['effect', 'to'],
        message: `Der Spezialeffekt ${file.effect.name} reicht bis Bild ${file.effect.to}, die Szene hat aber nur ${file.frames.length} Bilder.`,
      });
    }
    const lengthSec = file.frames.length / EXPLAINER_FORMAT.fps;
    file.sounds.forEach((sound, index) => {
      if (sound.frame >= file.frames.length) {
        context.addIssue({
          code: 'custom',
          path: ['sounds', index, 'frame'],
          message: `Der Klang ${sound.id} setzt auf Bild ${sound.frame} ein, die Szene hat aber nur ${file.frames.length} Bilder.`,
        });
      }
    });
    const voice = file.voice ?? [];
    const words = file.words ?? [];
    let previousEndSec = 0;
    voice.forEach((piece, index) => {
      const path = ['voice', index];
      if (piece.toSec <= piece.fromSec) {
        context.addIssue({code: 'custom', path, message: `Das Stück ${index + 1} der Stimme endet nicht nach seinem Beginn (${seconds(piece.fromSec)} bis ${seconds(piece.toSec)}).`});
        return;
      }
      const startSec = piece.frame / EXPLAINER_FORMAT.fps;
      const endSec = startSec + piece.toSec - piece.fromSec;
      if (endSec > lengthSec + SCENE_TIME_TOLERANCE_SEC) {
        context.addIssue({code: 'custom', path, message: `Das Stück ${index + 1} der Stimme reicht bis ${seconds(endSec)}, die Szene ist aber nur ${seconds(lengthSec)} lang.`});
      }
      if (index > 0 && startSec < previousEndSec - SCENE_TIME_TOLERANCE_SEC) {
        context.addIssue({code: 'custom', path, message: `Das Stück ${index + 1} der Stimme beginnt, bevor Stück ${index} endet.`});
      }
      previousEndSec = endSec;
    });
    if (voice.length > 0 && words.length === 0) {
      context.addIssue({code: 'custom', path: ['words'], message: 'Eine Szene mit Stimme braucht die Zeiten ihrer Wörter für die Untertitel.'});
    }
    if (words.length > 0 && voice.length === 0) {
      context.addIssue({code: 'custom', path: ['voice'], message: 'Die Szene nennt Wortzeiten, aber keine Stimme.'});
    }
    const overlayIds = new Set<string>();
    (file.overlays ?? []).forEach((overlay, index) => {
      const path = ['overlays', index];
      if (overlay.frame >= file.frames.length) {
        context.addIssue({code: 'custom', path, message: `Einblendung ${overlay.id} erscheint auf Bild ${overlay.frame}, die Szene hat aber nur ${file.frames.length} Bilder.`});
      } else if (overlayLastStart(overlay) >= file.frames.length) {
        context.addIssue({code: 'custom', path, message: `Einblendung ${overlay.id} lässt auf Bild ${overlayLastStart(overlay)} noch etwas erscheinen, die Szene hat aber nur ${file.frames.length} Bilder.`});
      }
      if (overlay.leaveFrame !== undefined && overlay.leaveFrame + OVERLAY_MOVE_FRAMES > file.frames.length) {
        context.addIssue({code: 'custom', path, message: `Einblendung ${overlay.id} geht bis Bild ${overlay.leaveFrame + OVERLAY_MOVE_FRAMES}, die Szene hat aber nur ${file.frames.length} Bilder.`});
      }
      if (overlayIds.has(overlay.id)) context.addIssue({code: 'custom', path, message: `Einblendung ${overlay.id} steht zweimal in der Szene.`});
      overlayIds.add(overlay.id);
    });
    words.forEach((word, index) => {
      const path = ['words', index];
      if (word.endSec < word.startSec) {
        context.addIssue({code: 'custom', path, message: `Das Wort „${word.text}“ endet vor seinem Beginn.`});
      }
      if (word.endSec > lengthSec + SCENE_TIME_TOLERANCE_SEC) {
        context.addIssue({code: 'custom', path, message: `Das Wort „${word.text}“ endet bei ${seconds(word.endSec)}, die Szene ist aber nur ${seconds(lengthSec)} lang.`});
      }
      if (index > 0 && word.startSec < words[index - 1].startSec) {
        context.addIssue({code: 'custom', path, message: `Die Wörter stehen nicht in der Reihenfolge, in der sie gesprochen werden („${words[index - 1].text}“ vor „${word.text}“).`});
      }
    });
    if (file.card) {
      for (const message of spokenCardIssues(file.card, file.frames.length)) context.addIssue({code: 'custom', path: ['card'], message});
      if (voice.length === 0) {
        context.addIssue({code: 'custom', path: ['card'], message: 'Eine gesprochene Rahmenkarte braucht die Stimme. Eine stille Karte steht nur in der Szenenliste (Spalte karte).'});
      }
      if ((file.overlays ?? []).length > 0) context.addIssue({code: 'custom', path: ['overlays'], message: 'Eine Rahmenkarte ist das ganze Bild, ohne Einblendungen.'});
    }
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

/** Was der Film zu einer geladenen Szenendatei braucht: wo er die Bilder abholt und, bei einer Szene mit Stimme, die Wortzeiten für die Untertitel. */
export interface ExplainerFilmSource extends ExplainerFilm {
  words?: readonly ExplainerWord[];
  /** Gesprochene Rahmenkarte der Szene. */
  card?: ExplainerSpokenCard;
  /** Kennung der Szene in der Szenendatei. */
  scene?: string;
  /** Spezialeffekt der Szene. */
  effect?: ExplainerEffect;
}

export const captionChunkSchema = z.strictObject({text: z.string().min(1), from: z.number().int().min(0), to: z.number().int().min(1)});
export type CaptionChunk = z.infer<typeof captionChunkSchema>;

const {chapter: _chapterBefore, transition: _transitionBefore, ...sceneShape} = explainerSceneSchema.shape;

export const placedSceneSchema = z.strictObject({
  ...sceneShape,
  startFrame: z.number().int().min(0),
  frames: z.number().int().min(1),
  /** Untertitel, Bilder bezogen auf den Beginn der Szene. */
  captions: z.array(captionChunkSchema),
  /** Bilder einer gezeichneten Szene. Ohne sie zeigt der Film die Tafel. */
  film: explainerFilmSchema.optional(),
  /** Dieses Stück des Films ist eine Kapitelkarte. */
  chapterCard: explainerChapterSchema.optional(),
  /**
   * Dieses Stück des Films ist ein Übergang mit Zweck: Er zeigt das letzte Bild der Szene davor (from) und das erste der
   * nächsten (to), ohne Untertitel und ohne Stimme.
   */
  transitionPiece: z
    .strictObject({
      kind: z.enum(TRANSITION_KINDS),
      out: z.tuple([z.number(), z.number()]).optional(),
      in: z.tuple([z.number(), z.number()]).optional(),
      from: explainerFilmSchema,
      to: explainerFilmSchema,
      /** Ein Effekt hat eines der beiden Bilder gezeichnet: Es darf bis zum unteren Rand reichen und bleibt im Übergang ganz. */
      whole: z.literal(true).optional(),
    })
    .optional(),
  /** Adresse der Videodatei eines Einspielers. */
  clipSrc: z.string().min(1).optional(),
  /** Adresse der Wortmarke eines Abspanns. */
  frameImageSrc: z.string().min(1).optional(),
  /**
   * Gesprochene Rahmenkarte: Bild, ab dem jede ihrer Bewegungen beginnt, in der Folge von frameCardMovements (Blatt, Zeilen,
   * Marker). Ohne sie folgen die Bewegungen einer stillen Karte im festen Takt.
   */
  cardFrames: z.array(z.number().int().min(0)).optional(),
});
export type PlacedScene = z.infer<typeof placedSceneSchema>;

export const explainerPropsSchema = z.strictObject({
  title: z.string(),
  durationInFrames: z.number().int().min(1),
  design: explainerDesignSchema,
  scenes: z.array(placedSceneSchema).min(1),
  /**
   * Untertitel stehen nie im Bild, nur in der SRT-Datei neben dem Film (VIDEO.md des CI, Abschnitt 2, entschieden am
   * 18. 12. 2026). true zeichnet sie zusätzlich ins Bild, nur für eine Prüffassung zum Durchsehen.
   */
  captionsInPicture: z.boolean().optional(),
});
export type ExplainerProps = z.infer<typeof explainerPropsSchema>;

const REQUIRED_COLUMNS = ['szene', 'abschnitt', 'dauer_geplant_s', 'bild', 'animation', 'inhalt'] as const;

/**
 * Liest die Szenenliste. Erwartet eine Kopfzeile mit mindestens den Spalten szene, abschnitt, dauer_geplant_s,
 * bild, animation und inhalt. Die Spalte datei_vertonung nennt die Textdatei der Szene; readText liefert deren Inhalt
 * oder null, wenn es sie nicht gibt. Die Spalte szenendatei nennt, wo es sie gibt, die gezeichnete Szene. Die Spalte
 * kapitel setzt an der ersten Szene eines Teils eine Kapitelkarte davor, etwa „1 · Planen“, die Spalte kapitel_klang
 * auf Wunsch ihren Klang.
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
  const scenes = lines.slice(1).map((line, row) => {
    const cells = line.split('\t');
    const id = column(cells, 'szene');
    const duration = Number(column(cells, 'dauer_geplant_s').replace(',', '.'));
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error(`Szene ${id || row + 1}: Die geplante Dauer fehlt oder ist keine positive Zahl.`);
    }
    const file = column(cells, 'datei_vertonung');
    const text = file ? (readText(file) ?? '') : '';
    const sceneFile = column(cells, 'szenendatei');
    const chapter = parseChapter(id || String(row + 1), column(cells, 'kapitel'), column(cells, 'kapitel_klang'));
    const clip = parseClip(id || String(row + 1), cells, column);
    const frameCard = clip ? undefined : parseFrameCard(id || String(row + 1), cells, column, sceneFile);
    const transition = parseTransition(id || String(row + 1), cells, column);
    const music = column(cells, 'musik');
    const pictureText = column(cells, 'im_bild');
    const parsed = explainerSceneSchema.safeParse({
      id,
      section: column(cells, 'abschnitt'),
      durationSec: duration,
      picture: column(cells, 'bild'),
      animation: column(cells, 'animation'),
      content: column(cells, 'inhalt'),
      text: text.replace(/\s+/g, ' ').trim(),
      ...(sceneFile ? {sceneFile} : {}),
      ...(chapter ? {chapter} : {}),
      ...(frameCard ? {frameCard} : {}),
      ...(clip ? {clip} : {}),
      ...(transition ? {transition} : {}),
      ...(music ? {music} : {}),
      ...(pictureText ? {pictureText} : {}),
    });
    if (!parsed.success) throw new Error(`Szene ${id || row + 1}: ${formatIssues(parsed.error)}`);
    return parsed.data;
  });
  checkClipPlaces(scenes);
  return scenes;
}

/** Einspieler aus den Spalten karte (intro oder outro) und karte_film, oder undefined ohne Einspieler. */
function parseClip(sceneId: string, cells: string[], column: (cells: string[], name: string) => string): ExplainerClip | undefined {
  const kind = EXPLAINER_CLIP_KINDS.find((name) => name === column(cells, 'karte'));
  const file = column(cells, 'karte_film');
  if (kind === undefined) {
    if (file) throw new Error(`Szene ${sceneId}: In der Spalte karte_film steht etwas, aber in der Spalte karte weder intro noch outro.`);
    return undefined;
  }
  if (!file) throw new Error(`Szene ${sceneId}: Das ${CLIP_NAMES[kind]} braucht seine Videodatei in der Spalte karte_film, relativ zur Szenenliste.`);
  const extra = ['inhalt', 'datei_vertonung', 'szenendatei', 'kapitel', 'kapitel_klang', 'karte_klang', 'karte_bild', 'uebergang'].filter((name) => column(cells, name));
  if (extra.length > 0) {
    throw new Error(`Szene ${sceneId}: Das ${CLIP_NAMES[kind]} ist ein fertiger Film mit Bild und Ton. Hier bleibt leer: ${extra.join(', ')}.`);
  }
  return {kind, file};
}

/**
 * Das Intro steht ganz am Anfang, das Outro ganz am Ende. Nach dem Intro bleibt der Titel still, es endet mit derselben
 * Holzmarke. Vor dem Outro zeigt der Abspann still nur seine Zeilen: Wortmarke, Claim und Klang kommen im Outro.
 */
function checkClipPlaces(scenes: readonly ExplainerScene[]): void {
  scenes.forEach((scene, index) => {
    if (scene.clip?.kind === 'intro' && index > 0) throw new Error(`Szene ${scene.id}: Das Intro steht in der ersten Zeile der Szenenliste.`);
    if (scene.clip?.kind === 'outro' && index < scenes.length - 1) throw new Error(`Szene ${scene.id}: Das Outro steht in der letzten Zeile der Szenenliste.`);
  });
  if (scenes.every((scene) => scene.clip !== undefined)) throw new Error('Die Szenenliste enthält nur Einspieler und keine Szene.');
  const title = scenes.find((scene) => scene.frameCard?.kind === 'titel');
  if (scenes[0].clip?.kind === 'intro' && title?.frameCard?.sound !== undefined) {
    throw new Error(`Szene ${title.id}: Nach dem Intro bleibt der Titel still. Die Spalte karte_klang bleibt dort leer.`);
  }
  const outro = scenes[scenes.length - 1].clip?.kind === 'outro';
  for (const {id, frameCard} of scenes) {
    if (frameCard?.kind !== 'abspann') continue;
    if (!outro && frameCard.image === undefined) {
      throw new Error(`Szene ${id}: Der Abspann braucht die Wortmarke in der Spalte karte_bild, eine Bilddatei relativ zur Szenenliste. Nur vor einem Outro steht er ohne sie.`);
    }
    if (outro && (frameCard.image !== undefined || frameCard.sound !== undefined)) {
      throw new Error(`Szene ${id}: Vor dem Outro zeigt der Abspann still nur seine Zeilen, Wortmarke und Klang kommen im Outro. Die Spalten karte_bild und karte_klang bleiben dort leer.`);
    }
  }
}

/** Rahmenkarte aus den Spalten karte, inhalt, karte_klang und karte_bild, oder undefined ohne Karte. */
function parseFrameCard(
  sceneId: string,
  cells: string[],
  column: (cells: string[], name: string) => string,
  sceneFile: string,
): ExplainerFrameCard | undefined {
  const kind = column(cells, 'karte');
  const sound = column(cells, 'karte_klang');
  const image = column(cells, 'karte_bild');
  if (!kind) {
    if (sound || image) throw new Error(`Szene ${sceneId}: In den Spalten karte_klang oder karte_bild steht etwas, aber in der Spalte karte keine Rahmenkarte.`);
    return undefined;
  }
  if (!(FRAME_CARD_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`Szene ${sceneId}: In der Spalte karte steht „${kind}“. Möglich sind titel, leitfrage, zusammenfassung und abspann, für einen Einspieler intro und outro.`);
  }
  // Leitfrage und Zusammenfassung können gesprochen werden, dann nennt die Szenendatei Stimme und Takt.
  if (sceneFile && (kind === 'titel' || kind === 'abspann')) {
    throw new Error(`Szene ${sceneId}: Titel und Abspann bleiben still und haben keine Szenendatei. Die Spalte szenendatei bleibt dort leer.`);
  }
  const lines = column(cells, 'inhalt').split('|').map((line) => line.trim()).filter(Boolean);
  const parsed = explainerFrameCardSchema.safeParse({kind, lines, ...(sound ? {sound} : {}), ...(image ? {image} : {})});
  if (!parsed.success) throw new Error(`Szene ${sceneId}: ${parsed.error.issues.map((issue) => issue.message).join(' ')}`);
  return parsed.data;
}

/** Übergang aus den Spalten uebergang, uebergang_aus und uebergang_in, oder undefined ohne Übergang. */
function parseTransition(sceneId: string, cells: string[], column: (cells: string[], name: string) => string): ExplainerTransition | undefined {
  const kind = column(cells, 'uebergang');
  const outCell = column(cells, 'uebergang_aus');
  const inCell = column(cells, 'uebergang_in');
  if (!kind) {
    if (outCell || inCell) {
      throw new Error(`Szene ${sceneId}: In den Spalten uebergang_aus oder uebergang_in steht ein Ziel, aber in der Spalte uebergang kein Übergang.`);
    }
    return undefined;
  }
  if (!(TRANSITION_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`Szene ${sceneId}: In der Spalte uebergang steht „${kind}“. Möglich sind ${TRANSITION_KINDS.join(', ')}.`);
  }
  let out: [number, number] | undefined;
  let into: [number, number] | undefined;
  try {
    out = parseTransitionPoint(outCell);
    into = parseTransitionPoint(inCell);
  } catch (error) {
    throw new Error(`Szene ${sceneId}: ${(error as Error).message}`);
  }
  const parsed = explainerTransitionSchema.safeParse({kind, ...(out ? {out} : {}), ...(into ? {in: into} : {})});
  if (!parsed.success) throw new Error(`Szene ${sceneId}: ${parsed.error.issues.map((issue) => issue.message).join(' ')}`);
  return parsed.data;
}

/** Schrittzahl, auf Wunsch ein Trennzeichen (·, :, ., -), dann der Zwischentitel. */
const CHAPTER_CELL = /^(\d{1,2})\s*[·:.\-–]?\s*([^\s·:.\-–].*)$/;

/** Kapitelkarte aus den Spalten kapitel und kapitel_klang, oder undefined ohne Karte. */
function parseChapter(sceneId: string, cell: string, sound: string): ExplainerChapter | undefined {
  if (!cell) {
    if (sound) throw new Error(`Szene ${sceneId}: In der Spalte kapitel_klang steht ein Klang, aber in der Spalte kapitel keine Kapitelkarte.`);
    return undefined;
  }
  const match = CHAPTER_CELL.exec(cell);
  if (!match) throw new Error(`Szene ${sceneId}: Die Kapitelkarte braucht eine Schrittzahl und einen Zwischentitel, etwa „1 · Planen“.`);
  return {number: match[1], title: match[2].trim(), ...(sound ? {sound} : {})};
}

/** Bricht einen Untertitel an Wortgrenzen in Zeilen von höchstens `charsPerLine` Zeichen um. Ein längeres Wort steht allein. */
export function captionLines(text: string, charsPerLine: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of splitReadingWords(text)) {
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
  const words = splitReadingWords(readingText(text));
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

/** Ein Untertitel bleibt stehen, bis der nächste kommt, wenn die Pause dazwischen höchstens so lang ist. So blitzt in Satzpausen nichts leer auf. */
export const CAPTION_HOLD_GAP_SEC = 1;
/** Nach einer längeren Pause verschwindet ein Untertitel so lange nach seinem letzten Wort. */
export const CAPTION_AFTER_LAST_WORD_SEC = 0.5;

const SENTENCE_END = /[.!?…]["“”»«]?$/;
const CLAUSE_END = /[,:;–]$/;

/**
 * Teilt einen Satz in Untertitel von höchstens zwei Zeilen: Wörter kommen dazu, solange es passt. Passt das nächste nicht
 * mehr, endet der Untertitel hinter dem letzten Komma, Doppelpunkt, Semikolon oder Gedankenstrich ab dem dritten Wort,
 * sonst vor dem Wort, das nicht mehr passt.
 */
function captionBlocks(sentence: readonly ExplainerWord[], charsPerLine: number): ExplainerWord[][] {
  const blocks: ExplainerWord[][] = [];
  let current: ExplainerWord[] = [];
  const fits = (candidate: readonly ExplainerWord[]) => captionLines(candidate.map((word) => word.text).join(' '), charsPerLine).length <= 2;
  for (const word of sentence) {
    if (current.length > 0 && !fits([...current, word])) {
      let cut = current.length;
      for (let j = current.length - 1; j >= 2; j--) {
        if (CLAUSE_END.test(current[j].text)) {
          cut = j + 1;
          break;
        }
      }
      blocks.push(current.slice(0, cut));
      current = [...current.slice(cut), word];
    } else {
      current.push(word);
    }
  }
  if (current.length > 0) blocks.push(current);
  return blocks;
}

/**
 * Untertitel aus den Wortzeiten einer Szene mit Stimme. Jeder Satz beginnt einen neuen Untertitel, ein langer Satz wird
 * in mehrere von höchstens zwei Zeilen geteilt (captionBlocks). Ein Untertitel erscheint hart mit seinem ersten Wort und
 * bleibt bis zum nächsten stehen, wenn die Pause bis dahin höchstens CAPTION_HOLD_GAP_SEC dauert. Sonst verschwindet er
 * CAPTION_AFTER_LAST_WORD_SEC nach seinem letzten Wort, spätestens mit dem Ende der Szene. Jahre und Tage stehen als Ziffern
 * da (readingWords).
 */
export function captionsFromWords(words: readonly ExplainerWord[], frames: number, fps: number, charsPerLine: number): CaptionChunk[] {
  if (words.length === 0 || frames < 1) return [];
  const sentences: ExplainerWord[][] = [];
  let sentence: ExplainerWord[] = [];
  for (const word of readingWords(words)) {
    sentence.push(word);
    if (SENTENCE_END.test(word.text)) {
      sentences.push(sentence);
      sentence = [];
    }
  }
  if (sentence.length > 0) sentences.push(sentence);
  const blocks = sentences.flatMap((entry) => captionBlocks(entry, charsPerLine)).map((block) => ({
    text: block.map((word) => word.text).join(' '),
    from: Math.min(Math.round(block[0].startSec * fps), frames - 1),
    lastWordEnd: block[block.length - 1].endSec * fps,
  }));
  return blocks.map((block, index) => {
    const next = index + 1 < blocks.length ? blocks[index + 1].from : frames;
    const to = next - block.lastWordEnd <= CAPTION_HOLD_GAP_SEC * fps ? next : Math.round(block.lastWordEnd + CAPTION_AFTER_LAST_WORD_SEC * fps);
    return {text: block.text, from: block.from, to: Math.max(block.from + 1, Math.min(to, frames))};
  });
}

/** Wo der Film einen Einspieler abholt und wie viele Bilder er hat. */
export interface ExplainerClipSource {
  src: string;
  frames: number;
}

/**
 * Legt die Szenen hintereinander auf ganze Bilder. Jede Szene ist mindestens ein Bild lang.
 * Eine gezeichnete Szene ist so lang wie ihre Bilder, die geplante Dauer gilt dann nicht. `films` nennt zu jeder
 * Szenendatei aus der Szenenliste, wo der Film ihre Bilder abholt, und bei einer Szene mit Stimme die Wortzeiten:
 * Die Untertitel kommen dann aus ihnen, sonst sind sie aus dem Sprechertext geschätzt. Hat eine Szene eine
 * Kapitelkarte, steht die Karte als eigenes Stück davor (Kennung K und Schrittzahl, ohne Untertitel). `clips` nennt zu
 * jedem Einspieler Adresse und Länge.
 */
export function buildExplainerProps(
  title: string,
  scenes: ExplainerScene[],
  design: ExplainerDesign = DEFAULT_EXPLAINER_DESIGN,
  fps: number = EXPLAINER_FORMAT.fps,
  films: ReadonlyMap<string, ExplainerFilmSource> = new Map(),
  images: ReadonlyMap<string, string> = new Map(),
  clips: ReadonlyMap<string, ExplainerClipSource> = new Map(),
): ExplainerProps {
  if (scenes.length === 0) throw new Error('Ein Erklärfilm braucht mindestens eine Szene.');
  const issues = transitionIssues(
    scenes.map((scene) => ({id: scene.id, drawn: scene.sceneFile !== undefined && !scene.frameCard, chapter: scene.chapter !== undefined, ...(scene.transition ? {transition: scene.transition} : {})})),
  );
  issues.push(
    ...effectIssues(
      scenes.map((scene) => {
        const film = scene.sceneFile === undefined ? undefined : films.get(scene.sceneFile);
        return {id: scene.id, scene: film?.scene, frames: film?.frames, transition: scene.transition?.kind, chapter: scene.chapter !== undefined, effect: film?.effect};
      }),
    ),
  );
  if (issues.length > 0) throw new Error(issues.join(' '));
  let startFrame = 0;
  const placed: PlacedScene[] = [];
  for (const {chapter, transition, ...scene} of scenes) {
    if (transition) {
      const before = placed[placed.length - 1]?.film;
      const after = scene.sceneFile === undefined ? undefined : films.get(scene.sceneFile);
      if (before === undefined || after === undefined) throw new Error(`Szene ${scene.id}: Für den Übergang ${transition.kind} fehlen die Bilder einer der beiden Szenen.`);
      const frames = TRANSITION_SPEC[transition.kind].frames;
      const whole = effectAtEdge(films.get(placed[placed.length - 1].sceneFile!), 'last') || effectAtEdge(after, 'first');
      placed.push({
        id: `U${scene.id}`,
        section: scene.section,
        durationSec: frames / fps,
        picture: '',
        animation: '',
        content: transition.kind,
        text: '',
        startFrame,
        frames,
        captions: [],
        transitionPiece: {...transition, from: before, to: {src: after.src, frames: after.frames}, ...(whole ? {whole} : {})},
      });
      startFrame += frames;
    }
    if (chapter) {
      placed.push({
        id: `K${chapter.number}`,
        section: chapter.title,
        durationSec: CHAPTER_CARD_FRAMES / fps,
        picture: '',
        animation: '',
        content: chapter.title,
        text: '',
        startFrame,
        frames: CHAPTER_CARD_FRAMES,
        captions: [],
        chapterCard: chapter,
      });
      startFrame += CHAPTER_CARD_FRAMES;
    }
    if (scene.clip) {
      const source = clips.get(scene.clip.file);
      if (source === undefined) throw new Error(`Szene ${scene.id}: Der Film ${scene.clip.file} wurde nicht geladen.`);
      placed.push({...scene, startFrame, frames: source.frames, captions: [], clipSrc: source.src});
      startFrame += source.frames;
      continue;
    }
    if (scene.frameCard && scene.sceneFile !== undefined) {
      placed.push(placeSpokenCard(scene, scene.frameCard, scene.sceneFile, startFrame, films, fps, design));
      startFrame += placed[placed.length - 1].frames;
      continue;
    }
    if (scene.frameCard) {
      const frames = Math.max(1, Math.round(scene.durationSec * fps));
      const needed = frameCardMinFrames(scene.frameCard);
      if (frames < needed) {
        const seconds = (value: number) => String(Math.round(value * 10) / 10).replace('.', ',');
        throw new Error(
          `Szene ${scene.id}: Die Karte braucht mindestens ${needed} Bilder (${seconds(needed / fps)} s): ` +
            `${frameCardMovements(scene.frameCard)} Bewegungen mit Pausen und ${SCENE_END_STILL_FRAMES} Bilder Stand. Geplant sind ${seconds(scene.durationSec)} s.`,
        );
      }
      const image = scene.frameCard.image;
      const frameImageSrc = image === undefined ? undefined : images.get(image);
      if (image !== undefined && frameImageSrc === undefined) throw new Error(`Szene ${scene.id}: Die Wortmarke ${image} wurde nicht geladen.`);
      placed.push({...scene, startFrame, frames, captions: [], ...(frameImageSrc ? {frameImageSrc} : {})});
      startFrame += frames;
      continue;
    }
    const source = scene.sceneFile === undefined ? undefined : films.get(scene.sceneFile);
    if (scene.sceneFile !== undefined && source === undefined) {
      throw new Error(`Szene ${scene.id}: Die Szenendatei ${scene.sceneFile} wurde nicht geladen.`);
    }
    if (source?.card) {
      throw new Error(`Szene ${scene.id}: Die Szenendatei ${scene.sceneFile} ist eine gesprochene Rahmenkarte. In der Spalte karte steht dann leitfrage oder zusammenfassung.`);
    }
    const film = source ? {src: source.src, frames: source.frames} : undefined;
    const frames = film ? film.frames : Math.max(1, Math.round(scene.durationSec * fps));
    const captions =
      source?.words !== undefined && source.words.length > 0
        ? captionsFromWords(source.words, frames, fps, design.captionCharsPerLine)
        : splitCaptions(scene.text, frames, design.captionCharsPerLine);
    placed.push({...scene, startFrame, frames, captions, ...(film ? {film} : {})});
    startFrame += frames;
  }
  return explainerPropsSchema.parse({title, durationInFrames: startFrame, design, scenes: placed});
}

/**
 * Setzt eine gesprochene Rahmenkarte ein: Länge, Stimme und den Beginn jeder Bewegung aus der Szenendatei, die Untertitel aus
 * den Wortzeiten wie in jeder Szene. Die Szenendatei steht als `film` da, damit ihre Stimme ihren Platz bekommt; gezeichnet
 * wird die Karte, nicht die Bilder der Szene.
 */
function placeSpokenCard(
  scene: Omit<ExplainerScene, 'chapter'>,
  frameCard: ExplainerFrameCard,
  sceneFile: string,
  startFrame: number,
  films: ReadonlyMap<string, ExplainerFilmSource>,
  fps: number,
  design: ExplainerDesign,
): PlacedScene {
  const source = films.get(sceneFile);
  if (source === undefined) throw new Error(`Szene ${scene.id}: Die Szenendatei ${sceneFile} wurde nicht geladen.`);
  const card = source.card;
  if (card === undefined) {
    throw new Error(`Szene ${scene.id}: Die Szenendatei ${sceneFile} hat keine Karte (card). Eine gesprochene Rahmenkarte entsteht mit build-kamera des CI aus einer Szene mit karte.`);
  }
  if (card.kind !== frameCard.kind || card.lines.join(' | ') !== frameCard.lines.join(' | ')) {
    throw new Error(
      `Szene ${scene.id}: Die Karte in der Szenenliste und in der Szenendatei ${sceneFile} unterscheidet sich: ` +
        `${frameCard.kind} „${frameCard.lines.join(' | ')}“ gegen ${card.kind} „${card.lines.join(' | ')}“.`,
    );
  }
  const cardFrames = [...(card.sheetFrame !== undefined ? [card.sheetFrame] : []), ...card.lineFrames, ...(card.markerFrame !== undefined ? [card.markerFrame] : [])];
  const captions = source.words !== undefined && source.words.length > 0 ? captionsFromWords(source.words, source.frames, fps, design.captionCharsPerLine) : [];
  return {...scene, startFrame, frames: source.frames, captions, film: {src: source.src, frames: source.frames}, cardFrames};
}

/**
 * Ein Klang an seiner Stelle im Film. `file` steht noch so da wie in der Szenendatei, relativ zu ihr. Der Klang einer
 * Kapitelkarte hat keine Szenendatei, seine Datei steht relativ zur Szenenliste.
 */
export interface PlacedExplainerSound extends Omit<ExplainerSound, 'frame'> {
  sceneId: string;
  sceneFile?: string;
  /** Bild im Film, auf dem der Klang einsetzt. */
  startFrame: number;
}

/** Kennung eines Klangs aus seinem Dateinamen, etwa transition_chapter aus ../klang/transition_chapter.mp3. */
function soundIdOf(file: string): string {
  return (file.split(/[\\/]/).pop() ?? file).replace(/\.[^.]+$/, '') || file;
}

/** Legt die Klänge aller gezeichneten Szenen und Kapitelkarten auf ihre Bilder im Film, nach der Zeit geordnet. */
export function placeExplainerSounds(props: Pick<ExplainerProps, 'scenes'>, soundsOf: (sceneFile: string) => readonly ExplainerSound[]): PlacedExplainerSound[] {
  const placed: PlacedExplainerSound[] = [];
  for (const scene of props.scenes) {
    if (scene.chapterCard?.sound !== undefined) {
      const file = scene.chapterCard.sound;
      placed.push({sceneId: scene.id, id: soundIdOf(file), file, levelDb: CHAPTER_SOUND_LEVEL_DB, startFrame: scene.startFrame});
    }
    if (scene.frameCard?.sound !== undefined) {
      const file = scene.frameCard.sound;
      placed.push({sceneId: scene.id, id: soundIdOf(file), file, levelDb: FRAME_SOUND_LEVEL_DB, startFrame: scene.startFrame});
    }
    if (scene.clip !== undefined) {
      const file = scene.clip.file;
      placed.push({sceneId: scene.id, id: soundIdOf(file), file, levelDb: CLIP_SOUND_LEVEL_DB, startFrame: scene.startFrame});
    }
    if (scene.sceneFile === undefined || scene.film === undefined) continue;
    for (const {frame, ...sound} of soundsOf(scene.sceneFile)) {
      placed.push({...sound, sceneId: scene.id, sceneFile: scene.sceneFile, startFrame: scene.startFrame + frame});
    }
  }
  return placed.sort((a, b) => a.startFrame - b.startFrame);
}

/** Ein Stück der Stimme an seiner Stelle im Film. `file` steht noch so da wie in der Szenendatei. */
export interface PlacedExplainerVoice extends Omit<ExplainerVoice, 'frame'> {
  sceneId: string;
  sceneFile: string;
  /** Bild im Film, auf dem das Stück einsetzt. */
  startFrame: number;
}

/** Legt die Stücke der Stimme aller gezeichneten Szenen auf ihre Bilder im Film. */
export function placeExplainerVoice(props: Pick<ExplainerProps, 'scenes'>, voiceOf: (sceneFile: string) => readonly ExplainerVoice[]): PlacedExplainerVoice[] {
  const placed: PlacedExplainerVoice[] = [];
  for (const scene of props.scenes) {
    if (scene.sceneFile === undefined || scene.film === undefined) continue;
    for (const {frame, ...piece} of voiceOf(scene.sceneFile)) {
      placed.push({sceneId: scene.id, sceneFile: scene.sceneFile, ...piece, startFrame: scene.startFrame + frame});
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
/**
 * Die Untertitel des ganzen Films als SRT-Einträge: dieselben Stücke und Zeilenumbrüche wie im Bild, die Zeiten in
 * Sekunden ab Beginn des Films. Kapitelkarten und stille Rahmenkarten haben keine Untertitel und tragen nichts bei,
 * eine gesprochene Leitfrage oder Zusammenfassung trägt ihre bei wie jede Szene mit Stimme.
 */
export function explainerSrtCues(props: Pick<ExplainerProps, 'scenes' | 'design'>, fps: number = EXPLAINER_FORMAT.fps): SrtCue[] {
  return props.scenes.flatMap((scene) =>
    scene.captions.map((chunk) => ({
      start: (scene.startFrame + chunk.from) / fps,
      end: (scene.startFrame + chunk.to) / fps,
      lines: captionLines(chunk.text, props.design.captionCharsPerLine),
    })),
  );
}

/**
 * Transkript eines Films zum Lesen: ganze Sätze mit ihrer Anfangszeit, je Szene ein Absatz, geordnet nach Kapiteln. `picture`
 * beschreibt für blinde Menschen, was nur im Bild steht; eine stumme Szene mit Beschreibung ist ein Absatz ohne Sätze.
 */
export interface ExplainerTranscript {
  title: string;
  chapters: {startSec: number; title: string; paragraphs: {picture?: string; sentences: {startSec: number; text: string}[]}[]}[];
}

const FRAME_CARD_CHAPTER: Partial<Record<ExplainerFrameCard['kind'], string>> = {leitfrage: 'Leitfrage', zusammenfassung: 'Zusammenfassung'};

/**
 * Bildet das Transkript aus denselben Untertiteln wie explainerSrtCues, damit beide Wort für Wort gleich sind. Ein Kapitel
 * beginnt mit seiner Karte, auch Leitfrage und Zusammenfassung sind eines. Kapitel ohne Text bleiben stehen: Sie sind Ziele im
 * Abspieler.
 */
export function explainerTranscript(props: Pick<ExplainerProps, 'title' | 'scenes'>, fps: number = EXPLAINER_FORMAT.fps): ExplainerTranscript {
  const chapters: ExplainerTranscript['chapters'] = [];
  for (const scene of props.scenes) {
    const heading = scene.chapterCard?.title ?? (scene.frameCard && FRAME_CARD_CHAPTER[scene.frameCard.kind]);
    if (heading !== undefined) chapters.push({startSec: scene.startFrame / fps, title: heading, paragraphs: []});
    const sentences: {startSec: number; text: string}[] = [];
    let open = false;
    for (const chunk of scene.captions) {
      for (const word of splitReadingWords(chunk.text)) {
        if (open) sentences[sentences.length - 1].text += ` ${word}`;
        else sentences.push({startSec: (scene.startFrame + chunk.from) / fps, text: word});
        open = !SENTENCE_END.test(word);
      }
    }
    if (sentences.length === 0 && scene.pictureText === undefined) continue;
    if (chapters.length === 0) chapters.push({startSec: 0, title: 'Beginn', paragraphs: []});
    chapters[chapters.length - 1].paragraphs.push({...(scene.pictureText !== undefined ? {picture: scene.pictureText} : {}), sentences});
  }
  return {title: props.title, chapters};
}

export function captionAt(scene: Pick<PlacedScene, 'captions'>, frameInScene: number): CaptionChunk | null {
  return scene.captions.find((chunk) => frameInScene >= chunk.from && frameInScene < chunk.to) ?? null;
}
