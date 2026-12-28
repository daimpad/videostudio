import {describe, expect, it} from 'vitest';
import {currentCheck, emptyHistory, sceneChangeSchema, uncheckedScenes, withEntry, type EpisodeEdit, type Motif, type SceneEdit} from '../../src/shared/libraryEdit';
import {
  boxStyle,
  changedPause,
  changeForCue,
  coverScenes,
  cueAllows,
  cueQuestion,
  fieldLabel,
  firstCue,
  isSilent,
  motifsFor,
  motifGroups,
  movable,
  moveBy,
  musicMode,
  pauseText,
  spokenWords,
  textProblem,
  withEffectField,
  withMotif,
  withMusicMode,
  withSilence,
  wordText,
} from '../../src/ui/library/editing';

const scene = (extra: Partial<SceneEdit> = {}): SceneEdit => ({
  stand: 'a', gezeichnet: true, buehne: true, tafel: null, musik: '', effekt: null, stichworte: [], traeger: [], einblendungen: [], blasen: [], kamera: [], stimmung: 'tag', stimmungen: ['tag'], mienen: [],
  saetze: [{text: 'Das Wasser „steigt“.', pause: 24}, {text: 'Seit gestern.', pause: 0}], ...extra,
});
const card = {nr: 0, id: 'k', art: 'karte', name: 'Pegel', ort: [96, 110] as [number, number], texte: [], wort: [0, 1] as [number, number], geht: null};
const motif = (id: string, extra: Partial<Motif> = {}): Motif => ({
  id, nr: 1, name: id, gruppe: '', zweck: '', text: '', sekunden: 3, schleife: false, buehne: false, ansatz: null, mehrere: false, zu: null, zusage: false, klang: null, geraeusch: null, ...extra,
});

describe('Wörter im Editor', () => {
  it('zählt Wörter wie das Werkzeug und nennt sie ohne Satzzeichen', () => {
    expect(spokenWords(scene())[1]).toEqual([{at: [1, 0], text: 'Seit'}, {at: [1, 1], text: 'gestern.'}]);
    expect([wordText(scene(), [0, 2]), wordText(scene(), [7, 0]), wordText(scene(), null)]).toEqual(['steigt', null, null]);
  });

  it('setzt Beginn und Ende einer Einblendung nur in der richtigen Reihenfolge', () => {
    const with_ = scene({einblendungen: [card]});
    const end = {kind: 'einblendung', nr: 0, end: 'geht'} as const;
    expect([cueAllows(with_, end, [0, 1]), cueAllows(with_, end, [0, 2])]).toEqual([false, true]);
    const leaving = scene({einblendungen: [{...card, geht: [1, 0]}]});
    expect([cueAllows(leaving, {...end, end: 'wort'}, [0, 2]), cueAllows(leaving, {...end, end: 'wort'}, [1, 0])]).toEqual([true, false]);
    expect(changeForCue(with_, end, [1, 0])).toEqual({geht: {0: [1, 0]}});
    expect(changeForCue(with_, {...end, end: 'wort'}, [1, 0])).toEqual({worte: {'einblendungen/0/wort': [1, 0]}});
    expect(cueQuestion(with_, end)).toBe('„Pegel“ verschwindet beim Wort');
    expect([firstCue(with_), firstCue(scene())]).toEqual([{kind: 'einblendung', nr: 0, end: 'wort'}, null]);
  });

  it('lässt ein Motiv bei einem Wort beginnen statt bei einem Bild', () => {
    expect(changeForCue(scene({effekt: {art: 'welle', ab: 12, klang: true}}), {kind: 'motiv'}, [0, 1])).toEqual({effekt: {art: 'welle', klang: true, wort: [0, 1]}});
  });
});

describe('Einblendungen verschieben', () => {
  it('hält das Raster, den Rand und das freie untere Fünftel ein', () => {
    const box = [96, 112, 496, 312] as const;
    expect(moveBy(box, 101, 13)).toEqual([104, 16]);
    expect(moveBy(box, -50, -500)).toEqual([0, -16]);
    expect(moveBy(box, 5000, 5000)).toEqual([1328, 552]);
    // Eine Karte, die schon zu weit unten steht, rückt nicht weiter hinunter.
    expect(moveBy([96, 800, 496, 900], 0, 40)).toEqual([0, 0]);
    expect(boxStyle([96, 108, 480, 540], [96, 0])).toEqual({left: '10%', top: '10%', width: '20%', height: '40%'});
  });

  it('bietet nur an, was im Bild steht und einen eigenen Platz hat', () => {
    const boxes = [{nr: 0, id: 'k', kasten: [96, 110, 400, 200] as [number, number, number, number], sichtbar: true}];
    expect(movable(scene({einblendungen: [card]}), boxes).map(({overlay}) => overlay.id)).toEqual(['k']);
    expect(movable(scene({einblendungen: [{...card, ort: null}]}), boxes)).toEqual([]);
    expect(movable(scene({einblendungen: [card]}), [{...boxes[0], sichtbar: false}])).toEqual([]);
  });
});

