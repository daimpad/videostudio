import {z} from 'zod';

/**
 * Die Bibliothek der Erklärfilme: Serien, Folgen und Szenen aus einem Ordner, der außerhalb des Studios entsteht,
 * dazu die Anmerkungen des Nutzers. Hier steht, was sich ohne Dateizugriff rechnen lässt: Szenenliste lesen,
 * Suche, Anmerkungen ändern, Übergabetext schreiben.
 */

/** Woran eine Szene in der Bibliothek zu erkennen ist: gezeichnet nach einer Szenenbeschreibung oder eine Tafel mit Text. */
export type LibrarySceneKind = 'gezeichnet' | 'tafel';

/** Eine Zeile der Szenenliste, soweit die Bibliothek sie braucht. */
export interface LibraryRow {
  id: string;
  section: string;
  kind: LibrarySceneKind;
  /** Rahmenkarte: titel, leitfrage, zusammenfassung oder abspann. */
  card: string | null;
  /** Textzeilen einer Rahmenkarte, mit Sternchen um den grünen Begriff. */
  lines: string[];
  /** Was in der Szene geschieht, ohne Verweise auf Entscheidungen. */
  note: string;
  /** Name der Szenenbeschreibung ohne Endung, zum Beispiel „s05a“. */
  source: string | null;
  /** Pfad der Szenenbeschreibung, relativ zum Ordner der Folge. */
  file: string | null;
  /** Pfad der Aufnahme, relativ zum Ordner der Folge. */
  recording: string | null;
}

export interface LibraryScene extends LibraryRow {
  /** Der gesprochene Text. */
  text: string;
  /** Kurzer Prüfwert über Beschreibung und Zeile. Ändert er sich, sind Bild und Abnahme überholt. */
  state: string;
  /** Es gibt etwas zu zeichnen: eine Tafel oder eine geschriebene Beschreibung der Szene. */
  drawable: boolean;
  /** Die Aufnahme liegt mit ihren Wortzeiten da. Sonst bleibt die Szene im Film stumm. */
  voiced: boolean;
  image: LibraryImage;
}

export interface LibraryImage {
  /** null: Es gibt noch kein Bild. */
  url: string | null;
  /** Das Bild gehört zu einem älteren Stand der Szene. */
  outdated: boolean;
  /** Warum sich das Bild nicht berechnen ließ. */
  error: string | null;
}

/** Ob für eine Szene ein Bild zu berechnen ist. Woran eine Szene schon gescheitert ist, das zählt nicht dazu. */
/** Was dem Film einer Folge fehlt: Ohne Szenenbeschreibung lässt er sich nicht rendern, ohne Aufnahme bleibt eine Szene stumm. */
export function filmGaps({scenes}: Pick<LibraryEpisode, 'scenes'>): {undrawn: string[]; silent: string[]} {
  return {
    undrawn: scenes.filter((scene) => !scene.drawable).map((scene) => scene.id),
    silent: scenes.filter((scene) => scene.text !== '' && !scene.voiced).map((scene) => scene.id),
  };
}

export const needsImage = (scene: LibraryScene): boolean =>
  scene.drawable && (scene.image.outdated || (scene.image.url === null && scene.image.error === null));

export interface LibraryFilm {
  url: string;
  durationSec: number;
  createdAt: string;
  /** Entwurf in halber Auflösung. */
  draft: boolean;
  /** Beginn der Szenen im Film, nach Kennung. */
  starts: Record<string, number>;
  /** Prüfung nach den Regeln für Filme. null: nicht geprüft, wie jeder Entwurf. */
  check: FilmCheck | null;
}

const filmFindingSchema = z.object({
  /** Stelle im Film, zum Beispiel „1:04,5“. Leer, wenn der ganze Film gemeint ist. */
  zeit: z.string(),
  text: z.string(),
});
export type FilmFinding = z.infer<typeof filmFindingSchema>;
/** Die Feldnamen sind die des Werkzeugs filmbau.py. */
export const filmCheckSchema = z.object({fehler: z.array(filmFindingSchema), hinweise: z.array(filmFindingSchema)});
export type FilmCheck = z.infer<typeof filmCheckSchema>;

