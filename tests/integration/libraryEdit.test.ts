import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {answerOf, cardImageFile, changeScene, checkEpisodeRules, EditRefused, previewScene, readEpisodeEdit, undoChange, type EditContext, type EditTool} from '../../src/services/library/edit';
import {libraryEpisodeFile, libraryPreviewDir} from '../../src/services/library/paths';
import {changedFilesSchema} from '../../src/shared/libraryEdit';
import {EPISODE, writeLibraryFolder} from './libraryHelpers';

const SCENE = `${EPISODE}/szenen/s01a.json`;
const LIST = `${EPISODE}/szenenliste.tsv`;
let base: string;
let context: EditContext & {root: string; folder: string};
let orders: [string, unknown][];
/** Was das Werkzeug als Nächstes antwortet, je Befehl. */
let replies: Partial<Record<string, (order: any) => unknown[] | Promise<unknown[]>>>;

const scene = (stand: string) => ({
  stand, gezeichnet: true, buehne: true, tafel: null, musik: '', effekt: null, saetze: [{text: 'Das Wasser steigt.', pause: 0}], stichworte: [], traeger: [], einblendungen: [], blasen: [], kamera: [], stimmung: null, stimmungen: [], mienen: [],
});
const read = (file: string) => fs.readFile(path.join(context.folder, ...file.split('/')), 'utf8');
const exists = (file: string) => fs.stat(file).then(() => true, () => false);

beforeAll(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio editor ü-'));
});
afterAll(() => fs.rm(base, {recursive: true, force: true}));

let round = 0;
beforeEach(async () => {
  const dir = path.join(base, String(++round));
  orders = [];
  replies = {
    lesen: () => [{szenen: {'01a': scene('eins'), '01b': scene('zwei'), T: {...scene(''), gezeichnet: false, tafel: ['Der *Fluss*.']}}, vorschaubild: null}],
  };
  const tool: EditTool = async (_folder, command, order) => {
    orders.push([command, order]);
    return replies[command]!(order);
  };
  context = {root: path.join(dir, 'studio'), folder: path.join(dir, 'filme'), tool};
  await writeLibraryFolder(context.folder);
});

const request = (label: string, change = {stimmung: 'abend'}) => ({episode: EPISODE, scene: '01a', stand: 'eins', change, label});
/** Eine Änderung, die an die genannten Dateien etwas anhängt. */
const appends = (...files: string[]) => async () => [{dateien: await Promise.all(files.map(async (datei) => ({datei, vorher: await read(datei), nachher: `${await read(datei)} `}))), nachziehen: ['Bitte ansehen.']}];

describe('Szene ändern', () => {
  it('schreibt, was das Werkzeug gerechnet hat, und nimmt es Schritt für Schritt zurück', async () => {
    const [sceneBefore, listBefore] = [await read(SCENE), await read(LIST)];
    replies.aendern = appends(SCENE, LIST);
    expect(await changeScene(context, request('Motiv gewählt'))).toEqual({notes: ['Bitte ansehen.']});
    expect(orders[0]).toEqual(['aendern', {folge: EPISODE, szene: '01a', stand: 'eins', wunsch: {stimmung: 'abend'}}]);
    replies.aendern = appends(SCENE);
    await changeScene(context, request('Text geändert'));
    expect([await read(SCENE), await read(LIST)]).toEqual([`${sceneBefore}  `, `${listBefore} `]);
    expect((await readEpisodeEdit(context, EPISODE)).undo).toEqual({scene: '01a', label: 'Text geändert'});

    expect(await undoChange(context, EPISODE)).toEqual({scene: '01a', label: 'Text geändert'});
    await undoChange(context, EPISODE);
    expect([await read(SCENE), await read(LIST)]).toEqual([sceneBefore, listBefore]);
    expect((await readEpisodeEdit(context, EPISODE)).undo).toBeNull();
    await expect(undoChange(context, EPISODE)).rejects.toThrow('keine Änderung');
  });

  it('schreibt nichts, wenn eine Datei nicht mehr so aussieht wie beim Rechnen', async () => {
    const before = await read(SCENE);
    replies.aendern = async () => [{dateien: [{datei: SCENE, vorher: before, nachher: 'neu'}, {datei: LIST, vorher: 'alt', nachher: 'neu'}], nachziehen: []}];
    await expect(changeScene(context, request('Text geändert'))).rejects.toThrow('neu laden');
    expect(await read(SCENE)).toBe(before);
    expect((await readEpisodeEdit(context, EPISODE)).undo).toBeNull();
  });

  it('nimmt nichts zurück, was danach außerhalb des Studios geändert wurde', async () => {
    replies.aendern = appends(SCENE);
    await changeScene(context, request('Text geändert'));
    await fs.writeFile(path.join(context.folder, ...SCENE.split('/')), 'von Hand', 'utf8');
    await expect(undoChange(context, EPISODE)).rejects.toThrow('außerhalb des Studios');
    expect(await read(SCENE)).toBe('von Hand');
    expect((await readEpisodeEdit(context, EPISODE)).undo?.label).toBe('Text geändert');
  });

  it('merkt sich nichts, wenn sich nichts ändert, und schreibt nie außerhalb des Ordners', async () => {
    replies.aendern = () => [{dateien: [], nachziehen: []}];
    await changeScene(context, request('Text geändert'));
    expect(await exists(libraryEpisodeFile(context.root, 'verlauf', EPISODE))).toBe(false);
    replies.aendern = () => [{dateien: [{datei: '../studio/x.json', vorher: '', nachher: 'neu'}], nachziehen: []}];
    await expect(changeScene(context, request('Text geändert'))).rejects.toThrow('außerhalb');
    expect(await exists(path.join(context.root, 'x.json'))).toBe(false);
  });

  it('gibt eine Ablehnung als Satz weiter und nennt fehlende Programme', () => {
    expect(() => answerOf([{fehlt: 'pip install x'}, {ungueltig: 'Diese Szene ist keine Tafel'}], changedFilesSchema)).toThrow(new EditRefused('Diese Szene ist keine Tafel.'));
    expect(() => answerOf([{fehlt: 'pip install x'}], changedFilesSchema)).toThrow('pip install x');
    expect(() => answerOf([], changedFilesSchema)).toThrow('neuesten Stand');
  });

  it('kennt nur Folgen aus dem Ordner', async () => {
    await expect(readEpisodeEdit(context, '../studio')).rejects.toThrow('gibt es nicht');
    await expect(undoChange(context, 'fluss-bruecke')).rejects.toThrow('gibt es nicht');
    expect(orders).toEqual([]);
  });
});

