import {z} from 'zod';

/**
 * Erklärfilm im Querformat: animierte Szenen nach einem Szenenplan, gesprochen nach einem Sprechertext.
 * Beide liegen als Markdown-Dateien in einem Clip-Ordner außerhalb des Studios und werden nur gelesen:
 * `04_storyboard/szenenplan.md` und `03_skript/skript-aktuell.md`. Jede Szene hat in beiden dieselbe Kennung
 * (Überschrift `### Szene <ID>`). Hier stehen das Einlesen und die Zeitleiste als reine Funktionen.
 */

/** Ausgabeformat eines Erklärfilms: 16:9. Pixelwerte der Komposition beziehen sich auf diese Größe. */
export const ERKLAERFILM_FORMAT = {width: 1920, height: 1080, fps: 30} as const;

/** Sprechtempo für die Schätzung ohne Tondatei, in Wörtern pro Minute. */
export const STANDARD_SPRECHTEMPO_WPM = 135;

/** Farben nach dem Gestaltungskonzept: heller Grund, weiße Flächen, schwarze Linien, eine Markierungsfarbe. */
export const STANDARD_FARBEN = {
  grund: '#FFFEE5',
  flaeche: '#FFFFFF',
  linie: '#000000',
  markierung: '#00FF9C',
} as const;

const farbe = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

export const erklaerSzeneSchema = z.strictObject({
  id: z.string().min(1),
  abschnitt: z.string(),
  bild: z.string(),
  animation: z.string(),
  inhalt: z.string(),
  /** Sprechertext der Szene, leer bei Einstieg und Abspann. */
  text: z.string(),
  startFrame: z.number().int().min(0),
  durationInFrames: z.number().int().min(1),
  /** Adresse der Tondatei dieser Szene oder null, solange nicht vertont ist. */
  tonSrc: z.string().nullable(),
  /** Bild innerhalb der Szene, an dem der Ton beginnt. */
  tonStartFrame: z.number().int().min(0),
  /** Wie lange gesprochen wird: Länge der Tondatei oder, ohne Ton, aus den Wörtern geschätzt. */
  sprechDauerSek: z.number().min(0),
});

export const erklaerfilmPropsSchema = z.strictObject({
  serie: z.string(),
  teil: z.number().int().min(1),
  teileGesamt: z.number().int().min(1),
  titel: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().int().positive(),
  durationInFrames: z.number().int().min(1),
  /** Logo unter assets/ (zum Beispiel `logos/marke.svg`) für Einstieg und Abspann, oder null. */
  logo: z.string().nullable(),
  farben: z.strictObject({grund: farbe, flaeche: farbe, linie: farbe, markierung: farbe}),
  szenen: z.array(erklaerSzeneSchema).min(1),
});

export type ErklaerSzene = z.infer<typeof erklaerSzeneSchema>;
export type ErklaerfilmProps = z.infer<typeof erklaerfilmPropsSchema>;

export interface SzenePlan {
  id: string;
  abschnitt: string;
  dauerGeplantSek: number;
  bild: string;
  animation: string;
  inhalt: string;
}

export interface Szenenplan {
  titel: string;
  szenen: SzenePlan[];
}

export interface ErklaerfilmQuelle {
  serie: string;
  teil: number;
  teileGesamt: number;
  titel: string;
  szenen: (SzenePlan & {text: string})[];
}

/** Entfernt YAML-Kopfdaten am Anfang einer Markdown-Datei. */
function ohneKopfdaten(markdown: string): string {
  const text = markdown.replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) return text;
  const ende = text.indexOf('\n---\n', 4);
  return ende === -1 ? text : text.slice(ende + 5);
}