/** Ergebnis des Auftrags „Film rendern“. */
export interface EpisodeFilmResult {
  episode: string;
  /** Kennung des fremden Erscheinungsbilds, null beim eigenen. */
  profile: string | null;
  draft: boolean;
  /** Pfad des Films im Datenordner. */
  file: string;
  durationSec: number;
  check: FilmCheck | null;
  /** Warum der Film nicht geprüft wurde. */
  checkProblem: string | null;
  warnings: string[];
}

export interface LibraryEpisode {
  /** Ordner der Folge, relativ zum Ordner der Erklärfilme, mit Schrägstrichen. */
  key: string;
  series: string;
  seriesName: string;
  /** „Teil 2“, „Folge 1“, „Überblick“ */
  label: string;
  /** Titel mit Sternchen um den grünen Begriff. */
  title: string;
  description: string;
  /** Leer bei einer Folge, die erst geplant ist. */
  scenes: LibraryScene[];
  film: LibraryFilm | null;
  /** Was sich an der Folge nicht lesen ließ. */
  problem: string | null;
}

// ---- Anmerkungen ----

const percent = z.number().min(0).max(100);

export const libraryNoteSchema = z.strictObject({
  number: z.number().int().min(1),
  episode: z.string().min(1),
  scene: z.string().min(1),
  /** Stelle im Bild in Prozent. null: Die Anmerkung gilt der ganzen Szene. */
  point: z.strictObject({x: percent, y: percent}).nullable(),
  text: z.string().trim().min(1).max(2000),
  createdAt: z.iso.datetime(),
  /** Wann die Anmerkung erledigt war, null solange sie offen ist. */
  doneAt: z.iso.datetime().nullable(),
});
export type LibraryNote = z.infer<typeof libraryNoteSchema>;

export const libraryNotesSchema = z.strictObject({
  version: z.literal(1),
  /** Die nächste Nummer. Sie wird nie ein zweites Mal vergeben, auch nicht nach dem Löschen. */
  nextNumber: z.number().int().min(1),
  notes: z.array(libraryNoteSchema),
  /** Abgenommene Szenen: Folge, Szene und der Stand, für den die Abnahme gilt. */
  approvals: z.record(z.string(), z.record(z.string(), z.string())),
});
export type LibraryNotes = z.infer<typeof libraryNotesSchema>;

export const emptyLibraryNotes = (): LibraryNotes => ({version: 1, nextNumber: 1, notes: [], approvals: {}});

export const newNoteSchema = z.strictObject({
  episode: libraryNoteSchema.shape.episode,
  scene: libraryNoteSchema.shape.scene,
  point: libraryNoteSchema.shape.point,
  text: libraryNoteSchema.shape.text,
});
export type NewLibraryNote = z.infer<typeof newNoteSchema>;

export const noteChangeSchema = z.strictObject({text: libraryNoteSchema.shape.text.optional(), done: z.boolean().optional()});
export type LibraryNoteChange = z.infer<typeof noteChangeSchema>;

export const approvalSchema = z.strictObject({episode: z.string().min(1), scene: z.string().min(1), state: z.string().min(1).nullable()});
/** `state` nennt den Stand, für den die Abnahme gilt. null nimmt sie zurück. */
export type LibraryApproval = z.infer<typeof approvalSchema>;

/** Was der Server zur Bibliothek liefert. */
export interface LibraryResponse {
  /** Ordner der Erklärfilme, null wenn keiner gefunden ist. */
  folder: string | null;
  episodes: LibraryEpisode[];
  notes: LibraryNotes;
}

/** Ergebnis des Auftrags, der Szenenbilder berechnet. */
export interface LibraryImagesResult {
  rendered: number;
  failed: number;
  /** Befehle, die fehlende Programme einrichten. */
  missing: string[];
}

export function addNote(state: LibraryNotes, note: NewLibraryNote, now: string): LibraryNotes {
  return {
    ...state,
    nextNumber: state.nextNumber + 1,
    notes: [...state.notes, {number: state.nextNumber, ...note, createdAt: now, doneAt: null}],
  };
}