describe('Motiv wählen', () => {
  const motifs = [motif('eisberg', {zweck: 'Verborgenes'}), motif('strahlen', {buehne: true, ansatz: 'ding'}), motif('hut', {buehne: true, ansatz: 'figur'}), motif('tuer', {zu: 'szene'})];

  it('zeigt nur, was zur Szene passt', () => {
    const ids = (value: SceneEdit, query = '') => motifsFor(value, motifs, query).map(({id}) => id);
    expect(ids(scene({buehne: false}))).toEqual(['eisberg']);
    expect(ids(scene({buehne: false}), 'verborgen')).toEqual(['eisberg']);
    expect(ids(scene({buehne: false}), 'Hut')).toEqual([]);
    expect(ids(scene({traeger: [{id: 'tisch', art: 'ding', name: 'tisch'}]}))).toEqual(['strahlen']);
  });

  it('stellt die genaue Nummer und Treffer im Namen voran', () => {
    const list = [motif('treppe', {nr: 1224}), motif('sieb', {nr: 224}), motif('menue', {nr: 9, text: 'siebenundneunzig Hauben'})];
    const ids = (query: string) => motifsFor(scene({buehne: false}), list, query).map(({id}) => id);
    expect(ids('224')).toEqual(['sieb', 'treppe']);
    expect(ids('sieb')).toEqual(['sieb', 'menue']);
    expect(ids('')).toEqual(['treppe', 'sieb', 'menue']);
  });

  it('zeigt auf Wunsch nur eine Gruppe und nennt die Gruppen, aus denen etwas passt', () => {
    const list = [motif('flut', {gruppe: 'Wasser'}), motif('tor', {gruppe: 'Wege'}), motif('tisch', {gruppe: 'Dinge', buehne: true}), motif('see', {gruppe: 'Wasser'})];
    const free = scene({buehne: false});
    expect(motifsFor(free, list, '', 'Wasser').map(({id}) => id)).toEqual(['flut', 'see']);
    expect(motifsFor(free, list, 'see', 'Wege')).toEqual([]);
    expect(motifGroups(motifsFor(free, list, ''))).toEqual([{name: 'Wasser', count: 2}, {name: 'Wege', count: 1}]);
  });

  it('behält Beginn, Träger und Klang', () => {
    const traeger = [{id: 'tisch', art: 'ding', name: 'tisch'}, {id: 'lampe', art: 'ding', name: 'lampe'}];
    const old = scene({traeger, effekt: {art: 'x', wort: [0, 2], motiv: 'lampe', klang: true, variante: 'rund'}});
    expect(withMotif(old, motif('strahlen', {buehne: true, ansatz: 'ding', klang: 'c'}))).toEqual({art: 'strahlen', wort: [0, 2], motiv: 'lampe', klang: true});
    expect(withMotif(scene({buehne: false}), motif('eisberg'))).toEqual({art: 'eisberg', wort: [0, 0]});
    expect(withMotif(scene({saetze: []}), motif('eisberg'))).toEqual({art: 'eisberg', ab: 0});
    expect(withEffectField({art: 'x', klang: true}, 'klang', undefined)).toEqual({art: 'x'});
  });

  it('nimmt für das Vorschaubild nur Motive, die das Bild füllen', () => {
    const edit: EpisodeEdit = {cover: null, undo: null, checks: {}, scenes: {'1': scene({effekt: {art: 'x'}}), '2': scene({effekt: {art: 'x'}, buehne: false}), '3': scene({buehne: false})}};
    expect(coverScenes(edit)).toEqual(['2']);
  });
});

describe('Musik, Pausen, Text', () => {
  it('ändert die Regie der Musik und lässt Fremdes stehen', () => {
    expect([musicMode(''), musicMode('fern, 2: still'), musicMode('2: still'), musicMode('voll')]).toEqual(['', 'fern', '', 'eigen']);
    expect(withMusicMode('akzent: still, 2: still', 'fern')).toBe('fern, 2: still, akzent: still');
    expect(withSilence('fern', 1, true)).toBe('fern, 2: still');
    expect(withSilence('fern, 2: still', 1, false)).toBe('fern');
    expect([isSilent('2: still', 1), isSilent('still', 1)]).toEqual([true, false]);
  });

  it('ändert Pausen in Fünftelsekunden', () => {
    expect([changedPause(24, 1), changedPause(0, -1), changedPause(148, 5), changedPause(25, 1)]).toEqual([30, 0, 150, 30]);
    expect(pauseText(24)).toBe('0,8 s');
  });

  it('beschriftet Textfelder nach ihrem Platz', () => {
    expect(['einblendungen/0/titel', 'einblendungen/0/zeilen/1', 'einblendungen/2/netz/knoten/0/text', 'figuren/0/spur/1/sagt', 'einblendungen/1/felder/0/2'].map(fieldLabel)).toEqual(['Titel', 'Zeile 2', 'Text', 'Sprechblase', 'Text 3']);
  });

  it('nennt, was an einem Text nicht geht', () => {
    expect(textProblem('Die *Karte*')).toBeNull();
    for (const wrong of [' ', '**', '*halb', 'a|b']) expect(textProblem(wrong)).not.toBeNull();
  });
});

describe('Verlauf und Prüfung', () => {
  it('merkt sich die letzten hundert Änderungen', () => {
    let history = emptyHistory();
    for (let index = 0; index < 105; index++) history = withEntry(history, {at: '2026-12-01T10:00:00.000Z', scene: '1', label: String(index), files: [{file: 'a', before: '', after: 'b'}]});
    expect([history.entries.length, history.entries[0].label]).toEqual([100, '5']);
  });

  it('verwirft das Ergebnis einer Prüfung, wenn die Szene sich geändert hat', () => {
    const check = {szene: '1', stand: 'a', fehler: [], hinweise: []};
    const edit = {scenes: {'1': scene(), '2': scene({stand: 'b'}), T: scene({gezeichnet: false})}, checks: {'1': check, '2': check}};
    expect([currentCheck(edit, '1'), currentCheck(edit, '2')]).toEqual([check, null]);
    expect(uncheckedScenes(edit)).toEqual(['2']);
  });

  it('nimmt nur bekannte Änderungen an', () => {
    expect(sceneChangeSchema.safeParse({orte: {0: [96, 200]}, geht: {1: null}}).success).toBe(true);
    expect(sceneChangeSchema.safeParse({stimme: {}}).success).toBe(false);
  });
});
