import {z} from 'zod';
import type {ExplainerProps} from './explainer';
import type {LibraryResponse} from './library';

/**
 * Der Editor der Bibliothek: was sich an einer Szene ändern lässt. Gerechnet wird im Ordner der Erklärfilme
 * (szenenaenderung.py), deshalb tragen die Felder hier dieselben deutschen Namen wie dort.
 */

/** Satz und Wort, beide ab null gezählt. */
const wordSchema = z.tuple([z.number().int().min(0), z.number().int().min(0)]);
export type Word = z.infer<typeof wordSchema>;

/** Ein Motiv mit seinen Angaben. Welche Angaben es gibt, prüft das Werkzeug. */
const effectSchema = z.object({art: z.string(), wort: wordSchema.optional(), ab: z.number().optional()}).catchall(z.unknown());
export type SceneEffect = z.infer<typeof effectSchema>;

const textFieldSchema = z.object({pfad: z.string(), text: z.string()});
export type TextField = z.infer<typeof textFieldSchema>;

const overlaySchema = z.object({
  nr: z.number().int(),
  id: z.string(),
  art: z.string(),
  name: z.string(),
  /** null: Die Einblendung hängt an einem Ding oder hat einen festen Platz. */
  ort: z.tuple([z.number(), z.number()]).nullable(),
  texte: z.array(textFieldSchema),
  wort: wordSchema.nullable(),
  geht: wordSchema.nullable(),
});
export type EditOverlay = z.infer<typeof overlaySchema>;

const sceneEditSchema = z.object({
  /** Prüfwert der Szenenbeschreibung. Eine Änderung nennt den Stand, auf dem sie beruht. */
  stand: z.string(),
  gezeichnet: z.boolean(),
  /** Die Szene hat eine Bühne, auf der Figuren und Dinge stehen. */
  buehne: z.boolean(),
  tafel: z.array(z.string()).nullable(),
  musik: z.string(),
  effekt: effectSchema.nullable(),
  saetze: z.array(z.object({text: z.string(), pause: z.number()})),
  stichworte: z.array(z.object({pfad: z.string(), wort: wordSchema.nullable(), sorte: z.string(), name: z.string()})),
  traeger: z.array(z.object({id: z.string(), art: z.string(), name: z.string()})),
  einblendungen: z.array(overlaySchema),
  blasen: z.array(textFieldSchema),
  kamera: z.array(z.object({nr: z.number().int(), stufe: z.string(), wort: wordSchema.nullable()})),
  stimmung: z.string().nullable(),
  stimmungen: z.array(z.string()),
  mienen: z.array(z.object({pfad: z.string(), wer: z.string(), ausdruck: z.string(), wort: wordSchema.nullable()})),
});
export type SceneEdit = z.infer<typeof sceneEditSchema>;

/** Vorschaubild der Folge: Motiv, Bild und Ausschnitt mit linker Kante, oberer Kante und Breite. */
export const coverSchema = z.object({motiv: z.string(), bild: z.number(), ausschnitt: z.tuple([z.number(), z.number(), z.number()])});
export type EpisodeCover = z.infer<typeof coverSchema>;

/** Antwort von „lesen“. */
export const episodeEditSchema = z.object({szenen: z.record(z.string(), sceneEditSchema), vorschaubild: coverSchema.nullable()});

const motifSchema = z.object({
  id: z.string(),
  nr: z.number(),
  name: z.string(),
  gruppe: z.string(),
  zweck: z.string(),
  text: z.string(),
  sekunden: z.number(),
  schleife: z.boolean(),
  /** Das Motiv liegt auf einer Bühne. Die anderen füllen das Bild allein. */
  buehne: z.boolean(),
  /** Woran ein Motiv auf der Bühne ansetzt. */
  ansatz: z.enum(['ding', 'figur', 'beides']).nullable(),
  mehrere: z.boolean(),
  /** Das Motiv führt in eine andere Szene oder zeigt sie. */
  zu: z.string().nullable(),
  /** Tier oder Wesen: braucht eine Zusage für den Film. */
  zusage: z.boolean(),
  klang: z.string().nullable(),
  geraeusch: z.string().nullable(),
});
export type Motif = z.infer<typeof motifSchema>;

/** Antwort von „auswahl“. */
export const editChoicesSchema = z.object({
  motive: z.array(motifSchema),
  klaenge: z.array(z.object({id: z.string(), gruppe: z.string(), name: z.string(), zweck: z.string()})),
  stufen: z.record(z.string(), z.string()),
  ausdruecke: z.record(z.string(), z.string()),
});
export type EditChoices = z.infer<typeof editChoicesSchema>;

/** Antwort von „zeichnen“. */
export const drawnSceneSchema = z.object({
  bild: z.number().int().min(0),
  bilder: z.number().int().min(1),
  kaesten: z.array(z.object({nr: z.number().int(), id: z.string(), kasten: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable(), sichtbar: z.boolean()})),
});
export type OverlayBox = z.infer<typeof drawnSceneSchema>['kaesten'][number];