/** null, wenn es die Anmerkung nicht gibt. */
export function changeNote(state: LibraryNotes, number: number, change: LibraryNoteChange, now: string): LibraryNotes | null {
  if (!state.notes.some((note) => note.number === number)) return null;
  return {
    ...state,
    notes: state.notes.map((note) =>
      note.number !== number
        ? note
        : {
            ...note,
            text: change.text ?? note.text,
            doneAt: change.done === undefined ? note.doneAt : change.done ? (note.doneAt ?? now) : null,
          },
    ),
  };
}

export function removeNote(state: LibraryNotes, number: number): LibraryNotes | null {
  if (!state.notes.some((note) => note.number === number)) return null;
  return {...state, notes: state.notes.filter((note) => note.number !== number)};
}

export function setApproval(state: LibraryNotes, {episode, scene, state: approved}: LibraryApproval): LibraryNotes {
  const {[scene]: _before, ...rest} = state.approvals[episode] ?? {};
  const scenes = approved === null ? rest : {...rest, [scene]: approved};
  const {[episode]: _episode, ...others} = state.approvals;
  return {...state, approvals: Object.keys(scenes).length === 0 ? others : {...others, [episode]: scenes}};
}

/** Abgenommen ist eine Szene nur, solange sie noch so aussieht wie bei der Abnahme. */
export const isApproved = (state: LibraryNotes, episode: string, scene: Pick<LibraryScene, 'id' | 'state'>): boolean =>
  state.approvals[episode]?.[scene.id] === scene.state;

// ---- Szenenliste lesen ----

const CLIP_CARDS = ['intro', 'outro'];
/** Die Spalte datei_vertonung nennt die Aufnahme oder die Textdatei der Szene. */
export const isRecording = (file: string) => /\.(mp3|wav|m4a|flac)$/i.test(file);
/** Verweise wie [E-024] oder [Q3, E-2] richten sich an die Redaktion und stehen im Weg, wenn man blättert. */
const withoutReferences = (text: string) => text.replace(/\s*\[[A-Z][^\]]*\d[^\]]*\]/g, '').trim();

/**
 * Liest die Zeilen einer Szenenliste nachsichtig: Zum Blättern muss die Liste nicht fertig sein. Streng prüft sie erst
 * parseSceneList, wenn ein Film daraus entsteht. Intro und Outro sind überall gleich und bleiben weg.
 */
export function readLibraryRows(tsv: string): LibraryRow[] {
  const [head = '', ...lines] = tsv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '');
  const header = head.split('\t').map((name) => name.trim());
  if (!header.includes('szene')) throw new Error('In der Szenenliste fehlt die Spalte szene.');
  return lines.flatMap((line): LibraryRow[] => {
    const cells = line.split('\t');
    const cell = (name: string) => (cells[header.indexOf(name)] ?? '').trim();
    const card = cell('karte');
    if (cell('szene') === '' || CLIP_CARDS.includes(card)) return [];
    const content = cell('inhalt');
    const file = cell('szenendatei').replace(/\.szene\.json$/, '.json');
    // Eine gesprochene Rahmenkarte hat zwar eine Szenendatei, zu sehen ist aber nur ihr Text.
    const drawn = file !== '' && card === '';
    return [
      {
        id: cell('szene'),
        section: cell('abschnitt') || (CARD_NAMES[card] ?? ''),
        kind: drawn ? 'gezeichnet' : 'tafel',
        card: card === '' ? null : card,
        lines: card === '' ? [] : content.split('|').map((part) => part.trim()).filter(Boolean),
        note: card === '' ? withoutReferences(content) : '',
        source: file === '' ? null : file.replace(/^.*\//, '').replace(/\.json$/, ''),
        file: file === '' ? null : file,
        recording: isRecording(cell('datei_vertonung')) ? cell('datei_vertonung') : null,
      },
    ];
  });
}

const CARD_NAMES: Record<string, string> = {titel: 'Titel', leitfrage: 'Leitfrage', zusammenfassung: 'Zusammenfassung', abspann: 'Abspann'};

