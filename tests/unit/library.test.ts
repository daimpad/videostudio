import {describe, expect, it} from 'vitest';
import {
  addNote,
  changeNote,
  emptyLibraryNotes,
  episodeMatches,
  episodeTitle,
  handoverText,
  isApproved,
  libraryNotesSchema,
  matches,
  readLibraryRows,
  removeNote,
  sceneMatches,
  setApproval,
  spokenText,
  type LibraryEpisode,
  type LibraryScene,
} from '../../src/shared/library';

const NOW = '2026-12-01T10:00:00.000Z';
const HEAD = 'szene\tabschnitt\tdauer_geplant_s\tinhalt\tszenendatei\tkarte';

const scene = (id: string, text: string, note = ''): LibraryScene => ({
  id,
  section: 'Einstieg',
  kind: 'gezeichnet',
  card: null,
  lines: [],
  note,
  source: `s${id}`,
  file: `szenen/s${id}.json`,
  text,
  state: `stand-${id}`,
  drawable: true,
  recording: null,
  voiced: false,
  image: {url: null, outdated: false, error: null},
});

const episode = (key: string, title: string, scenes: LibraryScene[]): LibraryEpisode => ({
  key,
  series: 'bruecken',
  seriesName: 'Brücken bauen',
  label: 'Teil 1',
  title,
  description: '',
  scenes,
  film: null,
  problem: null,
});

describe('Szenenliste für die Bibliothek', () => {
  it('liest gezeichnete Szenen und Tafeln, Intro und Outro bleiben weg', () => {
    const rows = readLibraryRows(
      [
        HEAD,
        'I\tIntro\t7\t\t\tintro',
        'T\tTitel\t3\tBrücken bauen · Teil 1 von 2 | Der *Fluss*.\t\ttitel',
        '01a\tEinstieg\t8\tErika steht am Ufer [E-024]\tszenen/s01a.szene.json\t',
        'Z\t\t9\tEins | Zwei\tszenen/z.szene.json\tzusammenfassung',
        'O\tOutro\t7\t\t\toutro',
      ].join('\r\n'),
    );
    expect(rows.map(({id, kind, source}) => [id, kind, source])).toEqual([
      ['T', 'tafel', null],
      ['01a', 'gezeichnet', 's01a'],
      ['Z', 'tafel', 'z'],
    ]);
    expect(rows[0].lines).toEqual(['Brücken bauen · Teil 1 von 2', 'Der *Fluss*.']);
    expect(rows[1]).toMatchObject({note: 'Erika steht am Ufer', file: 'szenen/s01a.json', section: 'Einstieg'});
    expect(rows[2].section).toBe('Zusammenfassung');
  });

  it('lässt sich von fehlenden Spalten nicht aufhalten, nur ohne Kennung geht es nicht', () => {
    expect(readLibraryRows('szene\tinhalt\n01\tUfer')).toMatchObject([{id: '01', kind: 'tafel', note: 'Ufer', section: ''}]);
    expect(() => readLibraryRows('a\tb\n1\t2')).toThrow('Spalte szene');
  });

  it('nimmt den gesprochenen Text aus der Beschreibung und übergeht, was keiner ist', () => {
    expect(spokenText({stimme: {saetze: [{text: 'Der Fluss ist breit.'}, {pause: 1}, {text: 'Und kalt.'}]}})).toBe('Der Fluss ist breit. Und kalt.');
    expect(spokenText({})).toBe('');
    expect(spokenText(null)).toBe('');
  });

  it('trennt Bezeichnung und Titel', () => {
    expect(episodeTitle(['Brücken bauen · Teil 4 von 5', 'Klein *anfangen*.'], 2)).toEqual({label: 'Teil 4', title: 'Klein *anfangen*.'});
    expect(episodeTitle(['Überblick', 'Alles auf', 'einen *Blick*.'], 1)).toEqual({label: 'Überblick', title: 'Alles auf einen *Blick*.'});
    expect(episodeTitle(['Brücken · Überblick', 'Alles.'], 1).label).toBe('Überblick');
    expect(episodeTitle(['Der Fluss.'], 3)).toEqual({label: 'Teil 3', title: 'Der Fluss.'});
  });
});