describe('Vorschau', () => {
  it('legt die gezeichnete Szene bereit und behält nur die letzten', async () => {
    let count = 0;
    replies.zeichnen = async (order: {ziel: string}) => {
      const frames = ['<svg></svg>', `<svg id="${count++}"></svg>`, '<svg></svg>'];
      await fs.writeFile(order.ziel, JSON.stringify({scene: 'x', fps: 30, width: 1920, height: 1080, frames, sounds: []}), 'utf8');
      return [{bild: 1, bilder: 3, kaesten: []}];
    };
    const preview = await previewScene(context, {episode: EPISODE, scene: '01a', shows: 'karte'});
    expect(orders[0][1]).toMatchObject({folge: EPISODE, szene: '01a', zeigt: 'karte'});
    expect([preview.frame, preview.props.durationInFrames]).toEqual([1, 3]);
    const src = preview.props.scenes[0].film!.src;
    expect(src).toMatch(/^\/api\/library\/preview\/[0-9a-f]{16}\.json$/);
    for (let index = 0; index < 22; index++) await previewScene(context, {episode: EPISODE, scene: '01a', shows: null});
    expect(await fs.readdir(libraryPreviewDir(context.root))).toHaveLength(20);
  });

  it('zeigt eine Tafel ohne das Werkzeug', async () => {
    const preview = await previewScene(context, {episode: EPISODE, scene: 'T', shows: null});
    expect(preview.props.scenes[0].frameCard?.lines).toEqual(['Brücken bauen · Teil 1 von 2', 'Der *Fluss*.']);
    expect(orders).toEqual([]);
  });

  it('gibt nur Bilder aus dem Ordner der Erklärfilme heraus', async () => {
    expect(await cardImageFile(context.folder, EPISODE, '../../logo.svg')).toBe(path.join(context.folder, 'fluss-bruecke', 'logo.svg'));
    for (const other of ['../../../../studio/a.svg', 'szenenliste.tsv']) expect(await cardImageFile(context.folder, EPISODE, other)).toBeNull();
  });
});

describe('Regeln prüfen', () => {
  it('prüft nur, was sich seit der letzten Prüfung geändert hat', async () => {
    replies.pruefen = ({szenen: [id]}: {szenen: string[]}) => [{szene: id, stand: id === '01a' ? 'eins' : 'zwei', fehler: id === '01b' ? ['Die Karte verdeckt eine Figur.'] : [], hinweise: []}];
    const progress: string[] = [];
    expect(await checkEpisodeRules(context, EPISODE, (done, total) => progress.push(`${done}/${total}`))).toEqual({checked: 2, failed: ['01b']});
    expect(progress).toEqual(['0/2', '1/2', '2/2']);
    expect((await readEpisodeEdit(context, EPISODE)).checks['01b'].fehler).toEqual(['Die Karte verdeckt eine Figur.']);

    replies.lesen = () => [{szenen: {'01a': scene('eins'), '01b': scene('drei')}, vorschaubild: null}];
    replies.pruefen = ({szenen: [id]}: {szenen: string[]}) => [{szene: id, stand: 'drei', fehler: [], hinweise: []}];
    orders = [];
    expect(await checkEpisodeRules(context, EPISODE)).toEqual({checked: 1, failed: []});
    expect(orders.filter(([command]) => command === 'pruefen')).toEqual([['pruefen', {folge: EPISODE, szenen: ['01b']}]]);
  });
});