/** Der gesprochene Text einer Szenenbeschreibung. */
export function spokenText(description: unknown): string {
  const sentences = (description as {stimme?: {saetze?: unknown}} | null)?.stimme?.saetze;
  if (!Array.isArray(sentences)) return '';
  return sentences.map((sentence) => (sentence as {text?: unknown} | null)?.text).filter((text): text is string => typeof text === 'string').join(' ');
}

/** Bezeichnung und Titel einer Folge aus den Zeilen ihrer Titelkarte: „Reihe · Teil 2 von 5“, dann der Titel. */
export function episodeTitle(lines: readonly string[], position: number): {label: string; title: string} {
  const [first = '', ...rest] = lines;
  // Ohne Nummer steht hinter dem Punkt oder allein, was die Folge ist, zum Beispiel „Überblick“.
  const named = rest.length === 0 ? '' : (first.split('·').at(-1) ?? '').trim();
  const label = /(?:Teil|Folge|Clip|Episode)\s+\d+/.exec(first)?.[0] ?? (named !== '' && named.length <= 20 ? named : `Teil ${position}`);
  return {label, title: (rest.length > 0 ? rest : lines).join(' ')};
}

/** Ein Text ohne die Sternchen, die den grünen Begriff kennzeichnen, und ohne weiche Trennstellen. */
export const plainText = (text: string): string => text.replace(/[*\u00AD]/g, '');

// ---- Suche ----

const folded = (text: string) => plainText(text).toLocaleLowerCase('de');

const words = (query: string) => folded(query).split(/\s+/).filter(Boolean);

/** Kommen alle Wörter der Suche in einem der Texte vor? Eine leere Suche passt immer. */
export function matches(query: string, texts: readonly string[]): boolean {
  const haystack = folded(texts.join('\n'));
  return words(query).every((word) => haystack.includes(word));
}

const episodeTexts = (episode: LibraryEpisode) => [episode.seriesName, episode.label, episode.title, episode.description];
const sceneTexts = (scene: LibraryScene) => [scene.section, scene.note, scene.text, ...scene.lines];

/** Eine Folge passt, wenn ihr Titel passt oder eine ihrer Szenen, auch wenn sich die Wörter auf beides verteilen. */
export const episodeMatches = (episode: LibraryEpisode, query: string): boolean =>
  matches(query, episodeTexts(episode)) || episode.scenes.some((scene) => matches(query, [...episodeTexts(episode), ...sceneTexts(scene)]));

export const sceneMatches = (episode: LibraryEpisode, scene: LibraryScene, query: string): boolean =>
  words(query).length === 0 || matches(query, [...episodeTexts(episode), ...sceneTexts(scene)]);

// ---- Übergabe ----

/** Offene Anmerkungen als Text, geordnet nach Folge und Szene, damit die Bearbeitung ohne Rückfragen beginnen kann. */
export function handoverText(state: LibraryNotes, episodes: readonly LibraryEpisode[]): string {
  const open = state.notes.filter((note) => note.doneAt === null);
  const known = new Map(episodes.map((episode, index) => [episode.key, {episode, index}]));
  const keys = [...new Set(open.map((note) => note.episode))].sort((a, b) => (known.get(a)?.index ?? Infinity) - (known.get(b)?.index ?? Infinity) || a.localeCompare(b, 'de'));
  const blocks = keys.map((key) => {
    const episode = known.get(key)?.episode;
    const order = new Map(episode?.scenes.map((scene, index) => [scene.id, index]));
    const place = (note: LibraryNote) => order.get(note.scene) ?? Infinity;
    const lines = open
      .filter((note) => note.episode === key)
      .sort((a, b) => (place(a) === place(b) ? a.number - b.number : place(a) - place(b)))
      .map((note) => {
        const point = note.point === null ? '' : `, Stelle ${Math.round(note.point.x)} % / ${Math.round(note.point.y)} %`;
        return `- [${note.number}] Szene ${note.scene}${point}: ${note.text.replace(/\s*\n\s*/g, ' ')}`;
      });
    const title = episode === undefined ? key : `${episode.seriesName}, ${episode.label}: ${plainText(episode.title)}`;
    return [`# ${title}`, `Ordner: ${key}`, '', ...lines].join('\n');
  });
  return blocks.length === 0 ? '' : `${blocks.join('\n\n')}\n`;
}