describe('Suche', () => {
  const one = episode('bruecken/clip-01', 'Der *Fluss*.', [scene('01a', 'Das Wasser steigt.'), scene('01b', 'Die Brücke hält.', 'Ein Boot')]);

  it('findet Wörter ohne Rücksicht auf Groß und Klein, Sternchen und weiche Trennstellen', () => {
    expect(matches('fluss', ['Der *Fluss*.'])).toBe(true);
    expect(matches('hochwasser', ['Hoch\u00ADwasser'])).toBe(true);
    expect(matches('  ', ['nichts'])).toBe(true);
    expect(matches('fluss berg', ['Der Fluss'])).toBe(false);
  });

  it('findet Folgen über Titel, Serie und gesprochenen Text', () => {
    expect(episodeMatches(one, 'wasser fluss')).toBe(true);
    expect(episodeMatches(one, 'brücken bauen')).toBe(true);
    expect(episodeMatches(one, 'berg')).toBe(false);
    expect(one.scenes.filter((entry) => sceneMatches(one, entry, 'boot')).map((entry) => entry.id)).toEqual(['01b']);
  });
});

describe('Anmerkungen', () => {
  const note = (sceneId: string, text: string, point: {x: number; y: number} | null = null) => ({episode: 'bruecken/clip-01', scene: sceneId, point, text});

  it('vergibt jede Nummer nur einmal, auch nach dem Löschen', () => {
    let state = addNote(addNote(emptyLibraryNotes(), note('01a', 'eins'), NOW), note('01a', 'zwei'), NOW);
    state = removeNote(state, 2)!;
    state = addNote(state, note('01b', 'drei'), NOW);
    expect(state.notes.map(({number, text}) => [number, text])).toEqual([[1, 'eins'], [3, 'drei']]);
    expect(libraryNotesSchema.parse(state)).toEqual(state);
    expect(removeNote(state, 9)).toBeNull();
    expect(changeNote(state, 9, {done: true}, NOW)).toBeNull();
  });

  it('erledigt, öffnet wieder und ändert den Text', () => {
    const state = addNote(emptyLibraryNotes(), note('01a', 'eins'), NOW);
    const done = changeNote(state, 1, {done: true}, NOW)!;
    expect(done.notes[0].doneAt).toBe(NOW);
    expect(changeNote(done, 1, {text: 'neu'}, NOW)!.notes[0]).toMatchObject({text: 'neu', doneAt: NOW});
    expect(changeNote(done, 1, {done: false}, NOW)!.notes[0].doneAt).toBeNull();
  });

  it('lässt eine Abnahme verfallen, wenn sich die Szene ändert', () => {
    const shot = scene('01a', '');
    const state = setApproval(emptyLibraryNotes(), {episode: 'bruecken/clip-01', scene: '01a', state: shot.state});
    expect(isApproved(state, 'bruecken/clip-01', shot)).toBe(true);
    expect(isApproved(state, 'bruecken/clip-01', {...shot, state: 'anders'})).toBe(false);
    expect(setApproval(state, {episode: 'bruecken/clip-01', scene: '01a', state: null}).approvals).toEqual({});
  });

  it('schreibt die offenen Anmerkungen in der Reihenfolge der Szenen', () => {
    const episodes = [episode('bruecken/clip-01', 'Der *Fluss*.', [scene('01a', ''), scene('01b', '')])];
    let state = addNote(emptyLibraryNotes(), note('01b', 'Boot größer.\nBitte.', {x: 60.4, y: 18}), NOW);
    state = addNote(state, note('01a', 'Zu dunkel.'), NOW);
    state = addNote(state, note('01a', 'Erledigt.'), NOW);
    state = changeNote(state, 3, {done: true}, NOW)!;
    state = addNote(state, {...note('07', 'Ohne Folge.'), episode: 'weg/clip-09'}, NOW);
    expect(handoverText(state, episodes)).toBe(
      [
        '# Brücken bauen, Teil 1: Der Fluss.',
        'Ordner: bruecken/clip-01',
        '',
        '- [2] Szene 01a: Zu dunkel.',
        '- [1] Szene 01b, Stelle 60 % / 18 %: Boot größer. Bitte.',
        '',
        '# weg/clip-09',
        'Ordner: weg/clip-09',
        '',
        '- [4] Szene 07: Ohne Folge.',
        '',
      ].join('\n'),
    );
    expect(handoverText(emptyLibraryNotes(), episodes)).toBe('');
  });
});
