import {describe, expect, it} from 'vitest';
import {addNote, changeNote, emptyLibraryNotes, setApproval, type LibraryEpisode, type LibraryScene} from '../../src/shared/library';
import {episodeHash, parseLibraryRoute} from '../../src/ui/library/route';
import {approvedCount, beforeRender, coverScene, findingSeconds, missingImages, pointIn, sceneAt, sceneBeside, sceneWall, shelves, titleParts} from '../../src/ui/library/view';

const scene = (id: string, extra: Partial<LibraryScene> = {}): LibraryScene => ({
  id, section: '', kind: 'gezeichnet', card: null, lines: [], note: '', source: `s${id}`, file: `szenen/s${id}.json`, text: '', state: id, drawable: true, recording: null, voiced: false, image: {url: null, outdated: false, error: null}, ...extra,
});
const episode = (key: string, scenes: LibraryScene[]): LibraryEpisode => ({
  key, series: key.split('/')[0], seriesName: key.split('/')[0].toUpperCase(), label: 'Teil 1', title: key, description: '', scenes, film: null, problem: null,
});
const all = {query: '', open: false, planned: false};
const NOW = '2026-12-01T10:00:00.000Z';

const river = episode('fluss/clip-01', [scene('T', {kind: 'tafel'}), scene('01', {text: 'Wasser steigt'}), scene('02', {image: {url: '/bild', outdated: true, error: null}})]);
const planned = episode('fluss/clip-02', []);
const bridge = episode('bruecke/clip-01', [scene('01', {image: {url: null, outdated: false, error: 'Ort fehlt'}})]);
const episodes = [river, planned, bridge];
let notes = addNote(emptyLibraryNotes(), {episode: bridge.key, scene: '01', point: null, text: 'a'}, NOW);
notes = changeNote(addNote(notes, {episode: river.key, scene: '01', point: null, text: 'b'}, NOW), 2, {done: true}, NOW)!;

describe('Adressen der Bibliothek', () => {
  it('unterscheidet Bibliothek, Folge, Anmerkungen und Projekte', () => {
    expect(parseLibraryRoute('#bibliothek')).toEqual({view: 'bibliothek'});
    expect(parseLibraryRoute('#anmerkungen')).toEqual({view: 'anmerkungen'});
    expect(parseLibraryRoute('#erscheinungsbild')).toEqual({view: 'erscheinungsbild'});
    expect(parseLibraryRoute(episodeHash('fluss/clips/clip-01', '01a'))).toEqual({view: 'folge', episode: 'fluss/clips/clip-01', scene: '01a'});
    expect(parseLibraryRoute(episodeHash('fluss/clip-01'))).toEqual({view: 'folge', episode: 'fluss/clip-01', scene: null});
    for (const other of ['', '#/', '#/bibliothek/schnitt']) expect(parseLibraryRoute(other)).toBeNull();
    expect(parseLibraryRoute('#bibliothek/%E0%A4%A')).toEqual({view: 'bibliothek'});
  });
});

describe('Übersicht', () => {
  it('ordnet nach Serien, geplante Folgen nur auf Wunsch', () => {
    const names = (filter: Partial<typeof all>) => shelves(episodes, notes, {...all, ...filter}).map((shelf) => [shelf.name, shelf.episodes.length]);
    expect(names({})).toEqual([['FLUSS', 1], ['BRUECKE', 1]]);
    expect(names({planned: true})).toEqual([['FLUSS', 2], ['BRUECKE', 1]]);
    expect(names({open: true})).toEqual([['BRUECKE', 1]]);
    expect(names({query: 'wasser'})).toEqual([['FLUSS', 1]]);
  });

  it('zeigt an der Szenenwand nur gezeichnete Szenen', () => {
    const ids = (filter: Partial<typeof all>) => sceneWall(episodes, notes, {...all, ...filter}).map((entry) => `${entry.episode.series} ${entry.scene.id}`);
    expect(ids({})).toEqual(['fluss 01', 'fluss 02', 'bruecke 01']);
    expect(ids({query: 'steigt'})).toEqual(['fluss 01']);
    expect(ids({open: true})).toEqual(['bruecke 01']);
  });

  it('zählt fehlende Bilder und Abnahmen und findet das Titelbild', () => {
    expect(missingImages(episodes)).toBe(3);
    expect(coverScene(river)?.id).toBe('02');
    expect(coverScene(bridge)).toBeNull();
    expect(approvedCount(setApproval(notes, {episode: river.key, scene: '01', state: '01'}), river)).toBe(1);
  });
});

describe('Vor dem Rendern', () => {
  it('nennt stumme Szenen, fehlende Abnahmen und offene Anmerkungen, ohne zu sperren', () => {
    expect(beforeRender(notes, river)).toEqual({blocked: null, hints: ['1 Szene hat noch keine Aufnahme und bleibt im Film stumm: 01.', '3 Szenen sind noch nicht abgenommen.']});
    expect(beforeRender(notes, bridge).hints).toEqual(['1 Szene ist noch nicht abgenommen.', '1 Anmerkung ist noch offen.']);
    const ready = setApproval(notes, {episode: 'a', scene: '01', state: '01'});
    expect(beforeRender(ready, episode('a', [scene('01', {text: 'Ja', voiced: true})]))).toEqual({blocked: null, hints: []});
  });

  it('sperrt, solange eine Szene nicht gezeichnet ist', () => {
    expect(beforeRender(notes, episode('a', [scene('01', {drawable: false}), scene('02')])).blocked).toContain('1 Szene ist noch nicht gezeichnet (01)');
  });

  it('liest die Stelle eines Befunds', () => {
    expect(['1:04,5', '0:03,0', '', 'ganz'].map(findingSeconds)).toEqual([64.5, 3, null, null]);
  });
});

describe('Folge', () => {
  it('findet die Szene zur Zeit im Film', () => {
    const film = {url: '', durationSec: 20, createdAt: NOW, draft: false, starts: {T: 5, '01': 8, '02': 14}, check: null};
    expect([0, 5, 7.9, 8, 19].map((time) => sceneAt(film, river.scenes, time)?.id)).toEqual(['T', 'T', 'T', '01', '02']);
    expect(sceneAt(film, [], 3)).toBeNull();
  });

  it('bleibt beim Blättern am Rand stehen', () => {
    expect([sceneBeside(river.scenes, '01', 1)?.id, sceneBeside(river.scenes, '02', 1)?.id, sceneBeside(river.scenes, 'T', -1)?.id]).toEqual(['02', '02', 'T']);
  });

  it('zerlegt Titel und rechnet Klicks in Prozent um', () => {
    expect(titleParts('Klein *anfangen*.')).toEqual([{text: 'Klein ', marked: false}, {text: 'anfangen', marked: true}, {text: '.', marked: false}]);
    expect(pointIn({left: 100, top: 50, width: 800, height: 450}, 500, 95)).toEqual({x: 50, y: 10});
    expect(pointIn({left: 0, top: 0, width: 10, height: 10}, 12, -3)).toEqual({x: 100, y: 0});
  });
});
