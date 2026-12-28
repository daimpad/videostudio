import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {readFilmLines, renderEpisodeFilm, type FilmSteps} from '../../src/services/library/film';
import {withPrograms, type ToolCall} from '../../src/services/library/python';
import type {ExplainerRequest, ExplainerResult} from '../../src/services/render/renderExplainer';
import {testConfig} from '../testConfig';

const EPISODE = 'fluss-bruecke/clips/clip-01';
let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'videostudio film ü-'));
});
afterEach(() => fs.rm(root, {recursive: true, force: true}));

/** Werkzeuge und Renderer als Attrappen, die festhalten, womit sie aufgerufen wurden. */
function dummies(answers: {szenen?: object[]; pruefen?: object[]} = {}) {
  const calls: ToolCall[] = [];
  const renders: ExplainerRequest[] = [];
  const work = path.join(root, 'analysis', 'bibliothek', 'film', ...EPISODE.split('/'));
  const steps: FilmSteps = {
    tool: async (call) => {
      calls.push(call);
      const answer = call.tool === 'musik.py'
        ? ['Tempo 165 bis 171 Viertel je Minute', 'Hinweis: Der Film hat keine Stille.']
        : (call.args[0] === 'szenen'
            ? (answers.szenen ?? [{szene: '01a', neu: true, fertig: 1, von: 2}, {szene: '01b', neu: false, fertig: 2, von: 2}, {liste: path.join(work, 'szenenliste.tsv')}])
            : (answers.pruefen ?? [{fehler: [], hinweise: [{zeit: '0:03,0', text: 'Wenig Stand'}]}])
          ).map((line) => JSON.stringify(line));
      answer.forEach((line) => call.onLine?.(line));
      return answer;
    },
    timeline: async () => ({file: path.join(root, 'plan.json'), timeline: {} as never}),
    render: async (request) => {
      renders.push(request);
      request.onProgress?.(50);
      const stem = path.join(root, 'analysis', 'film', 'film-vorschau-v001');
      return {output: path.join(root, 'output', 'film', 'film-vorschau-v001.mp4'), report: `${stem}.bericht.json`, durationSec: 11, warnings: ['Verschiedene Stände']} as ExplainerResult;
    },
  };
  return {calls, renders, steps, work};
}

const request = (extra: object = {}) => ({root, config: testConfig, folder: '/filme', episode: EPISODE, draft: false, ...extra});

describe('Film einer Folge', () => {
  it('zeichnet, setzt die Musik, rendert und prüft', async () => {
    const {calls, renders, steps, work} = dummies();
    const seen: [string, number][] = [];
    const result = await renderEpisodeFilm(request({onProgress: (stage: string, percent: number) => seen.push([stage, Math.round(percent)])}), steps);
    expect(calls.map(({tool, args}) => [tool, args[0]])).toEqual([['filmbau.py', 'szenen'], ['musik.py', path.join(root, 'plan.json')], ['filmbau.py', 'pruefen']]);
    expect(renders[0]).toMatchObject({sceneList: path.join(work, 'szenenliste.tsv'), name: 'fluss-bruecke-clips-clip-01', draft: false, music: path.join(work, 'musik.wav')});
    expect(result).toEqual({
      episode: EPISODE,
      profile: null,
      draft: false,
      file: 'output/film/film-vorschau-v001.mp4',
      durationSec: 11,
      check: {fehler: [], hinweise: [{zeit: '0:03,0', text: 'Wenig Stand'}]},
      checkProblem: null,
      warnings: ['Verschiedene Stände', 'Musik: Der Film hat keine Stille.'],
    });
    expect(JSON.parse(await fs.readFile(path.join(root, 'analysis', 'film', 'film-vorschau-v001.pruefung.json'), 'utf8'))).toEqual(result.check);
    expect(seen).toContainEqual(['Szenen zeichnen: 1 von 2', 10]);
    expect(seen).toContainEqual(['Film rendern: 50 %', 58]);
    expect(seen.map(([, percent]) => percent)).toEqual([...seen.map(([, percent]) => percent)].sort((a, b) => a - b));
  });

  it('rendert im Erscheinungsbild einer anderen Organisation, getrennt vom Film der Folge', async () => {
    const work = path.join(root, 'analysis', 'bibliothek', 'film-profil', 'stadtwerk', EPISODE.replaceAll('/', '__'));
    const list = path.join(work, 'szenenliste.tsv');
    const {calls, renders, steps} = dummies({szenen: [{liste: list, profil: '/filme/profil.json'}]});
    const timelines: object[] = [];
    const timeline: FilmSteps['timeline'] = (options) => {
      timelines.push(options);
      return steps.timeline(options);
    };
    expect(await renderEpisodeFilm(request({profile: 'stadtwerk'}), {...steps, timeline})).toMatchObject({episode: EPISODE, profile: 'stadtwerk'});
    expect(calls[0].args).toEqual(['szenen', EPISODE, work, '--profil', 'stadtwerk']);
    expect(calls[2].args.slice(-2)).toEqual(['--profil', 'stadtwerk']);
    for (const options of [timelines[0], renders[0]]) expect(options).toMatchObject({sceneList: list, name: 'stadtwerk-fluss-bruecke-clips-clip-01', profile: '/filme/profil.json'});
  });

  it('rendert nicht im eigenen Erscheinungsbild, wenn das Werkzeug das Profil nicht kennt', async () => {
    const {renders, steps} = dummies();
    await expect(renderEpisodeFilm(request({profile: 'stadtwerk'}), steps)).rejects.toThrow('neuesten Stand');
    expect(renders).toEqual([]);
  });

  it('prüft einen Entwurf nicht', async () => {
    const {calls, steps} = dummies();
    expect(await renderEpisodeFilm(request({draft: true}), steps)).toMatchObject({draft: true, check: null, checkProblem: null});
    expect(calls).toHaveLength(2);
  });

  it('rendert nicht, wenn sich eine Szene nicht zeichnen lässt', async () => {
    const {renders, steps} = dummies({szenen: [{szene: '01b', fehler: '✗ Der Satz ist zu lang'}]});
    await expect(renderEpisodeFilm(request(), steps)).rejects.toThrow('Szene 01b: ✗ Der Satz ist zu lang');
    expect(renders).toEqual([]);
  });

  it('behält den fertigen Film, wenn die Prüfung nicht läuft', async () => {
    const {steps} = dummies({pruefen: [{fehlt: 'pip install pillow'}]});
    expect(await renderEpisodeFilm(request(), steps)).toMatchObject({file: 'output/film/film-vorschau-v001.mp4', check: null, checkProblem: expect.stringContaining('pip install pillow')});
  });

  it('stellt weitere Programme vorn in den Suchpfad, auch wenn er wie unter Windows „Path“ heißt', () => {
    expect(withPrograms({Path: 'alt', A: '1'}, ['neu'])).toEqual({Path: `neu${path.delimiter}alt`, A: '1'});
    expect(withPrograms({PATH: 'alt'}, [])).toEqual({PATH: 'alt'});
  });

  it('versteht die Meldungen des Werkzeugs und übergeht fremde Zeilen', () => {
    expect(readFilmLines(['Warnung', 'null', '{"liste": "a"}'])).toEqual([{}, {}, {liste: 'a'}]);
    expect(() => readFilmLines(['{"ungueltig": "Anderes Laufwerk."}'])).toThrow('Anderes Laufwerk.');
  });
});