/** Antwort von „aendern“. */
export const changedFilesSchema = z.object({
  dateien: z.array(z.object({datei: z.string().min(1), vorher: z.string(), nachher: z.string()})),
  nachziehen: z.array(z.string()),
});

/** Eine Zeile von „pruefen“. */
export const sceneCheckSchema = z.object({szene: z.string(), stand: z.string(), fehler: z.array(z.string()), hinweise: z.array(z.string())});
export type SceneCheck = z.infer<typeof sceneCheckSchema>;

// ---- Änderung ----

const texts = z.record(z.string(), z.string().max(200));

/** Was sich an einer Szene ändert. Nur die genannten Felder, alles andere bleibt. */
export const sceneChangeSchema = z
  .strictObject({
    effekt: effectSchema.nullable(),
    worte: z.record(z.string(), wordSchema),
    pausen: z.record(z.string(), z.number().int()),
    texte: texts,
    orte: z.record(z.string(), z.tuple([z.number().int(), z.number().int()])),
    geht: z.record(z.string(), wordSchema.nullable()),
    ohne: z.array(z.number().int()),
    kamera: z.record(z.string(), z.string()),
    stimmung: z.string(),
    ausdruck: z.record(z.string(), z.string()),
    musik: z.string().max(500),
    tafel: z.array(z.string().max(200)),
    /** Das Motiv dieser Szene wird zum Vorschaubild, `links` verschiebt den Ausschnitt. */
    vorschaubild: z.strictObject({szene: z.string().optional(), links: z.number().int().optional()}),
  })
  .partial();
export type SceneChange = z.infer<typeof sceneChangeSchema>;

export const editRequestSchema = z.strictObject({
  episode: z.string().min(1),
  scene: z.string().min(1),
  stand: z.string(),
  change: sceneChangeSchema,
  /** Was sich ändert, in Worten für „Rückgängig“. */
  label: z.string().min(1).max(200),
});
export type EditRequest = z.infer<typeof editRequestSchema>;

export const previewRequestSchema = z.strictObject({
  episode: z.string().min(1),
  scene: z.string().min(1),
  /** Kennung einer Einblendung, die im Bild zu sehen sein soll. */
  shows: z.string().nullable(),
});
export type PreviewRequest = z.infer<typeof previewRequestSchema>;

/** Was der Editor über eine Folge weiß. */
export interface EpisodeEdit {
  scenes: Record<string, SceneEdit>;
  cover: EpisodeCover | null;
  /** Letzte Änderung, die sich zurücknehmen lässt. */
  undo: {scene: string; label: string} | null;
  /** Ergebnisse der Regelprüfung je Szene. Sie gelten nur für den Stand, den sie nennen. */
  checks: Record<string, SceneCheck>;
}

/** Antwort auf eine Änderung: der neue Stand der Folge und der Bibliothek. */
export interface EditResponse {
  edit: EpisodeEdit;
  library: LibraryResponse;
  /** Die Szene, die sich geändert hat. */
  scene: string;
  /** Was von Hand nachzuziehen bleibt. */
  notes: string[];
}

/** Ein Bild der Szene zum Zeigen mit der Komposition des Films. */
export interface ScenePreview {
  props: ExplainerProps;
  frame: number;
  boxes: OverlayBox[];
}

/** Eine Szene zum Abspielen im Browser, Ergebnis des Auftrags „Szene abspielen“. */
export interface ScenePlayResult {
  episode: string;
  scene: string;
  props: ExplainerProps;
  /** Adresse von Stimme und Klängen, null bei einer stillen Szene. */
  sound: string | null;
  /** Falsch, solange es zu dieser Szene keine Sprachaufnahme gibt. */
  voice: boolean;
}

// ---- Rückgängig ----

export const historySchema = z.strictObject({
  version: z.literal(1),
  entries: z.array(
    z.strictObject({
      at: z.iso.datetime(),
      scene: z.string(),
      label: z.string(),
      files: z.array(z.strictObject({file: z.string().min(1), before: z.string(), after: z.string()})).min(1),
    }),
  ),
});
export type EditHistory = z.infer<typeof historySchema>;
export type EditEntry = EditHistory['entries'][number];

export const emptyHistory = (): EditHistory => ({version: 1, entries: []});
const HISTORY_LENGTH = 100;

export const withEntry = (history: EditHistory, entry: EditEntry): EditHistory => ({...history, entries: [...history.entries, entry].slice(-HISTORY_LENGTH)});

export const checksSchema = z.record(z.string(), sceneCheckSchema);

/** Das Ergebnis der Prüfung, sofern es noch zur Szene passt. */
export const currentCheck = (edit: Pick<EpisodeEdit, 'scenes' | 'checks'>, scene: string): SceneCheck | null => {
  const check = edit.checks[scene];
  return check !== undefined && check.stand === edit.scenes[scene]?.stand ? check : null;
};

/** Gezeichnete Szenen, deren jetziger Stand noch nicht geprüft ist. */
export const uncheckedScenes = (edit: Pick<EpisodeEdit, 'scenes' | 'checks'>): string[] =>
  Object.keys(edit.scenes).filter((scene) => edit.scenes[scene].gezeichnet && currentCheck(edit, scene) === null);