/** Zerlegt in Blöcke je `### Szene <ID>`. Ein Block endet an der nächsten Überschrift der Ebenen 1 bis 3. */
function szenenBloecke(markdown: string): {id: string; block: string}[] {
  const rumpf = ohneKopfdaten(markdown);
  const teile = rumpf.split(/^### Szene ([A-Za-z0-9]+)[^\n]*\n/m);
  const bloecke: {id: string; block: string}[] = [];
  for (let i = 1; i < teile.length; i += 2) {
    bloecke.push({id: teile[i], block: teile[i + 1].split(/^#{1,3} /m)[0]});
  }
  return bloecke;
}

function feld(block: string, name: string): string | null {
  const treffer = new RegExp(`^- ${name}:[ \\t]*(.*)$`, 'm').exec(block);
  return treffer ? treffer[1].trim() : null;
}

/** Liest einen Szenenplan: Titel aus der Überschrift `# Szenenplan Clip N – Titel`, dazu alle Szenen. */
export function leseSzenenplan(markdown: string): Szenenplan {
  const rumpf = ohneKopfdaten(markdown);
  const ueberschrift = /^# [^\n]*?–\s*(.+)$/m.exec(rumpf);
  const szenen = szenenBloecke(markdown).map(({id, block}) => {
    const dauer = feld(block, 'Dauer geplant');
    const zahl = dauer ? /^(\d+(?:[.,]\d+)?)/.exec(dauer) : null;
    if (!zahl) throw new Error(`Im Szenenplan fehlt bei Szene ${id} die Dauer (Zeile „- Dauer geplant: … s“).`);
    return {
      id,
      abschnitt: feld(block, 'Abschnitt') ?? '',
      dauerGeplantSek: Number(zahl[1].replace(',', '.')),
      bild: feld(block, 'Bild') ?? '',
      animation: feld(block, 'Animation') ?? '',
      inhalt: feld(block, 'Inhalt') ?? '',
    };
  });
  if (szenen.length === 0) throw new Error('Der Szenenplan enthält keine Szenen (Überschriften „### Szene …“).');
  return {titel: ueberschrift ? ueberschrift[1].trim() : '', szenen};
}

/** Liest einen Sprechertext: je Szene der Text aus den Zitatzeilen (`> …`). Szenen ohne Zitat sind leer. */
export function leseSprechertext(markdown: string): Map<string, string> {
  const texte = new Map<string, string>();
  for (const {id, block} of szenenBloecke(markdown)) {
    const zeilen = block
      .split('\n')
      .filter((zeile) => zeile.startsWith('>'))
      .map((zeile) => zeile.slice(1).trim())
      .filter(Boolean);
    texte.set(id, zeilen.join(' '));
  }
  return texte;
}

/** Verbindet Szenenplan und Sprechertext. Serie und Teil stehen im Bild des Einstiegs: Serientitel „…“, „Teil n von m“. */
export function fuehreZusammen(plan: Szenenplan, texte: Map<string, string>): ErklaerfilmQuelle {
  const imPlan = plan.szenen.map((szene) => szene.id);
  const imText = [...texte.keys()];
  const fehlen = imPlan.filter((id) => !texte.has(id));
  const zuviel = imText.filter((id) => !imPlan.includes(id));
  if (fehlen.length > 0 || zuviel.length > 0) {
    const teile = [];
    if (fehlen.length > 0) teile.push(`im Sprechertext fehlen ${fehlen.join(', ')}`);
    if (zuviel.length > 0) teile.push(`nur im Sprechertext stehen ${zuviel.join(', ')}`);
    throw new Error(`Szenenplan und Sprechertext passen nicht zusammen: ${teile.join('; ')}.`);
  }
  const einstieg = plan.szenen[0]?.bild ?? '';
  const serie = /Serientitel\s+„([^“]+)“/.exec(einstieg)?.[1] ?? '';
  const teil = /Teil (\d+) von (\d+)/.exec(einstieg);
  return {
    serie,
    teil: teil ? Number(teil[1]) : 1,
    teileGesamt: teil ? Number(teil[2]) : 1,
    titel: plan.titel,
    szenen: plan.szenen.map((szene) => ({...szene, text: texte.get(szene.id) ?? ''})),
  };
}

export function woerter(text: string): number {
  return text.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

export interface ErklaerfilmOptionen {
  fps?: number;
  /** Tondatei je Szene: Adresse und gemessene Länge. Szenen ohne Eintrag laufen mit ihrer geplanten Dauer. */
  ton?: Record<string, {src: string; dauerSek: number}>;
  /** Zeit vor dem Ton in einer Szene. */
  vorlaufSek?: number;
  /** Zeit nach dem Ton bis zur nächsten Szene. */
  pauseSek?: number;
  sprechtempoWpm?: number;
  logo?: string | null;
  farben?: Partial<ErklaerfilmProps['farben']>;
}

/**
 * Baut die Angaben der Komposition. Eine Szene mit Tondatei dauert Vorlauf + Ton + Pause (aufgerundet auf ganze Bilder),
 * ohne Tondatei ihre geplante Dauer. Die Szenen liegen lückenlos hintereinander.
 */
export function baueErklaerfilm(quelle: ErklaerfilmQuelle, optionen: ErklaerfilmOptionen): ErklaerfilmProps {
  const fps = optionen.fps ?? ERKLAERFILM_FORMAT.fps;
  const vorlaufSek = optionen.vorlaufSek ?? 0.3;
  const pauseSek = optionen.pauseSek ?? 0.5;
  const wpm = optionen.sprechtempoWpm ?? STANDARD_SPRECHTEMPO_WPM;
  const ton = optionen.ton ?? {};
  for (const id of Object.keys(ton)) {
    const szene = quelle.szenen.find((eintrag) => eintrag.id === id);
    if (!szene) throw new Error(`Zur Tondatei für Szene ${id} gibt es keine Szene im Szenenplan.`);
    if (!szene.text) throw new Error(`Szene ${id} hat keinen Sprechertext, zu ihr gehört keine Tondatei.`);
  }
  let start = 0;
  const szenen = quelle.szenen.map((szene) => {
    const eintrag = ton[szene.id];
    const geplant = Math.max(1, Math.round(szene.dauerGeplantSek * fps));
    const durationInFrames = eintrag ? Math.max(1, Math.ceil((vorlaufSek + eintrag.dauerSek + pauseSek) * fps - 1e-9)) : geplant;
    const geschaetzt = szene.text ? (woerter(szene.text) / wpm) * 60 : 0;
    const tonStartFrame = eintrag ? Math.round(vorlaufSek * fps) : 0;
    const sprechDauerSek = eintrag ? eintrag.dauerSek : Math.min(geschaetzt, durationInFrames / fps);
    const ergebnis = {
      id: szene.id,
      abschnitt: szene.abschnitt,
      bild: szene.bild,
      animation: szene.animation,
      inhalt: szene.inhalt,
      text: szene.text,
      startFrame: start,
      durationInFrames,
      tonSrc: eintrag ? eintrag.src : null,
      tonStartFrame,
      sprechDauerSek,
    };
    start += durationInFrames;
    return ergebnis;
  });
  return {
    serie: quelle.serie,
    teil: quelle.teil,
    teileGesamt: quelle.teileGesamt,
    titel: quelle.titel,
    width: ERKLAERFILM_FORMAT.width,
    height: ERKLAERFILM_FORMAT.height,
    fps,
    durationInFrames: start,
    logo: optionen.logo ?? null,
    farben: {...STANDARD_FARBEN, ...(optionen.farben ?? {})},
    szenen,
  };
}
