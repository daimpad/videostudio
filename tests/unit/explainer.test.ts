import {describe, expect, it} from 'vitest';
import path from 'node:path';
import {
  buildExplainerProps,
  CHAPTER_CARD_FRAMES,
  CHAPTER_TITLE_FRAME,
  CHAPTER_SOUND_LEVEL_DB,
  captionAt,
  captionLines,
  captionsFromWords,
  explainerSrtCues,
  explainerTranscript,
  DEFAULT_EXPLAINER_DESIGN,
  FRAME_CARD_CLAIM,
  FRAME_CARD_PAUSE_FRAMES,
  FRAME_SOUND_LEVEL_DB,
  frameCardMinFrames,
  frameCardMovements,
  OVERLAY_MOVE_FRAMES,
  overlayLastStart,
  overlayMarkerStart,
  parseSceneFile,
  parseSceneList,
  placeExplainerSounds,
  placeExplainerVoice,
  sceneAtFrame,
  splitCaptions,
  type ExplainerOverlay,
  type ExplainerScene,
  type ExplainerWord,
} from '../../src/shared/explainer';

const HEADER = 'szene\tabschnitt\tdauer_geplant_s\twoerter\tdauer_geschaetzt_s\tbild\tanimation\tinhalt\tdatei_vertonung';

function scene(id: string, durationSec: number, text = ''): ExplainerScene {
  return {id, section: 'Einstieg', durationSec, picture: 'Brücke im Nebel', animation: 'Nebel lichtet sich', content: 'Erika Beispiel geht über die Fluss-Brücke.', text};
}

describe('DEFAULT_EXPLAINER_DESIGN', () => {
  it('nimmt die vier Farben der Hausgestaltung und gedämpfte Schrift als Tinte mit 66 % Deckkraft', () => {
    expect(DEFAULT_EXPLAINER_DESIGN.colors).toEqual({
      background: '#FFFEE5',
      sheet: '#FFFFFF',
      ink: '#000000',
      marker: '#00FF9C',
      muted: '#000000A8',
    });
    expect(DEFAULT_EXPLAINER_DESIGN.captionCharsPerLine).toBe(42);
    expect(Math.round((parseInt(DEFAULT_EXPLAINER_DESIGN.colors.muted.slice(7), 16) / 255) * 100)).toBe(66);
  });
});

describe('parseSceneList', () => {
  it('liest Spalten nach der Kopfzeile und holt den Sprechertext aus der genannten Datei', () => {
    const tsv = [HEADER, '1\tEinstieg\t20\t9\t4.0\tBrücke im Nebel\tNebel lichtet sich\tAnkunft an der Brücke\tvertonung/1.txt', '2\tAbspann\t10\t0\t\tKennung\tAbblende\tAbspann\t'].join('\n');
    const texts: Record<string, string> = {'vertonung/1.txt': 'Erika Beispiel geht\nüber die Fluss-Brücke.\n'};
    const scenes = parseSceneList(tsv, (file) => texts[file] ?? null);
    expect(scenes).toEqual([
      {id: '1', section: 'Einstieg', durationSec: 20, picture: 'Brücke im Nebel', animation: 'Nebel lichtet sich', content: 'Ankunft an der Brücke', text: 'Erika Beispiel geht über die Fluss-Brücke.'},
      {id: '2', section: 'Abspann', durationSec: 10, picture: 'Kennung', animation: 'Abblende', content: 'Abspann', text: ''},
    ]);
  });

  it('nimmt eine fehlende Textdatei als Szene ohne Text', () => {
    const tsv = [HEADER, '1\tEinstieg\t5\t0\t\tBild\tAnimation\tInhalt\tvertonung/fehlt.txt'].join('\n');
    expect(parseSceneList(tsv, () => null)[0].text).toBe('');
  });

  it('nennt fehlende Spalten', () => {
    expect(() => parseSceneList('szene\tinhalt\n1\tx', () => null)).toThrow(/abschnitt, dauer_geplant_s, bild, animation/);
  });

  it('weist eine Szene ohne gültige Dauer mit ihrer Kennung ab', () => {
    const tsv = [HEADER, '7\tEinstieg\t\t0\t\tBild\tAnimation\tInhalt\t'].join('\n');
    expect(() => parseSceneList(tsv, () => null)).toThrow(/Szene 7: .*Dauer/);
  });

  it('weist eine leere Liste ab', () => {
    expect(() => parseSceneList(HEADER, () => null)).toThrow(/keine Szenen/);
  });
});

describe('captionLines', () => {
  it('bricht einen Untertitel an Wortgrenzen in Zeilen von höchstens der erlaubten Länge um', () => {
    const lines = captionLines('Erika Beispiel liest jeden Morgen den Pegel an der Fluss-Brücke ab und trägt ihn ein.', 42);
    expect(lines).toEqual(['Erika Beispiel liest jeden Morgen den', 'Pegel an der Fluss-Brücke ab und trägt ihn', 'ein.']);
  });

  it('lässt einen kurzen Untertitel in einer Zeile und ein überlanges Wort allein in seiner Zeile', () => {
    expect(captionLines('Kurz.', 42)).toEqual(['Kurz.']);
    expect(captionLines('Ein Donaudampfschifffahrtsgesellschaftskapitänsmütze', 20)).toEqual(['Ein', 'Donaudampfschifffahrtsgesellschaftskapitänsmütze']);
  });
});

describe('splitCaptions', () => {
  it('macht jeden Untertitel höchstens zwei umgebrochene Zeilen lang', () => {
    const text = 'Erika Beispiel liest jeden Morgen den Pegel an der Fluss-Brücke ab und trägt ihn in eine Tabelle ein, die im Rathaus aushängt';
    const chunks = splitCaptions(text, 300, 42);
    expect(chunks.map((chunk) => chunk.text).join(' ')).toBe(text);
    for (const chunk of chunks) expect(captionLines(chunk.text, 42).length).toBeLessThanOrEqual(2);
  });

  it('beendet Untertitel am Satzende und verteilt die Bilder nach Zeichen ohne Lücke', () => {
    const chunks = splitCaptions('Erika Beispiel geht über die Brücke. Der Fluss ist ruhig.', 100, 20);
    expect(chunks.map((chunk) => chunk.text)).toEqual(['Erika Beispiel geht über die Brücke.', 'Der Fluss ist ruhig.']);
    expect(chunks[0].from).toBe(0);
    expect(chunks[0].to).toBe(chunks[1].from);
    expect(chunks[1].to).toBe(100);
    expect(chunks[0].to).toBeGreaterThan(50);
  });

  it('bricht lange Sätze nach höchstens zwei Zeilen um', () => {
    const text = 'eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn';
    const chunks = splitCaptions(text, 300, 20);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.text.length).toBeLessThanOrEqual(40);
    expect(chunks.map((chunk) => chunk.text).join(' ')).toBe(text);
  });

  it('liefert für leeren Text keine Untertitel', () => {
    expect(splitCaptions('  ', 30, 20)).toEqual([]);
  });

  it('gibt bei sehr kurzen Szenen jedem Untertitel mindestens ein Bild', () => {
    const chunks = splitCaptions('Eins. Zwei. Drei.', 2, 2);
    for (const chunk of chunks) expect(chunk.to).toBeGreaterThan(chunk.from);
  });
});

describe('buildExplainerProps', () => {
  it('legt Szenen auf ganze Bilder hintereinander und summiert die Länge', () => {
    const props = buildExplainerProps('Probe', [scene('1', 2.01), scene('2', 0.01), scene('3', 1.5, 'Ein Satz.')]);
    expect(props.scenes.map((s) => [s.startFrame, s.frames])).toEqual([[0, 60], [60, 1], [61, 45]]);
    expect(props.durationInFrames).toBe(106);
    expect(props.design).toEqual(DEFAULT_EXPLAINER_DESIGN);
    expect(props.scenes[2].captions).toEqual([{text: 'Ein Satz.', from: 0, to: 45}]);
  });

  it('weist einen Film ohne Szenen ab', () => {
    expect(() => buildExplainerProps('Probe', [])).toThrow(/mindestens eine Szene/);
  });
});

describe('sceneAtFrame und captionAt', () => {
  const props = buildExplainerProps('Probe', [scene('1', 1, 'Erster Satz hier. Zweiter Satz dort.'), scene('2', 1)], {...DEFAULT_EXPLAINER_DESIGN, captionCharsPerLine: 20});

  it('findet die Szene eines Bildes', () => {
    expect(sceneAtFrame(props, 0).id).toBe('1');
    expect(sceneAtFrame(props, 29).id).toBe('1');
    expect(sceneAtFrame(props, 30).id).toBe('2');
  });

  it('findet den Untertitel eines Bildes und nichts danach', () => {
    const first = props.scenes[0];
    expect(captionAt(first, 0)?.text).toBe('Erster Satz hier.');
    expect(captionAt(first, 29)?.text).toBe('Zweiter Satz dort.');
    expect(captionAt(first, 30)).toBeNull();
  });
});

describe('explainerSrtCues', () => {
  it('macht aus den Untertiteln aller Szenen SRT-Einträge in Sekunden des ganzen Films, umgebrochen wie im Bild', () => {
    const props = buildExplainerProps('Probe', [scene('1', 1, 'Erster Satz hier. Zweiter Satz dort.'), scene('2', 2, 'Erika Beispiel liest den Pegel ab.')], {...DEFAULT_EXPLAINER_DESIGN, captionCharsPerLine: 20});
    const [first, second] = props.scenes;
    expect(explainerSrtCues(props)).toEqual([
      ...first.captions.map((chunk) => ({start: chunk.from / 30, end: chunk.to / 30, lines: captionLines(chunk.text, 20)})),
      ...second.captions.map((chunk) => ({start: (30 + chunk.from) / 30, end: (30 + chunk.to) / 30, lines: captionLines(chunk.text, 20)})),
    ]);
    expect(explainerSrtCues(props).map((cue) => cue.lines)).toEqual([['Erster Satz hier.'], ['Zweiter Satz dort.'], ['Erika Beispiel liest', 'den Pegel ab.']]);
  });

  it('nimmt Kapitelkarten und Szenen ohne Text nicht auf', () => {
    const props = buildExplainerProps('Probe', [{...scene('1', 1, 'Ein Satz.'), chapter: {number: '1', title: 'Planen'}}, scene('2', 1)]);
    expect(explainerSrtCues(props)).toEqual([{start: CHAPTER_CARD_FRAMES / 30, end: (CHAPTER_CARD_FRAMES + 30) / 30, lines: ['Ein Satz.']}]);
  });
});

describe('Leseform der Untertitel', () => {
  it('schreibt Datum und Jahr mit und ohne Wortzeiten als Ziffern, der Punkt des Tages beendet keinen Satz', () => {
    const text = 'Die Pflicht gilt seit dem zweiten Februar zweitausendfünfundzwanzig.';
    const words = text.split(' ').map((word, index) => ({text: word, startSec: index * 0.4, endSec: index * 0.4 + 0.3}));
    const read = 'Die Pflicht gilt seit dem 2.\u00a0Februar 2025.';
    expect(captionsFromWords(words, 120, 30, 60).map((chunk) => chunk.text)).toEqual([read]);
    expect(splitCaptions(text, 120, 60).map((chunk) => chunk.text)).toEqual([read]);
  });

  it('trennt Tag und Monat nicht am Zeilenende', () => {
    expect(captionLines('seit dem 2.\u00a0Februar', 12)).toEqual(['seit dem', '2.\u00a0Februar']);
  });
});

describe('explainerTranscript', () => {
  it('ordnet ganze Sätze nach Kapiteln, je Szene ein Absatz', () => {
    const props = buildExplainerProps(
      'Probe',
      [scene('1', 2, 'Erika Beispiel liest den Pegel ab.'), {...scene('2', 1, 'Erster Satz hier. Zweiter Satz dort.'), chapter: {number: '1', title: 'Planen'}}, scene('3', 1, 'Dritter Satz.')],
      {...DEFAULT_EXPLAINER_DESIGN, captionCharsPerLine: 20},
    );
    const start = (index: number) => props.scenes[index].startFrame / 30;
    const {chapters} = explainerTranscript(props);
    expect(chapters.map((chapter) => [chapter.title, chapter.startSec, chapter.paragraphs.map((paragraph) => paragraph.sentences.map((sentence) => sentence.text))])).toEqual([
      ['Beginn', 0, [['Erika Beispiel liest den Pegel ab.']]],
      ['Planen', start(1), [['Erster Satz hier.', 'Zweiter Satz dort.'], ['Dritter Satz.']]],
    ]);
    expect(chapters[1].paragraphs[1].sentences[0].startSec).toBe(start(3));
  });

  it('nennt je Absatz, was im Bild zu sehen ist, auch bei einer stummen Szene', () => {
    const list = [`${HEADER}\tim_bild`, '1\tEinstieg\t2\t\t\tBrücke\t\t\tvertonung/1.txt\tEine Person steht auf der Brücke.', '2\tNebel\t2\t\t\tNebel\t\t\t\tDie Brücke liegt im Nebel.', '3\tLeer\t2\t\t\tLeer\t\t\t\t'].join('\n');
    const scenes = parseSceneList(list, () => 'Erster Satz hier.');
    const {chapters} = explainerTranscript(buildExplainerProps('Probe', scenes, DEFAULT_EXPLAINER_DESIGN));
    expect(chapters[0].paragraphs).toEqual([
      {picture: 'Eine Person steht auf der Brücke.', sentences: [{startSec: 0, text: 'Erster Satz hier.'}]},
      {picture: 'Die Brücke liegt im Nebel.', sentences: []},
    ]);
  });
});

describe('withExplainerEncoder', () => {
  it('stellt x264 ohne B-Bilder und ohne Makroblock-Baum ein, die Ausgabedatei bleibt am Ende', async () => {
    const {withExplainerEncoder} = await import('../../src/services/render/renderExplainer');
    expect(withExplainerEncoder(['-i', '-', '-c:v', 'libx264', '-crf', '18', '-y', 'bild.mp4'])).toEqual(['-i', '-', '-c:v', 'libx264', '-crf', '18', '-y', '-bf', '0', '-x264-params', 'mbtree=0', 'bild.mp4']);
  });

  it('lässt das Kopieren in den Container unverändert', async () => {
    const {withExplainerEncoder} = await import('../../src/services/render/renderExplainer');
    const copy = ['-i', 'vorher.mp4', '-an', '-c:v', 'copy', '-y', '-f', 'mp4', 'nachher.mp4'];
    expect(withExplainerEncoder(copy)).toEqual(copy);
  });
});

describe('sceneTextPath', () => {
  it('nimmt eine Datei im Ordner der Szenenliste an', async () => {
    const {sceneTextPath} = await import('../../src/services/render/renderExplainer');
    const base = path.resolve('szenen');
    expect(sceneTextPath(base, 'vertonung/szene-01.txt')).toBe(path.join(base, 'vertonung', 'szene-01.txt'));
  });

  it('weist eine Datei außerhalb des Ordners ab', async () => {
    const {sceneTextPath} = await import('../../src/services/render/renderExplainer');
    const base = path.resolve('szenen');
    expect(() => sceneTextPath(base, '../geheim.txt')).toThrow(/außerhalb/);
    expect(() => sceneTextPath(base, path.resolve('/tmp/x.txt'))).toThrow(/außerhalb/);
  });
});

/** Ein gezeichnetes Bild der Szene: ein schwarzes Quadrat an der Stelle x. */
function svgFrame(x: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080"><rect x="${x}" y="300" width="200" height="200" fill="#000000"/></svg>`;
}

function sceneFile(frames: number, sounds: {frame: number; id: string; file: string; levelDb: number}[] = []) {
  return {scene: 'bruecke', fps: 30, width: 1920, height: 1080, frames: Array.from({length: frames}, (_, index) => svgFrame(100 + index)), sounds};
}

describe('Spalte szenendatei', () => {
  it('liest die Szenendatei einer Zeile und lässt Zeilen ohne sie Tafeln', () => {
    const tsv = [`${HEADER}\tszenendatei`, '1\tEinstieg\t20\t9\t4.0\tBrücke\tZeichnen\tAnkunft\t\tszenen/bruecke.szene.json', '2\tAbspann\t10\t0\t\tKennung\tAbblende\tAbspann\t\t'].join('\n');
    const scenes = parseSceneList(tsv, () => null);
    expect(scenes[0].sceneFile).toBe('szenen/bruecke.szene.json');
    expect('sceneFile' in scenes[1]).toBe(false);
  });
});

describe('parseSceneFile', () => {
  it('nimmt eine gültige Szenendatei an', () => {
    const parsed = parseSceneFile(sceneFile(3, [{frame: 2, id: 'ui_confirm', file: '../klang/ui_confirm.mp3', levelDb: -12}]), 'bruecke.szene.json');
    expect(parsed.frames).toHaveLength(3);
    expect(parsed.sounds[0].id).toBe('ui_confirm');
  });

  it('weist einen Klang hinter dem letzten Bild mit Datei und Kennung ab', () => {
    expect(() => parseSceneFile(sceneFile(3, [{frame: 3, id: 'ui_confirm', file: 'ui_confirm.mp3', levelDb: -12}]), 'bruecke.szene.json')).toThrow(
      /bruecke\.szene\.json.*ui_confirm.*Bild 3.*3 Bilder/,
    );
  });

  it('weist ein anderes Format und Bilder ohne SVG ab', () => {
    expect(() => parseSceneFile({...sceneFile(1), width: 1080, height: 1920}, 'hoch.szene.json')).toThrow(/hoch\.szene\.json/);
    expect(() => parseSceneFile({...sceneFile(1), frames: ['<g/>']}, 'roh.szene.json')).toThrow(/SVG/);
    expect(() => parseSceneFile({...sceneFile(1), frames: []}, 'leer.szene.json')).toThrow(/leer\.szene\.json/);
  });
});

describe('buildExplainerProps mit gezeichneten Szenen', () => {
  const tafel = scene('1', 1);
  const gezeichnet: ExplainerScene = {...scene('2', 5, 'Erika Beispiel zeigt auf die Tafel.'), sceneFile: 'szenen/bruecke.szene.json'};

  it('nimmt die Länge aus der Szenendatei und nicht aus der geplanten Dauer', () => {
    const films = new Map([['szenen/bruecke.szene.json', {src: 'http://127.0.0.1:1/x/bruecke.szene.json', frames: 45}]]);
    const props = buildExplainerProps('Probe', [tafel, gezeichnet], DEFAULT_EXPLAINER_DESIGN, 30, films);
    expect(props.scenes.map((s) => [s.startFrame, s.frames])).toEqual([[0, 30], [30, 45]]);
    expect(props.scenes[1].film).toEqual({src: 'http://127.0.0.1:1/x/bruecke.szene.json', frames: 45});
    expect('film' in props.scenes[0]).toBe(false);
    expect(props.scenes[1].captions.at(-1)?.to).toBe(45);
    expect(props.durationInFrames).toBe(75);
  });

  it('bricht ab, wenn eine Szenendatei nicht geladen wurde', () => {
    expect(() => buildExplainerProps('Probe', [gezeichnet])).toThrow(/Szene 2.*szenen\/bruecke\.szene\.json/);
  });
});

describe('placeExplainerSounds', () => {
  it('legt jeden Klang auf das Bild im Film und ordnet nach der Zeit', () => {
    const files: Record<string, {frame: number; id: string; file: string; levelDb: number}[]> = {
      'a.szene.json': [
        {frame: 20, id: 'ui_confirm', file: 'klang/ui_confirm.mp3', levelDb: -12},
        {frame: 5, id: 'comm_keypoint', file: 'klang/comm_keypoint.mp3', levelDb: -8},
      ],
      'b.szene.json': [{frame: 0, id: 'ui_confirm', file: 'klang/ui_confirm.mp3', levelDb: -12}],
    };
    const films = new Map([
      ['a.szene.json', {src: 'http://127.0.0.1:1/a', frames: 40}],
      ['b.szene.json', {src: 'http://127.0.0.1:1/b', frames: 10}],
    ]);
    const props = buildExplainerProps(
      'Probe',
      [scene('1', 1), {...scene('2', 9), sceneFile: 'a.szene.json'}, {...scene('3', 9), sceneFile: 'b.szene.json'}],
      DEFAULT_EXPLAINER_DESIGN,
      30,
      films,
    );
    const placed = placeExplainerSounds(props, (file) => files[file]);
    expect(placed.map((sound) => [sound.sceneId, sound.id, sound.startFrame, sound.sceneFile])).toEqual([
      ['2', 'comm_keypoint', 35, 'a.szene.json'],
      ['2', 'ui_confirm', 50, 'a.szene.json'],
      ['3', 'ui_confirm', 70, 'b.szene.json'],
    ]);
    expect(placed[0]).toMatchObject({file: 'klang/comm_keypoint.mp3', levelDb: -8});
  });
});

describe('explainerSoundTracks', () => {
  it('setzt den Klang relativ zur Stimme und lässt ihn höchstens bis zum Ende des Films laufen', async () => {
    const {explainerSoundTracks} = await import('../../src/services/render/renderExplainer');
    const tracks = explainerSoundTracks(
      [
        {sceneId: '2', sceneFile: 'a.szene.json', id: 'comm_keypoint', file: 'k.mp3', startFrame: 30, levelDb: -8},
        {sceneId: '2', sceneFile: 'a.szene.json', id: 'transition_chapter', file: 'u.mp3', startFrame: 75, levelDb: -12},
      ],
      (sound) => (sound.id === 'comm_keypoint' ? {path: '/bib/k.mp3', channels: 1, durationSec: 0.6, lufs: -20.8} : {path: '/bib/u.mp3', channels: 2, durationSec: 1.4, lufs: -20.4}),
      -14,
      90,
      30,
    );
    // Ziel: Stimme -14 LUFS, Klang 8 dB darunter, also -22 LUFS. Die Datei hat -20,8, sie wird um 1,2 dB leiser.
    expect(tracks[0]).toEqual({file: '/bib/k.mp3', channels: 1, startSec: 1, fromSec: 0, durationSec: 0.6, gainDb: -1.2, fadeInSec: 0, fadeOutSec: 0});
    // Der zweite Klang beginnt 0,5 s vor dem Ende des Films und wird dort abgeschnitten.
    expect(tracks[1]).toMatchObject({file: '/bib/u.mp3', channels: 2, startSec: 2.5, durationSec: 0.5, gainDb: -5.6});
  });
});

describe('sceneFilePath', () => {
  it('nimmt eine Szenendatei im Ordner der Szenenliste an und weist eine außerhalb ab', async () => {
    const {sceneFilePath} = await import('../../src/services/render/renderExplainer');
    const base = path.resolve('szenen');
    expect(sceneFilePath(base, 'gezeichnet/bruecke.szene.json')).toBe(path.join(base, 'gezeichnet', 'bruecke.szene.json'));
    expect(() => sceneFilePath(base, '../fremd.szene.json')).toThrow(/Szenendatei .*außerhalb/);
  });
});

/** Wörter mit Zeiten in Sekunden ab Beginn der Szene. */
function words(...entries: [string, number, number][]): ExplainerWord[] {
  return entries.map(([text, startSec, endSec]) => ({text, startSec, endSec}));
}

describe('parseSceneFile mit Stimme', () => {
  const voice = [
    {file: '../vertonung/clip-01_s03.mp3', fromSec: 0, toSec: 1.2, frame: 18},
    {file: '../vertonung/clip-01_s03.mp3', fromSec: 1.2, toSec: 2.4, frame: 60},
  ];
  const spoken = words(['Erika', 0.8, 1.1], ['zeigt.', 1.1, 1.5], ['Die', 2.2, 2.4], ['Brücke.', 2.4, 2.9]);

  it('nimmt Stücke der Aufnahme und Wortzeiten an', () => {
    const parsed = parseSceneFile({...sceneFile(100), voice, words: spoken}, 'bruecke.szene.json');
    expect(parsed.voice).toHaveLength(2);
    expect(parsed.words?.[3]).toEqual({text: 'Brücke.', startSec: 2.4, endSec: 2.9});
  });

  it('lässt Szenendateien ohne Stimme gelten', () => {
    expect(parseSceneFile(sceneFile(3), 'still.szene.json').voice).toBeUndefined();
  });

  it('weist ein Stück ab, das über das Ende der Szene reicht', () => {
    // Bild 60 ist 2 s, das Stück dauert 1,2 s: Es reicht bis 3,2 s, die Szene hat 90 Bilder, also 3 s.
    expect(() => parseSceneFile({...sceneFile(90), voice, words: spoken}, 'kurz.szene.json')).toThrow(/kurz\.szene\.json.*Stück 2 der Stimme reicht bis 3,2 s.*3 s lang/);
  });

  it('weist Stücke ab, die sich überlagern, und ein Stück ohne Länge', () => {
    const over = [voice[0], {...voice[1], frame: 40}];
    expect(() => parseSceneFile({...sceneFile(100), voice: over, words: spoken}, 'a.szene.json')).toThrow(/Stück 2 der Stimme beginnt, bevor Stück 1 endet/);
    const empty = [{...voice[0], toSec: 0}];
    expect(() => parseSceneFile({...sceneFile(100), voice: empty, words: spoken}, 'b.szene.json')).toThrow(/Stück 1 der Stimme/);
  });

  it('verlangt Wortzeiten zur Stimme, in Sprechfolge und innerhalb der Szene', () => {
    expect(() => parseSceneFile({...sceneFile(100), voice}, 'a.szene.json')).toThrow(/Wörter/);
    expect(() => parseSceneFile({...sceneFile(100), words: spoken}, 'b.szene.json')).toThrow(/Stimme/);
    const unsorted = words(['Brücke.', 2.4, 2.9], ['Erika', 0.8, 1.1]);
    expect(() => parseSceneFile({...sceneFile(100), voice, words: unsorted}, 'c.szene.json')).toThrow(/Reihenfolge/);
    const late = words(['Erika', 0.8, 1.1], ['zeigt.', 3.2, 3.5]);
    expect(() => parseSceneFile({...sceneFile(100), voice, words: late}, 'd.szene.json')).toThrow(/zeigt\..*3,5 s/);
    const backwards = words(['Erika', 1.1, 0.8]);
    expect(() => parseSceneFile({...sceneFile(100), voice, words: backwards}, 'e.szene.json')).toThrow(/Erika/);
  });
});

describe('parseSceneFile mit Einblendungen', () => {
  const overlays: ExplainerOverlay[] = [
    {id: 'ort', kind: 'bezeichnung', frame: 18, x: 120, y: 120, anchor: 'oben-links', text: 'Fluss-Brücke'},
    {id: 'pfeiler', kind: 'bezeichnung', frame: 33, x: 960, y: 300, anchor: 'unten-mitte', text: 'Pfeiler'},
    {id: 'pegel', kind: 'karte', frame: 48, x: 1100, y: 120, anchor: 'oben-links', label: 'Pegel', title: '*4,20 m*', lines: ['am Morgen']},
    {id: 'frage', kind: 'zeile', frame: 63, x: 120, y: 400, anchor: 'oben-links', text: 'Wer prüft?', number: 1},
    {id: 'planen', kind: 'schritt', frame: 78, x: 360, y: 500, anchor: 'oben-links', number: 1, text: 'Planen'},
    {id: 'achse', kind: 'linie', frame: 93, x: 120, y: 700, anchor: 'oben-links', to: [1800, 700], dashed: true},
  ];

  it('nimmt die fünf Arten mit ihren Feldern an', () => {
    const parsed = parseSceneFile({...sceneFile(150), overlays}, 'bruecke.szene.json');
    expect(parsed.overlays?.map((overlay) => overlay.kind)).toEqual(['bezeichnung', 'bezeichnung', 'karte', 'zeile', 'schritt', 'linie']);
    expect(parseSceneFile(sceneFile(3), 'still.szene.json').overlays).toBeUndefined();
  });

  it('verlangt je Art ihr Feld', () => {
    const without = (index: number, field: string) => overlays.map((overlay, i) => (i === index ? Object.fromEntries(Object.entries(overlay).filter(([key]) => key !== field)) : overlay));
    expect(() => parseSceneFile({...sceneFile(150), overlays: without(0, 'text')}, 'a.szene.json')).toThrow(/a\.szene\.json.*Einblendung ort.*bezeichnung braucht text/);
    expect(() => parseSceneFile({...sceneFile(150), overlays: without(2, 'title')}, 'b.szene.json')).toThrow(/Einblendung pegel.*karte braucht title/);
    expect(() => parseSceneFile({...sceneFile(150), overlays: without(4, 'number')}, 'c.szene.json')).toThrow(/Einblendung planen.*schritt braucht number/);
    expect(() => parseSceneFile({...sceneFile(150), overlays: without(5, 'to')}, 'd.szene.json')).toThrow(/Einblendung achse.*linie braucht to/);
  });

  it('weist zwei Marker in einer Einblendung, ein Bild hinter dem Ende und doppelte Kennungen ab', () => {
    const twice = [{...overlays[2], lines: ['*am* Morgen']}];
    expect(() => parseSceneFile({...sceneFile(150), overlays: twice}, 'a.szene.json')).toThrow(/Einblendung pegel.*höchstens ein Marker/);
    expect(() => parseSceneFile({...sceneFile(90), overlays}, 'kurz.szene.json')).toThrow(/kurz\.szene\.json.*Einblendung achse.*Bild 93.*90 Bilder/);
    expect(() => parseSceneFile({...sceneFile(150), overlays: [overlays[0], {...overlays[1], id: 'ort'}]}, 'c.szene.json')).toThrow(/Einblendung ort.*zweimal/);
  });

  it('lässt eine Einblendung wieder gehen, frühestens wenn sie samt Marker steht', () => {
    const card = overlays[2]; // erscheint ab Bild 48, ihr Marker wächst ab Bild 72 und steht ab Bild 87
    const leaving = (leaveFrame: number, count = 150) => () => parseSceneFile({...sceneFile(count), overlays: [{...card, leaveFrame}]}, 'geht.szene.json');
    expect(leaving(87)().overlays?.[0].leaveFrame).toBe(87);
    expect(leaving(86)).toThrow(/geht\.szene\.json.*Einblendung pegel.*geht ab Bild 86.*steht erst ab Bild 87/);
    expect(() => parseSceneFile({...sceneFile(150), overlays: [{...overlays[0], leaveFrame: overlays[0].frame + 14}]}, 'a.szene.json')).toThrow(/Einblendung ort.*geht/);
  });

  it('weist eine Einblendung ab, die am Ende der Szene noch dabei ist zu gehen', () => {
    const card = {...overlays[2], leaveFrame: 100};
    expect(() => parseSceneFile({...sceneFile(115), overlays: [card]}, 'a.szene.json')).not.toThrow();
    expect(() => parseSceneFile({...sceneFile(114), overlays: [card]}, 'b.szene.json')).toThrow(/Einblendung pegel.*Bild 115.*114 Bilder/);
  });

  it('kennt keine anderen Arten und Felder', () => {
    expect(() => parseSceneFile({...sceneFile(150), overlays: [{...overlays[0], kind: 'label'}]}, 'a.szene.json')).toThrow(/a\.szene\.json/);
    expect(() => parseSceneFile({...sceneFile(150), overlays: [{...overlays[0], color: '#00FF9C'}]}, 'b.szene.json')).toThrow(/b\.szene\.json/);
  });

  it('lässt den Marker nach dem Erscheinen und einer Pause wie auf den Rahmenkarten wachsen', () => {
    expect(OVERLAY_MOVE_FRAMES).toBe(15);
    expect(overlayMarkerStart(overlays[2])).toBe(48 + 15 + FRAME_CARD_PAUSE_FRAMES);
    expect(overlayMarkerStart(overlays[0])).toBeNull();
  });
});

describe('parseSceneFile mit Zeichen', () => {
  // So gibt build-kamera des CI ein Zeichen aus dem Zeichensatz aus: ganz in Tinte, die Striche in jeder Größe 4 px.
  // Der grüne Punkt neben dem Zeichen ist seit dem 25. 12. 2026 abgeschafft.
  const terminal: ExplainerOverlay = {
    id: 'konsole',
    kind: 'zeichen',
    frame: 24,
    x: 760,
    y: 140,
    anchor: 'oben-links',
    sign: 'nz-terminal',
    size: 96,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="96" height="96" fill="none" stroke="#000000" stroke-width="2.7" stroke-linecap="square" stroke-linejoin="miter"><path d="M10 18 L22 30 L10 42"/><path d="M28 46 H54"/></svg>',
  };
  const bug: ExplainerOverlay = {
    id: 'fehler',
    kind: 'zeichen',
    frame: 126,
    x: 1180,
    y: 560,
    anchor: 'unten-mitte',
    sign: 'nz-bug',
    size: 64,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="#000000" stroke-width="4" stroke-linecap="square" stroke-linejoin="miter"><rect x="20" y="20" width="24" height="30"/><path d="M24 20 A8 8 0 0 1 40 20"/></svg>',
  };

  it('nimmt Zeichen in Tinte an, die keinen Marker haben', () => {
    const parsed = parseSceneFile({...sceneFile(200), overlays: [terminal, bug]}, 'zeichen.szene.json');
    expect(parsed.overlays?.map((overlay) => [overlay.kind, overlay.sign, overlay.size])).toEqual([
      ['zeichen', 'nz-terminal', 96],
      ['zeichen', 'nz-bug', 64],
    ]);
    expect(overlayMarkerStart(terminal)).toBeNull();
    expect(overlayMarkerStart(bug)).toBeNull();
    expect(() => parseSceneFile({...sceneFile(126), overlays: [bug]}, 'kurz.szene.json')).toThrow(/Einblendung fehler.*126 Bilder/);
  });

  it('verlangt das Zeichen als SVG in seiner Größe', () => {
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, svg: undefined}]}, 'a.szene.json')).toThrow(/Einblendung konsole.*zeichen braucht svg/);
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, size: 100}]}, 'b.szene.json')).toThrow(/b\.szene\.json/);
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, size: 128}]}, 'c.szene.json')).toThrow(/Einblendung konsole.*96 × 96 px.*128 px/);
  });

  it('weist Schrift, Skripte, Verweise und fremde Farben im Zeichen ab', () => {
    const inner = (svg: string) => terminal.svg!.replace('<path d="M28 46 H54"/>', svg);
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, svg: inner('<text>root</text>')}]}, 'a.szene.json')).toThrow(/Einblendung konsole.*text/);
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, svg: inner('<script>x()</script>')}]}, 'b.szene.json')).toThrow(/Einblendung konsole.*script/);
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, svg: inner('<path d="M0 0" onload="x()"/>')}]}, 'c.szene.json')).toThrow(/Einblendung konsole.*onload/);
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, svg: inner('<image href="a.png"/>')}]}, 'd.szene.json')).toThrow(/Einblendung konsole.*image/);
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, svg: inner('<path d="M0 0" fill="#B7FFE0"/>')}]}, 'e.szene.json')).toThrow(/Einblendung konsole.*#B7FFE0/);
  });

  it('weist Grün im Zeichen ab, als Fläche und als Punkt daneben', () => {
    const punkt = bug.svg!.replace('</svg>', '<rect x="54" y="54" width="6" height="6" fill="#00FF9C" stroke="none"/></svg>');
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...bug, svg: punkt}]}, 'a.szene.json')).toThrow(/Einblendung fehler.*#00FF9C/);
    const flaeche = bug.svg!.replace('height="30"/>', 'height="30" fill="#00FF9C"/>');
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...bug, svg: flaeche}]}, 'b.szene.json')).toThrow(/Einblendung fehler.*#00FF9C/);
  });

  it('liest ältere Szenendateien mit green: false, aber kein grünes Zeichen', () => {
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, green: false}]}, 'a.szene.json')).not.toThrow();
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, green: true}]}, 'b.szene.json')).toThrow(/b\.szene\.json/);
  });

  it('kennt an einem Zeichen keine Texte und an anderen Arten keine Zeichenfelder', () => {
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{...terminal, text: 'root'}]}, 'a.szene.json')).toThrow(/Einblendung konsole.*zeichen hat kein text/);
    expect(() => parseSceneFile({...sceneFile(200), overlays: [{id: 'z', kind: 'zeile', frame: 1, x: 0, y: 0, anchor: 'oben-links', text: 'Wer?', size: 96}]}, 'b.szene.json')).toThrow(/Einblendung z.*zeile hat kein size/);
  });
});

describe('parseSceneFile mit Tabelle und Balkenbild', () => {
  // So rechnet build-kamera des CI eine Tabelle, deren Spalten mit ihrem Stichwort erscheinen, und ein Balkenbild,
  // dessen Balken zusammen wachsen; Breiten, Längen und Bilder stehen fest, das Studio zeichnet nur.
  const table: ExplainerOverlay = {
    id: 'felder',
    kind: 'tabelle',
    frame: 24,
    x: 120,
    y: 120,
    anchor: 'oben-links',
    table: {
      head: ['Feld', 'Länge', 'Last', 'Prüfung'],
      rows: [
        ['Nord', '42 m', '40 t', '✓'],
        ['Mitte', '60 m', '*unklar*', '–'],
      ],
      gaps: [[1, 2]],
      widths: [125, 136, 142, 171],
      headFrames: [24, 44, 59, 98],
      cellFrames: [
        [24, 44, 59, 98],
        [24, 44, 59, 98],
      ],
    },
    markerFrame: 83,
  };
  const bars: ExplainerOverlay = {
    id: 'last',
    kind: 'balken',
    frame: 14,
    x: 120,
    y: 500,
    anchor: 'oben-links',
    bars: [
      {label: 'Fluss-Brücke', value: '1.240', length: 320, frame: 38},
      {label: 'Steg', value: '310', length: 80, frame: 38},
      {label: 'Bahnbrücke', value: '2.480', length: 640, frame: 38},
    ],
    markedBar: 0,
    markerFrame: 62,
  };
  const parse = (overlay: unknown, frames = 150, name = 'tabelle.szene.json') => parseSceneFile({...sceneFile(frames), overlays: [overlay]}, name);
  const withTable = (change: Partial<NonNullable<ExplainerOverlay['table']>>) => ({...table, table: {...table.table, ...change}});

  it('nimmt Tabelle und Balkenbild an und lässt den Marker ab dem Bild wachsen, das die Szene nennt', () => {
    const parsed = parseSceneFile({...sceneFile(150), overlays: [table, bars]}, 'bruecke.szene.json');
    expect(parsed.overlays?.map((overlay) => overlay.kind)).toEqual(['tabelle', 'balken']);
    expect(overlayMarkerStart(table)).toBe(83);
    expect(overlayMarkerStart(bars)).toBe(62);
    expect(overlayMarkerStart({...bars, markedBar: undefined, markerFrame: undefined})).toBeNull();
  });

  it('verlangt die Tabelle und die Balken ihrer Art', () => {
    expect(() => parse({...table, table: undefined})).toThrow(/tabelle\.szene\.json.*Einblendung felder.*tabelle braucht table/);
    expect(() => parse({...bars, bars: undefined})).toThrow(/Einblendung last.*balken braucht bars/);
  });

  it('weist Felder ab, die nicht zu den Spalten passen', () => {
    expect(() => parse(withTable({rows: [['Nord', '42 m', '40 t'], table.table!.rows[1]]}))).toThrow(/Einblendung felder.*Zeile 0 hat 3 Felder, die Tabelle 4 Spalten/);
    expect(() => parse(withTable({widths: [125, 136, 142]}))).toThrow(/Einblendung felder.*4 Spalten.*3 Breiten/);
    expect(() => parse(withTable({headFrames: [24, 44, 59]}))).toThrow(/Einblendung felder.*4 Spalten.*Kopf.*3 Bilder/);
    expect(() => parse(withTable({cellFrames: [[24, 44, 59, 98]]}))).toThrow(/Einblendung felder.*2 Zeilen.*1 Zeile/);
    expect(() => parse(withTable({gaps: [[2, 0]]}))).toThrow(/Einblendung felder.*Lücke 2, 0/);
  });

  it('nimmt nur einzeilige Stichworte, das Prüfzeichen allein und höchstens einen Marker', () => {
    expect(() => parse(withTable({rows: [['Nord', '42 m', 'geprüft\nim Mai', '✓'], table.table!.rows[1]]}))).toThrow(/Einblendung felder.*einer Zeile/);
    expect(() => parse(withTable({rows: [['Nord', '42 m', '40 t', '✓ ja'], table.table!.rows[1]]}))).toThrow(/Einblendung felder.*✓ steht allein/);
    expect(() => parse(withTable({rows: [['*Nord*', '42 m', '40 t', '✓'], table.table!.rows[1]]}))).toThrow(/Einblendung felder.*höchstens ein Marker/);
  });

  it('lässt keinen Teil vor seinem Blatt erscheinen und den Marker erst, wenn sein Teil steht', () => {
    expect(() => parse(withTable({headFrames: [10, 44, 59, 98]}))).toThrow(/Einblendung felder.*Bild 10.*vor dem Blatt \(Bild 24\)/);
    expect(() => parse({...bars, bars: [{...bars.bars![0], frame: 10}, ...bars.bars!.slice(1)]})).toThrow(/Einblendung last.*Bild 10.*vor dem Blatt/);
    expect(() => parse({...table, markerFrame: 60})).toThrow(/Einblendung felder.*Marker.*Bild 60.*Bild 83/);
    expect(() => parse({...bars, markerFrame: 40})).toThrow(/Einblendung last.*Marker.*Bild 40.*Bild 62/);
  });

  it('verlangt Marker und Bild des Markers zusammen, am Balken nur an einem, den es gibt', () => {
    expect(() => parse({...table, markerFrame: undefined})).toThrow(/Einblendung felder.*markerFrame/);
    expect(() => parse(withTable({rows: [['Nord', '42 m', '40 t', '✓'], ['Mitte', '60 m', 'unklar', '–']]}))).toThrow(/Einblendung felder.*markerFrame/);
    expect(() => parse({...bars, markerFrame: undefined})).toThrow(/Einblendung last.*markerFrame/);
    expect(() => parse({...bars, markedBar: 3})).toThrow(/Einblendung last.*Balken 3/);
  });

  it('gibt Tabelle und Balken nur ihrer Art und ihnen keine Felder anderer Arten', () => {
    expect(() => parse({...overlays0(), table: table.table})).toThrow(/Einblendung ort.*bezeichnung.*table/);
    expect(() => parse({...overlays0(), markedBar: 0})).toThrow(/Einblendung ort.*bezeichnung.*markedBar/);
    expect(() => parse({...table, text: 'Felder'})).toThrow(/Einblendung felder.*tabelle.*text/);
  });

  it('weist Teile und Marker nach dem Ende der Szene ab', () => {
    expect(() => parse(table, 90, 'kurz.szene.json')).toThrow(/kurz\.szene\.json.*Einblendung felder.*Bild 98.*90 Bilder/);
  });

  function overlays0(): ExplainerOverlay {
    return {id: 'ort', kind: 'bezeichnung', frame: 18, x: 120, y: 120, anchor: 'oben-links', text: 'Fluss-Brücke'};
  }
});

describe('parseSceneFile mit gestapeltem Balken und Liniendiagramm', () => {
  // So rechnet build-kamera des CI einen gestapelten Balken, dessen letzter Abschnitt mit einem Wechsel herausgeht,
  // und ein Liniendiagramm, dessen erste Linie sich in zwei Schritten zieht; Breiten, Zeilen, Lagen und Bilder stehen
  // fest, das Studio zeichnet nur.
  const stack: ExplainerOverlay = {
    id: 'kosten',
    kind: 'stapelbalken',
    frame: 14,
    x: 120,
    y: 120,
    anchor: 'oben-links',
    stack: {
      sections: [
        {label: 'Planung', widths: [160, 160], rows: [0, 0], dashed: false, frame: 38},
        {label: 'Bau', widths: [853, 853], rows: [0, 0], dashed: false, frame: 54},
        {label: 'Prüfung', widths: [107, 107], rows: [1, 0], dashed: false, frame: 93},
        {label: 'Puffer', widths: [80, 0], rows: [0, null], dashed: true, frame: 108},
      ],
      changeFrames: [123],
      width: 1336,
      height: 218,
    },
    markedSection: 1,
    markerFrame: 78,
  };
  const chart: ExplainerOverlay = {
    id: 'pegel',
    kind: 'liniendiagramm',
    frame: 24,
    x: 120,
    y: 120,
    anchor: 'oben-links',
    chart: {
      field: [43, 87, 1200, 400],
      lines: [
        {
          label: 'Pegel',
          points: [[67, 321], [231.6, 297.3], [396.1, 249.9], [560.7, 202.4], [725.3, 155], [889.9, 242], [1054.4, 289.4], [1219, 313.1]],
          labelY: 321.5,
          steps: [{to: 4, frame: 44}, {to: 7, frame: 83}],
        },
        {label: 'Mittel', points: Array.from({length: 8}, (_, i) => [67 + i * 164.57, 281.5] as [number, number]), labelY: 281.5, steps: [{to: 7, frame: 98}]},
      ],
      unit: 'Meter',
      axis: [
        {x: 67, left: 43, label: 'Jan'},
        {x: 725.3, left: 698.9, label: 'Mai'},
        {x: 1219, left: 1190.3, label: 'Aug'},
      ],
      width: 1384,
      height: 578,
    },
    markedPoint: {line: 0, point: 4, value: '4,2', x: 725.3, y: 87, frame: 59},
    markerFrame: 68,
  };
  const parse = (overlay: unknown, frames = 190, name = 'grafik.szene.json') => parseSceneFile({...sceneFile(frames), overlays: [overlay]}, name);
  const withStack = (change: Partial<NonNullable<ExplainerOverlay['stack']>>) => ({...stack, stack: {...stack.stack!, ...change}});
  const withSection = (index: number, change: Partial<NonNullable<ExplainerOverlay['stack']>['sections'][number]>) =>
    withStack({sections: stack.stack!.sections.map((section, i) => (i === index ? {...section, ...change} : section))});
  const withChart = (change: Partial<NonNullable<ExplainerOverlay['chart']>>) => ({...chart, chart: {...chart.chart!, ...change}});
  const withLine = (index: number, change: Partial<NonNullable<ExplainerOverlay['chart']>['lines'][number]>) =>
    withChart({lines: chart.chart!.lines.map((line, i) => (i === index ? {...line, ...change} : line))});

  it('nimmt beide an und lässt den Marker ab dem Bild wachsen, das die Szene nennt', () => {
    const parsed = parseSceneFile({...sceneFile(190), overlays: [stack, {...chart, y: 400}]}, 'bruecke.szene.json');
    expect(parsed.overlays?.map((overlay) => overlay.kind)).toEqual(['stapelbalken', 'liniendiagramm']);
    expect(overlayMarkerStart(stack)).toBe(78);
    expect(overlayMarkerStart(chart)).toBe(68);
    expect(overlayMarkerStart({...stack, markedSection: undefined, markerFrame: undefined})).toBeNull();
    expect(overlayLastStart(stack)).toBe(123);
    expect(overlayLastStart(chart)).toBe(98);
  });

  it('verlangt Balken und Diagramm ihrer Art und gibt sie keiner anderen', () => {
    expect(() => parse({...stack, stack: undefined})).toThrow(/grafik\.szene\.json.*Einblendung kosten.*stapelbalken braucht stack/);
    expect(() => parse({...chart, chart: undefined})).toThrow(/Einblendung pegel.*liniendiagramm braucht chart/);
    expect(() => parse({...stack, markedPoint: chart.markedPoint})).toThrow(/Einblendung kosten.*stapelbalken.*markedPoint/);
    expect(() => parse({...chart, markedSection: 0})).toThrow(/Einblendung pegel.*liniendiagramm.*markedSection/);
    expect(() => parse({...stack, text: 'Kosten'})).toThrow(/Einblendung kosten.*stapelbalken.*text/);
  });

  it('verlangt für jeden Abschnitt eine Breite und eine Zeile je Stand, ohne Zeile nur, wo er fehlt', () => {
    expect(() => parse(withSection(0, {widths: [160]}))).toThrow(/Einblendung kosten.*Abschnitt „Planung“.*1 Breiten.*2 Stände/);
    expect(() => parse(withSection(0, {rows: [0]}))).toThrow(/Einblendung kosten.*Abschnitt „Planung“.*1 Zeilen.*2 Stände/);
    expect(() => parse(withSection(3, {rows: [0, 0]}))).toThrow(/Einblendung kosten.*Abschnitt „Puffer“.*Stand 1.*ohne Breite.*keine Zeile/);
    expect(() => parse(withSection(1, {values: ['640']}))).toThrow(/Einblendung kosten.*Abschnitt „Bau“.*1 Werte.*2 Stände/);
  });

  it('lässt Abschnitte von links nach rechts nach dem Blatt wachsen und Herausgenommenes nicht zurückkommen', () => {
    expect(() => parse(withSection(0, {frame: 10}))).toThrow(/Einblendung kosten.*Abschnitt „Planung“.*Bild 10.*vor dem Blatt \(Bild 14\)/);
    expect(() => parse(withSection(2, {frame: 50}))).toThrow(/Einblendung kosten.*Abschnitt „Prüfung“.*Bild 50.*vor Abschnitt „Bau“/);
    expect(() => parse(withStack({changeFrames: [110]}))).toThrow(/Einblendung kosten.*Wechsel.*Bild 110.*Abschnitt „Puffer“ steht erst ab Bild 123/);
    expect(() => parse(withStack({changeFrames: []}))).toThrow(/Einblendung kosten.*2 Stände.*0 Wechsel/);
    const back = withStack({
      sections: stack.stack!.sections.map((section, i) => (i === 3 ? {...section, widths: [80, 0, 80], rows: [0, null, 0]} : {...section, widths: [...section.widths, section.widths[1]], rows: [...section.rows, section.rows[1]]})),
      changeFrames: [123, 150],
    });
    expect(() => parse(back)).toThrow(/Einblendung kosten.*Abschnitt „Puffer“.*herausgenommen.*kommt nicht zurück/);
  });

  it('setzt den Marker an einen Abschnitt, den es gibt und der bleibt, und lässt ihn erst wachsen, wenn er steht', () => {
    expect(() => parse({...stack, markedSection: 4})).toThrow(/Einblendung kosten.*Marker an Abschnitt 4.*4 Abschnitte/);
    expect(() => parse({...stack, markedSection: 3, markerFrame: 150})).toThrow(/Einblendung kosten.*Marker.*Abschnitt „Puffer“.*herausgenommen/);
    expect(() => parse({...stack, markerFrame: 70})).toThrow(/Einblendung kosten.*Marker.*Bild 70.*Bild 78/);
    expect(() => parse({...stack, markerFrame: undefined})).toThrow(/Einblendung kosten.*markerFrame/);
    expect(() => parse(withSection(1, {label: '*Bau*'}))).toThrow(/Einblendung kosten.*„\*Bau\*“.*markedSection/);
  });

  it('verlangt Linien mit gleich vielen Punkten, höchstens drei, die sich Schritt für Schritt bis ans Ende ziehen', () => {
    expect(() => parse(withChart({lines: [...chart.chart!.lines, chart.chart!.lines[1], chart.chart!.lines[1]]}))).toThrow(/Einblendung pegel.*höchstens 3 Linien/);
    expect(() => parse(withLine(1, {points: chart.chart!.lines[1].points.slice(0, 7)}))).toThrow(/Einblendung pegel.*Linie „Mittel“.*7 Punkte.*8/);
    expect(() => parse(withLine(0, {steps: [{to: 4, frame: 44}]}))).toThrow(/Einblendung pegel.*Linie „Pegel“ endet bei Punkt 4.*Punkt 7/);
    expect(() => parse(withLine(0, {steps: [{to: 4, frame: 44}, {to: 3, frame: 83}, {to: 7, frame: 90}]}))).toThrow(/Einblendung pegel.*Linie „Pegel“.*Punkt 3.*schon bis Punkt 4/);
    expect(() => parse(withLine(0, {steps: [{to: 4, frame: 83}, {to: 7, frame: 44}]}))).toThrow(/Einblendung pegel.*Linie „Pegel“.*Bild 44.*Bild 83/);
    expect(() => parse(withLine(1, {steps: [{to: 7, frame: 20}]}))).toThrow(/Einblendung pegel.*Linie „Mittel“.*Bild 20.*vor dem Blatt \(Bild 24\)/);
  });

  it('lässt den Wert am Punkt stehen, wenn die Linie ihn erreicht, und den Marker danach wachsen', () => {
    expect(() => parse({...chart, markedPoint: {...chart.markedPoint!, point: 8}})).toThrow(/Einblendung pegel.*Marker an Punkt 8 der Linie 0/);
    expect(() => parse({...chart, markedPoint: {...chart.markedPoint!, frame: 50}})).toThrow(/Einblendung pegel.*Wert.*Bild 50.*Linie.*erst ab Bild 59/);
    expect(() => parse({...chart, markerFrame: 60})).toThrow(/Einblendung pegel.*Marker.*Bild 60.*Bild 68/);
    expect(() => parse({...chart, markerFrame: undefined})).toThrow(/Einblendung pegel.*markerFrame/);
    expect(() => parse({...chart, markedPoint: undefined})).toThrow(/Einblendung pegel.*markerFrame ohne Marker/);
    expect(() => parse(withLine(0, {label: 'Pegel\nNord'}))).toThrow(/Einblendung pegel.*„Pegel …“.*einer Zeile/);
  });

  it('weist Teile nach dem Ende der Szene ab', () => {
    expect(() => parse(stack, 120, 'kurz.szene.json')).toThrow(/kurz\.szene\.json.*Einblendung kosten.*Bild 123.*120 Bilder/);
    expect(() => parse(chart, 90, 'kurz.szene.json')).toThrow(/kurz\.szene\.json.*Einblendung pegel.*Bild 98.*90 Bilder/);
  });
});

describe('parseSceneFile mit Begriffs-, Zitat- und Zahlkarte', () => {
  // So rechnet build-kamera des CI (scripts/formen.py) die drei Karten: Begriff und Zahl stehen ohne Fläche auf dem Papier
  // (`plain`), jede Zeile steigt ab ihrem Bild; das Zitat steht auf einem Blatt. Titel und Zahl in Zilla Slab (`titel`).
  const term = {"x": 120, "y": 264, "anchor": "oben-links", "id": "karte", "kind": "formen", "frame": 0, "shapes": {"name": "begriffskarte", "width": 746, "height": 433, "sheets": [{"x": 0, "y": 0, "width": 746, "height": 433, "frame": 0, "plain": true}], "groups": [{"sheet": 0, "enter": "steigt", "frame": 0, "box": [0, 0, 144, 42], "items": [{"shape": "text", "x": 0, "y": 0, "width": 144, "height": 42, "text": "Begriff", "font": "bezeichnung", "size": 28, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 34, "box": [0, 62, 746, 138], "items": [{"shape": "text", "x": 0, "y": 62, "width": 746, "height": 138, "text": "*Offene* Daten", "font": "titel", "size": 128, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 34, "items": [{"shape": "linie", "points": [[0, 233.5], [720, 233.5]], "width": 3}]}, {"sheet": 0, "enter": "steigt", "frame": 73, "box": [0, 267, 709, 73], "items": [{"shape": "text", "x": 0, "y": 267, "width": 709, "height": 73, "text": "Daten, die alle nutzen dürfen", "font": "text", "size": 52, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 94, "box": [0, 360, 366, 73], "items": [{"shape": "text", "x": 0, "y": 360, "width": 366, "height": 73, "text": "frei zugänglich", "font": "text", "size": 52, "align": "links"}]}]}, "markerFrame": 58} as ExplainerOverlay;
  const quote = {"x": 120, "y": 278, "anchor": "oben-links", "id": "karte", "kind": "formen", "frame": 0, "shapes": {"name": "zitatkarte", "width": 1156, "height": 403, "sheets": [{"x": 0, "y": 0, "width": 1156, "height": 403, "frame": 0}], "groups": [{"sheet": 0, "enter": "steigt", "frame": 34, "box": [67, 59, 795, 92], "items": [{"shape": "text", "x": 67, "y": 59, "width": 795, "height": 92, "text": "Daten sind dann offen,", "font": "titel", "size": 80, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 64, "box": [67, 159, 1014, 92], "items": [{"shape": "text", "x": 67, "y": 159, "width": 1014, "height": 92, "text": "wenn *alle* sie nutzen können.", "font": "titel", "size": 80, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 103, "items": [{"shape": "linie", "points": [[67, 288.5], [307, 288.5]], "width": 3}]}, {"sheet": 0, "enter": "steigt", "frame": 103, "box": [67, 310, 349, 42], "items": [{"shape": "text", "x": 67, "y": 310, "width": 349, "height": 42, "text": "Satzung der Stadt", "font": "bezeichnung", "size": 28, "align": "links"}]}]}, "markerFrame": 88} as ExplainerOverlay;
  const figure = {"x": 120, "y": 286, "anchor": "oben-links", "id": "karte", "kind": "formen", "frame": 0, "shapes": {"name": "zahlkarte", "width": 641, "height": 387, "sheets": [{"x": 0, "y": 0, "width": 641, "height": 387, "frame": 0, "plain": true}], "groups": [{"sheet": 0, "enter": "steigt", "frame": 0, "box": [0, 0, 308, 42], "items": [{"shape": "text", "x": 0, "y": 0, "width": 308, "height": 42, "text": "Anträge im Jahr", "font": "bezeichnung", "size": 28, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 34, "box": [0, 50, 354, 240], "items": [{"shape": "text", "x": 0, "y": 50, "width": 354, "height": 240, "text": "312", "font": "titel", "size": 240, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 64, "box": [0, 314, 641, 73], "items": [{"shape": "text", "x": 0, "y": 314, "width": 641, "height": 73, "text": "davon *84 Prozent* im Netz", "font": "text", "size": 52, "align": "links"}]}]}, "markerFrame": 88} as ExplainerOverlay;
  const parse = (overlay: unknown, frames = 151, name = 'karte.szene.json') => parseSceneFile({...sceneFile(frames), overlays: [overlay]}, name);
  type Shapes = NonNullable<ExplainerOverlay['shapes']>;
  const withGroup = (overlay: ExplainerOverlay, index: number, change: Partial<Shapes['groups'][number]>) => ({
    ...overlay,
    shapes: {...overlay.shapes!, groups: overlay.shapes!.groups.map((group, i) => (i === index ? {...group, ...change} : group))},
  });
  const withItem = (overlay: ExplainerOverlay, index: number, change: Record<string, unknown>) =>
    withGroup(overlay, index, {items: [{...overlay.shapes!.groups[index].items[0], ...change}] as Shapes['groups'][number]['items']});

  it('nimmt die drei Karten an: Schrift titel bis 240 px, Blatt ohne Fläche, Marker ab dem Bild der Szene', () => {
    expect(parse(term).overlays?.[0].shapes?.sheets[0].plain).toBe(true);
    expect(parse(quote).overlays?.[0].shapes?.sheets[0].plain).toBeUndefined();
    expect(parse(figure).overlays?.[0].shapes?.groups[1].items[0]).toMatchObject({font: 'titel', size: 240, text: '312'});
    expect(overlayMarkerStart(term)).toBe(58);
    expect(overlayMarkerStart(quote)).toBe(88);
    expect(overlayMarkerStart(figure)).toBe(88);
    expect(overlayLastStart(term)).toBe(94);
    expect(overlayLastStart(quote)).toBe(103);
  });

  it('lässt auf einem Blatt ohne Fläche keine Gruppe mit dem Blatt stehen: nichts deckt sie auf', () => {
    expect(() => parse(withGroup(term, 0, {enter: 'steht', frame: undefined, box: undefined}))).toThrow(/Einblendung karte.*Gruppe 0 steht mit ihrem Blatt.*ohne Fläche/);
    expect(parse(withGroup(quote, 0, {enter: 'steht', frame: undefined, box: undefined})).overlays).toHaveLength(1);
  });

  it('hält Schrift und Größe bei dem, was der Film setzt', () => {
    expect(() => parse(withItem(figure, 1, {size: 241}))).toThrow(/karte\.szene\.json/);
    expect(() => parse(withItem(figure, 1, {font: 'serif'}))).toThrow(/karte\.szene\.json/);
    expect(() => parse({...term, shapes: {...term.shapes!, sheets: [{...term.shapes!.sheets[0], plain: false}]}})).toThrow(/karte\.szene\.json/);
  });

  it('weist eine Karte ab, deren letzte Zeile nach dem Ende der Szene käme', () => {
    expect(() => parse(term, 90)).toThrow(/Einblendung karte.*Bild 94.*90 Bilder/);
  });
});

describe('parseSceneFile mit einem Blatt aus Formen', () => {
  // So rechnet build-kamera des CI (scripts/formen.py) einen Zeitstrahl, dessen zweite und dritte Station mit ihrem
  // Stichwort kommen, und eine Prüfliste mit einem Haken im grünen Feld: Blätter und Gruppen aus Linie, Feld und Text,
  // jede mit ihrem Bild. Lagen in Bildpunkten ab der linken oberen Ecke des ersten Blatts, das Studio zeichnet nur.
  const line = {id: 'weg', kind: 'formen', frame: 14, x: 120, y: 96, anchor: 'oben-links', shapes: {"name": "zeitstrahl", "width": 980, "height": 205, "sheets": [{"x": 0, "y": 0, "width": 980, "height": 205, "frame": 14}], "groups": [{"sheet": 0, "enter": "steht", "items": [{"shape": "linie", "points": [[40, 100], [100, 100]], "width": 3}, {"shape": "linie", "points": [[100, 88], [100, 150.5]], "width": 2}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "text", "x": 98, "y": 32, "width": 74.3, "height": 36, "text": "März", "font": "bezeichnung", "size": 24, "align": "links"}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "text", "x": 112, "y": 128, "width": 113.1, "height": 45, "text": "Antrag", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 64, "items": [{"shape": "linie", "points": [[100, 100], [420, 100]], "width": 3}, {"shape": "linie", "points": [[420, 88], [420, 150.5]], "width": 2}]}, {"sheet": 0, "enter": "steigt", "frame": 64, "box": [418, 32, 56.7, 36], "items": [{"shape": "text", "x": 418, "y": 32, "width": 56.7, "height": 36, "text": "Mai", "font": "bezeichnung", "size": 24, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 64, "box": [432, 128, 132.7, 45], "items": [{"shape": "text", "x": 432, "y": 128, "width": 132.7, "height": 45, "text": "*Prüfung*", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 113, "items": [{"shape": "linie", "points": [[420, 100], [740, 100]], "width": 3}, {"shape": "linie", "points": [[740, 88], [740, 150.5]], "width": 2}]}, {"sheet": 0, "enter": "steigt", "frame": 113, "box": [738, 32, 109.4, 36], "items": [{"shape": "text", "x": 738, "y": 32, "width": 109.4, "height": 36, "text": "Herbst", "font": "bezeichnung", "size": 24, "align": "links"}]}, {"sheet": 0, "enter": "steigt", "frame": 113, "box": [752, 128, 69.8, 45], "items": [{"shape": "text", "x": 752, "y": 128, "width": 69.8, "height": 45, "text": "Bau", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "zieht", "frame": 113, "items": [{"shape": "linie", "points": [[740, 100], [940, 100]], "width": 3, "dash": [10, 8]}]}]}, markerFrame: 88} as ExplainerOverlay;
  const list = {id: 'liste', kind: 'formen', frame: 128, x: 1240, y: 96, anchor: 'oben-links', shapes: {"name": "pruefliste", "width": 331, "height": 321, "sheets": [{"x": 0, "y": 0, "width": 331, "height": 321, "frame": 128}], "groups": [{"sheet": 0, "enter": "steht", "items": [{"shape": "linie", "points": [[3, 159], [328, 159]], "width": 2}, {"shape": "linie", "points": [[3, 239], [328, 239]], "width": 2}, {"shape": "text", "x": 27, "y": 3, "width": 277, "height": 72, "text": "Geprüft", "font": "bezeichnung", "size": 24, "align": "links"}, {"shape": "linie", "points": [[3, 76.5], [328, 76.5]], "width": 3}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "feld", "x": 27, "y": 98, "width": 40, "height": 40, "edge": 3}, {"shape": "text", "x": 91, "y": 78, "width": 212.4, "height": 80, "text": "Fluss-Brücke", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "waechst", "frame": 187, "from": "links", "items": [{"shape": "feld", "x": 30, "y": 101, "width": 34, "height": 34, "edge": 0, "fill": "gruen"}]}, {"sheet": 0, "enter": "zieht", "frame": 163, "items": [{"shape": "linie", "points": [[36, 119], [44, 127], [58, 109]], "width": 3, "cap": true}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "feld", "x": 27, "y": 178, "width": 40, "height": 40, "edge": 3}, {"shape": "text", "x": 91, "y": 160, "width": 212.4, "height": 78, "text": "Steg", "font": "text", "size": 32, "align": "links"}]}, {"sheet": 0, "enter": "steht", "items": [{"shape": "feld", "x": 27, "y": 258, "width": 40, "height": 40, "edge": 3}, {"shape": "text", "x": 91, "y": 240, "width": 212.4, "height": 78, "text": "Bahnbrücke", "font": "text", "size": 32, "align": "links"}]}]}, markerFrame: 187} as ExplainerOverlay;
  const parse = (overlay: unknown, frames = 240, name = 'formen.szene.json') => parseSceneFile({...sceneFile(frames), overlays: [overlay]}, name);
  type Shapes = NonNullable<ExplainerOverlay['shapes']>;
  const withGroup = (overlay: ExplainerOverlay, index: number, change: Partial<Shapes['groups'][number]>) => ({
    ...overlay,
    shapes: {...overlay.shapes!, groups: overlay.shapes!.groups.map((group, i) => (i === index ? {...group, ...change} : group))},
  });
  const withItem = (overlay: ExplainerOverlay, index: number, item: number, change: Record<string, unknown>) =>
    withGroup(overlay, index, {items: overlay.shapes!.groups[index].items.map((shape, i) => (i === item ? {...shape, ...change} : shape)) as Shapes['groups'][number]['items']});

  it('nimmt Zeitstrahl und Prüfliste an und lässt Marker und grünes Feld ab dem Bild wachsen, das die Szene nennt', () => {
    expect(parse(line).overlays?.[0].shapes?.name).toBe('zeitstrahl');
    expect(parse(list).overlays?.[0].shapes?.groups).toHaveLength(6);
    expect(overlayMarkerStart(line)).toBe(88);
    expect(overlayMarkerStart(list)).toBe(187);
    expect(overlayLastStart(line)).toBe(113);
    expect(overlayLastStart(list)).toBe(187);
    expect(overlayLastStart({...line, markerFrame: undefined, shapes: {...line.shapes!, groups: line.shapes!.groups.slice(0, 4)}})).toBe(64);
  });

  it('verlangt die Formen ihrer Art und gibt sie keiner anderen', () => {
    expect(() => parse({...line, shapes: undefined})).toThrow(/formen\.szene\.json.*Einblendung weg.*formen braucht shapes/);
    expect(() => parse({id: 'z', kind: 'zeile', frame: 1, x: 0, y: 0, anchor: 'oben-links', text: 'Wer?', shapes: line.shapes})).toThrow(/Einblendung z.*zeile hat kein shapes/);
    expect(() => parse({...line, text: 'Weg'})).toThrow(/Einblendung weg.*formen hat kein text/);
    expect(() => parse(withItem(line, 0, 0, {shape: 'kreis'}))).toThrow(/formen\.szene\.json/);
    expect(() => parse(withItem(line, 0, 0, {color: 'gruen'}))).toThrow(/formen\.szene\.json/);
  });

  it('öffnet das erste Blatt mit der Einblendung und legt jede Gruppe auf ein Blatt, das es gibt', () => {
    const sheet = line.shapes!.sheets[0];
    expect(() => parse({...line, shapes: {...line.shapes!, sheets: [{...sheet, frame: 20}]}})).toThrow(/Einblendung weg.*erste Blatt.*Bild 20.*Bild 14/);
    expect(() => parse({...line, shapes: {...line.shapes!, sheets: [sheet, {...sheet, x: 600, frame: 10}]}})).toThrow(/Einblendung weg.*Blatt 1.*Bild 10.*vor der Einblendung \(Bild 14\)/);
    expect(() => parse(withGroup(line, 3, {sheet: 1}))).toThrow(/Einblendung weg.*Gruppe 3.*Blatt 1.*1 Blatt/);
  });

  it('gibt jeder Gruppe, die nicht mit ihrem Blatt steht, ihr Bild und was ihre Bewegung braucht', () => {
    expect(() => parse(withGroup(line, 0, {frame: 30}))).toThrow(/Einblendung weg.*Gruppe 0 steht mit ihrem Blatt.*kein frame/);
    expect(() => parse(withGroup(line, 3, {frame: undefined}))).toThrow(/Einblendung weg.*Gruppe 3 \(zieht\) braucht frame/);
    expect(() => parse(withGroup(line, 3, {frame: 10}))).toThrow(/Einblendung weg.*Gruppe 3.*Bild 10.*vor ihrem Blatt \(Bild 14\)/);
    expect(() => parse(withGroup(line, 4, {box: undefined}))).toThrow(/Einblendung weg.*Gruppe 4 steigt.*box/);
    expect(() => parse(withGroup(line, 3, {box: [0, 0, 10, 10]}))).toThrow(/Einblendung weg.*Gruppe 3.*box.*nur.*steigt/);
    expect(() => parse(withGroup(line, 4, {enter: 'zieht', box: undefined}))).toThrow(/Einblendung weg.*Gruppe 4 zieht.*keine Linie/);
    expect(() => parse(withGroup(line, 3, {enter: 'waechst'}))).toThrow(/Einblendung weg.*Gruppe 3 wächst.*kein Feld/);
    expect(() => parse(withGroup(line, 3, {from: 'links'}))).toThrow(/Einblendung weg.*Gruppe 3.*from.*nur.*wächst/);
  });

  it('hält Texte in einer Zeile und Formen bei ihren Maßen', () => {
    expect(() => parse(withItem(line, 2, 0, {text: 'Antrag\nstellen'}))).toThrow(/Einblendung weg.*„Antrag …“.*einer Zeile/);
    expect(() => parse(withItem(line, 0, 0, {points: [[40, 100]]}))).toThrow(/formen\.szene\.json/);
    expect(() => parse(withItem(line, 0, 0, {width: 5}))).toThrow(/formen\.szene\.json/);
    expect(() => parse(withItem(list, 1, 0, {edge: 1}))).toThrow(/formen\.szene\.json/);
    expect(() => parse(withItem(list, 1, 0, {width: 0}))).toThrow(/formen\.szene\.json/);
  });

  it('lässt höchstens eine grüne Stelle zu: einen Marker im Text oder ein grünes Feld, mit ihrem Bild', () => {
    expect(() => parse(withItem(line, 2, 0, {text: '*Antrag*'}))).toThrow(/Einblendung weg.*höchstens eine grüne Stelle/);
    expect(() => parse(withItem(list, 1, 1, {text: '*Fluss-Brücke*'}))).toThrow(/Einblendung liste.*höchstens eine grüne Stelle/);
    expect(() => parse({...line, markerFrame: undefined})).toThrow(/Einblendung weg.*Marker ohne markerFrame/);
    expect(() => parse({...line, markerFrame: 80})).toThrow(/Einblendung weg.*Marker.*Bild 80.*Bild 88/);
    expect(() => parse({...list, markerFrame: 190})).toThrow(/Einblendung liste.*grüne Feld.*Bild 187.*markerFrame.*Bild 190/);
    expect(() => parse(withGroup(list, 2, {enter: 'hart', from: undefined}))).toThrow(/Einblendung liste.*grüne Feld wächst/);
    expect(() => parse({...line, markerFrame: 88, shapes: {...line.shapes!, groups: line.shapes!.groups.filter((_, i) => i !== 5)}})).toThrow(/Einblendung weg.*markerFrame ohne Marker/);
  });

  it('weist Teile nach dem Ende der Szene und einen zu frühen Abgang ab', () => {
    expect(() => parse(line, 100)).toThrow(/Einblendung weg.*Bild 113.*100 Bilder/);
    expect(() => parse({...line, leaveFrame: 120})).toThrow(/Einblendung weg geht ab Bild 120, sie steht erst ab Bild 128/);
    expect(parse({...line, leaveFrame: 160}).overlays?.[0].leaveFrame).toBe(160);
  });
});

describe('captionsFromWords', () => {
  it('beginnt jeden Untertitel mit seinem ersten Wort und beendet ihn am Satzende', () => {
    const captions = captionsFromWords(words(['Erika', 0.6, 0.9], ['zeigt.', 0.9, 1.4], ['Die', 1.9, 2.1], ['Brücke', 2.1, 2.5], ['trägt.', 2.5, 3.0]), 150, 30, 42);
    expect(captions.map((c) => c.text)).toEqual(['Erika zeigt.', 'Die Brücke trägt.']);
    expect(captions[0].from).toBe(18);
    expect(captions[1].from).toBe(57);
  });

  it('lässt einen Untertitel bis zum nächsten stehen, wenn die Pause höchstens 1 s dauert', () => {
    const captions = captionsFromWords(words(['Erika', 0.6, 0.9], ['zeigt.', 0.9, 1.4], ['Die', 2.4, 2.6], ['Brücke.', 2.6, 3.0]), 150, 30, 42);
    // Ende des ersten Satzes bei Bild 42, der nächste beginnt bei Bild 72: genau 1 s.
    expect(captions[0].to).toBe(72);
  });

  it('nimmt einen Untertitel nach längerer Pause 0,5 s nach dem letzten Wort weg', () => {
    const captions = captionsFromWords(words(['Erika', 0.6, 0.9], ['zeigt.', 0.9, 1.4], ['Die', 2.5, 2.7], ['Brücke.', 2.7, 3.0]), 150, 30, 42);
    expect(captions[0].to).toBe(57);
    expect(captions[1].from).toBe(75);
  });

  it('hält den letzten Untertitel bis zum Ende der Szene, höchstens aber bis 0,5 s nach dem letzten Wort, wenn danach mehr als 1 s Stille kommt', () => {
    const near = captionsFromWords(words(['Erika', 0.6, 0.9], ['zeigt.', 0.9, 1.4]), 60, 30, 42);
    expect(near[0].to).toBe(60);
    const far = captionsFromWords(words(['Erika', 0.6, 0.9], ['zeigt.', 0.9, 1.4]), 150, 30, 42);
    expect(far[0].to).toBe(57);
  });

  it('macht lange Sätze höchstens zwei Zeilen lang und bricht dabei hinter einem Komma um', () => {
    const text = 'Wer Daten teilt, sollte vorher wissen, wofür sie gebraucht werden und wer sie am Ende auswertet.';
    const spoken = text.split(' ').map((word, index): [string, number, number] => [word, 0.5 + index * 0.3, 0.75 + index * 0.3]);
    const captions = captionsFromWords(words(...spoken), 300, 30, 42);
    expect(captions.length).toBeGreaterThan(1);
    for (const caption of captions) expect(captionLines(caption.text, 42).length).toBeLessThanOrEqual(2);
    expect(captions[0].text).toMatch(/,$/);
    expect(captions.map((c) => c.text).join(' ')).toBe(text);
    // Untertitel überlagern sich nicht.
    for (let i = 1; i < captions.length; i++) expect(captions[i].from).toBeGreaterThanOrEqual(captions[i - 1].to);
  });

  it('liefert ohne Wörter keine Untertitel', () => {
    expect(captionsFromWords([], 90, 30, 42)).toEqual([]);
  });
});

describe('buildExplainerProps mit Stimme', () => {
  it('nimmt die Untertitel einer Szene mit Stimme aus ihren Wortzeiten', () => {
    const films = new Map([
      ['a.szene.json', {src: 'http://127.0.0.1:1/a', frames: 90, words: words(['Erika', 0.6, 0.9], ['zeigt.', 0.9, 1.4])}],
    ]);
    const props = buildExplainerProps('Probe', [scene('1', 1), {...scene('2', 9, 'Erika zeigt.'), sceneFile: 'a.szene.json'}], DEFAULT_EXPLAINER_DESIGN, 30, films);
    expect(props.scenes[1].captions).toEqual([{text: 'Erika zeigt.', from: 18, to: 57}]);
    // Die Wortzeiten gehören nicht in die Angaben des Films.
    expect(props.scenes[1].film).toEqual({src: 'http://127.0.0.1:1/a', frames: 90});
  });
});

describe('placeExplainerVoice', () => {
  it('legt die Stücke der Stimme auf ihre Bilder im Film', () => {
    const films = new Map([['a.szene.json', {src: 'http://127.0.0.1:1/a', frames: 120}]]);
    const props = buildExplainerProps('Probe', [scene('1', 1), {...scene('2', 9), sceneFile: 'a.szene.json'}], DEFAULT_EXPLAINER_DESIGN, 30, films);
    const placed = placeExplainerVoice(props, () => [
      {file: 's03.mp3', fromSec: 0, toSec: 1.2, frame: 18},
      {file: 's03.mp3', fromSec: 1.2, toSec: 2.4, frame: 60},
    ]);
    expect(placed).toEqual([
      {sceneId: '2', sceneFile: 'a.szene.json', file: 's03.mp3', fromSec: 0, toSec: 1.2, startFrame: 48},
      {sceneId: '2', sceneFile: 'a.szene.json', file: 's03.mp3', fromSec: 1.2, toSec: 2.4, startFrame: 90},
    ]);
  });
});

describe('explainerVoiceTracks', () => {
  it('bringt jede Aufnahme auf die Ziellautheit und spielt jedes Stück an seiner Stelle mit kurzen Blenden', async () => {
    const {explainerVoiceTracks, VOICE_FADE_SEC} = await import('../../src/services/render/renderExplainer');
    const tracks = explainerVoiceTracks(
      [{sceneId: '2', sceneFile: 'a.szene.json', file: 's03.mp3', fromSec: 1.2, toSec: 2.4, startFrame: 90}],
      () => ({path: '/serie/vertonung/s03.mp3', channels: 1, durationSec: 5, lufs: -12.99}),
      -14,
      30,
    );
    expect(tracks).toEqual([
      {file: '/serie/vertonung/s03.mp3', channels: 1, startSec: 3, fromSec: 1.2, durationSec: 1.2, gainDb: -1.01, fadeInSec: VOICE_FADE_SEC, fadeOutSec: VOICE_FADE_SEC},
    ]);
    expect(VOICE_FADE_SEC).toBeGreaterThan(0);
    expect(VOICE_FADE_SEC).toBeLessThanOrEqual(0.02);
  });
});

describe('Kapitelkarte', () => {
  const LIST = `${HEADER}\tkapitel\tkapitel_klang`;

  it('ist so lang wie zwei Bewegungen mit Pause und das Standbild am Ende einer Szene', () => {
    // Schrittzahl öffnet sich (15 Bilder), 9 Bilder Stand wie zwischen den Zeilen einer Rahmenkarte, Zwischentitel steigt
    // (15 Bilder), dann 33 Bilder Stand wie jedes Szenenende. Ohne die Pause las die Prüfung fertiger Videos beides als
    // eine Bewegung.
    expect(CHAPTER_TITLE_FRAME).toBe(15 + 9);
    expect(CHAPTER_CARD_FRAMES).toBe(15 + 9 + 15 + 33);
    expect(CHAPTER_SOUND_LEVEL_DB).toBe(-12);
  });

  it('liest Schrittzahl und Zwischentitel aus der Spalte kapitel, mit oder ohne Trennzeichen', () => {
    const tsv = [
      LIST,
      '5\tDrei Schritte\t7\t0\t\tStationen\t\tDrei Schritte\t\t\t',
      '6\tPlanen\t20\t0\t\tUfer\t\tAusschnitt\t\t1 · Planen\t../../bibliothek/kapitel.mp3',
      '7\tBauen\t20\t0\t\tPfeiler\t\tBauen\t\t2 Bauen\t',
      '8\tPrüfen\t20\t0\t\tGeländer\t\tRaster\t\t3: Prüfen\t',
    ].join('\n');
    const scenes = parseSceneList(tsv, () => null);
    expect('chapter' in scenes[0]).toBe(false);
    expect(scenes[1].chapter).toEqual({number: '1', title: 'Planen', sound: '../../bibliothek/kapitel.mp3'});
    expect(scenes[2].chapter).toEqual({number: '2', title: 'Bauen'});
    expect(scenes[3].chapter).toEqual({number: '3', title: 'Prüfen'});
  });

  it('verlangt Schrittzahl und Zwischentitel und einen Klang nur zu einer Karte', () => {
    const row = (kapitel: string, klang: string) => [LIST, `6\tPlanen\t20\t0\t\tBild\t\tInhalt\t\t${kapitel}\t${klang}`].join('\n');
    expect(() => parseSceneList(row('Planen', ''), () => null)).toThrow(/Szene 6: Die Kapitelkarte braucht eine Schrittzahl und einen Zwischentitel, etwa „1 · Planen“/);
    expect(() => parseSceneList(row('1 ·', ''), () => null)).toThrow(/Szene 6: Die Kapitelkarte braucht/);
    expect(() => parseSceneList(row('', 'kapitel.mp3'), () => null)).toThrow(/Szene 6: .*kapitel_klang.*keine Kapitelkarte/);
  });

  it('legt die Karte vor ihre Szene, ohne Untertitel, und rückt alles Weitere um ihre Länge', () => {
    const props = buildExplainerProps('Probe', [scene('5', 1), {...scene('6', 2, 'Der erste Schritt.'), chapter: {number: '1', title: 'Planen'}}]);
    expect(props.scenes.map((s) => [s.id, s.startFrame, s.frames])).toEqual([
      ['5', 0, 30],
      ['K1', 30, CHAPTER_CARD_FRAMES],
      ['6', 30 + CHAPTER_CARD_FRAMES, 60],
    ]);
    expect(props.scenes[1].chapterCard).toEqual({number: '1', title: 'Planen'});
    expect(props.scenes[1].captions).toEqual([]);
    expect('chapterCard' in props.scenes[2]).toBe(false);
    expect('chapter' in props.scenes[2]).toBe(false);
    expect(props.scenes[2].captions[0]).toEqual({text: 'Der erste Schritt.', from: 0, to: 60});
    expect(props.durationInFrames).toBe(90 + CHAPTER_CARD_FRAMES);
    expect(sceneAtFrame(props, 30 + CHAPTER_CARD_FRAMES - 1).id).toBe('K1');
  });

  it('kann den Film eröffnen', () => {
    const props = buildExplainerProps('Probe', [{...scene('1', 1), chapter: {number: '1', title: 'Einstieg'}}]);
    expect(props.scenes.map((s) => [s.id, s.startFrame])).toEqual([
      ['K1', 0],
      ['1', CHAPTER_CARD_FRAMES],
    ]);
  });

  it('legt den Klang einer Karte auf ihr erstes Bild, 12 dB unter der Stimme, relativ zur Szenenliste', () => {
    const props = buildExplainerProps('Probe', [scene('5', 1), {...scene('6', 1), chapter: {number: '1', title: 'Planen', sound: '../../bibliothek/transition_chapter.mp3'}}]);
    expect(props.scenes[1].chapterCard).toEqual({number: '1', title: 'Planen', sound: '../../bibliothek/transition_chapter.mp3'});
    const placed = placeExplainerSounds(props, () => []);
    expect(placed).toEqual([{sceneId: 'K1', id: 'transition_chapter', file: '../../bibliothek/transition_chapter.mp3', levelDb: CHAPTER_SOUND_LEVEL_DB, startFrame: 30}]);
  });
});

describe('asMixedMeasureFilter', () => {
  it('misst eine Mono-Datei auf beiden Kanälen, so wie sie gemischt wird', async () => {
    const {asMixedMeasureFilter} = await import('../../src/services/render/soundMix');
    expect(asMixedMeasureFilter(1)).toBe('pan=stereo|c0=c0|c1=c0');
    expect(asMixedMeasureFilter(1, 'apad=pad_dur=1')).toBe('pan=stereo|c0=c0|c1=c0,apad=pad_dur=1');
    expect(asMixedMeasureFilter(2)).toBeNull();
    expect(asMixedMeasureFilter(2, 'apad=pad_dur=1')).toBe('apad=pad_dur=1');
  });
});

describe('Einspieler', () => {
  const LIST = `${HEADER}\tkarte\tkarte_klang\tkarte_film`;
  const row = (id: string, inhalt: string, karte: string, klang = '', film = '') => `${id}\tRahmen\t5\t0\t\t\t\t${inhalt}\t\t${karte}\t${klang}\t${film}`;
  const parse = (...rows: string[]) => parseSceneList([LIST, ...rows].join('\n'), () => null);
  const intro = row('I', '', 'intro', '', '../filme/intro.mp4');
  const titel = row('T', 'Brücken bauen · Teil 1 von 3 | *Planen*.', 'titel');
  const outro = row('O', '', 'outro', '', '../filme/outro.mp4');

  it('liest Intro und Outro aus karte und karte_film', () => {
    const scenes = parse(intro, titel, row('1', 'Ufer', ''), outro);
    expect(scenes.map((s) => s.clip)).toEqual([{kind: 'intro', file: '../filme/intro.mp4'}, undefined, undefined, {kind: 'outro', file: '../filme/outro.mp4'}]);
    expect(scenes[0].frameCard).toBeUndefined();
  });

  it('nennt falsche Plätze, fehlende Dateien und einen Klang am Titel nach dem Intro', () => {
    expect(() => parse(titel, intro, row('1', 'Ufer', ''))).toThrow(/Szene I: Das Intro steht in der ersten Zeile/);
    expect(() => parse(outro, titel)).toThrow(/Szene O: Das Outro steht in der letzten Zeile/);
    expect(() => parse(intro, outro)).toThrow(/nur Einspieler/);
    expect(() => parse(row('I', '', 'intro'), titel)).toThrow(/Szene I: Das Intro braucht seine Videodatei in der Spalte karte_film/);
    expect(() => parse(row('I', 'Text', 'intro', 'k.mp3', 'i.mp4'), titel)).toThrow(/Szene I: .*bleibt leer: inhalt, karte_klang\./);
    expect(() => parse(row('T', 'Reihe | Titel.', 'titel', '', 'i.mp4'))).toThrow(/Szene T: In der Spalte karte_film steht etwas/);
    expect(() => parse(intro, row('T', 'Reihe | Titel.', 'titel', 'signet.mp3'))).toThrow(/Szene T: Nach dem Intro bleibt der Titel still/);
  });

  it('zeigt vor dem Outro einen stillen Abspann nur mit Zeilen', () => {
    const list = `${HEADER}\tkarte\tkarte_klang\tkarte_bild\tkarte_film`;
    const zeile = (id: string, inhalt: string, karte: string, klang = '', bild = '', film = '') => `${id}\tRahmen\t3\t0\t\t\t\t${inhalt}\t\t${karte}\t${klang}\t${bild}\t${film}`;
    const lies = (...rows: string[]) => parseSceneList([list, zeile('1', 'Ufer', ''), ...rows].join('\n'), () => null);
    const ende = zeile('O', '', 'outro', '', '', 'outro.mp4');
    const card = lies(zeile('A', 'beispiel.de | Weiter mit Teil 2', 'abspann'), ende)[1].frameCard!;
    expect(card).toEqual({kind: 'abspann', lines: ['beispiel.de', 'Weiter mit Teil 2']});
    // Zwei Zeilen, keine Wortmarke, kein Claim: 2 × 15 + 9 + 33 Bilder.
    expect([frameCardMovements(card), frameCardMinFrames(card)]).toEqual([2, 72]);
    expect(() => lies(zeile('A', 'beispiel.de', 'abspann', '', 'w.svg'), ende)).toThrow(/Szene A: Vor dem Outro zeigt der Abspann still nur seine Zeilen/);
    expect(() => lies(zeile('A', 'beispiel.de', 'abspann', 'k.mp3'), ende)).toThrow(/Szene A: Vor dem Outro/);
    expect(() => lies(zeile('A', '', 'abspann'), ende)).toThrow(/Szene A: Der Abspann ist leer/);
    expect(() => lies(zeile('A', 'beispiel.de', 'abspann'))).toThrow(/Szene A: Der Abspann braucht die Wortmarke/);
  });

  it('gibt dem Einspieler die Länge seiner Datei, schiebt alles danach und legt seinen Ton auf sein erstes Bild', () => {
    const clips = new Map([['../filme/intro.mp4', {src: 'http://localhost/intro.mp4', frames: 215}]]);
    const props = buildExplainerProps('Probe', parse(intro, titel, row('1', 'Ufer', '')), DEFAULT_EXPLAINER_DESIGN, 30, new Map(), new Map(), clips);
    expect(props.scenes.map((s) => [s.id, s.startFrame, s.frames])).toEqual([['I', 0, 215], ['T', 215, 150], ['1', 365, 150]]);
    expect(props.scenes[0]).toMatchObject({clipSrc: 'http://localhost/intro.mp4', captions: []});
    expect(placeExplainerSounds(props, () => [])).toEqual([{sceneId: 'I', id: 'intro', file: '../filme/intro.mp4', levelDb: 0, startFrame: 0}]);
    expect(() => buildExplainerProps('Probe', parse(intro, titel))).toThrow(/Szene I: Der Film .* wurde nicht geladen/);
  });
});

describe('Rahmenkarten', () => {
  const LIST = `${HEADER}\tkarte\tkarte_klang\tkarte_bild`;
  const row = (id: string, dauer: string, inhalt: string, karte: string, klang = '', bild = '') =>
    `${id}\tRahmen\t${dauer}\t0\t\t\t\t${inhalt}\t\t${karte}\t${klang}\t${bild}`;
  const parse = (...rows: string[]) => parseSceneList([LIST, ...rows].join('\n'), () => null);

  it('liest Art und Zeilen aus den Spalten karte und inhalt, Klang und Wortmarke relativ zur Szenenliste', () => {
    const scenes = parse(
      row('T', '6', 'Brücken bauen · Teil 1 von 3 | *Planen*.', 'titel', '../klang/signet.mp3'),
      row('L', '4.5', 'Wo steht die Brücke, | und wer *trägt* sie?', 'leitfrage'),
      row('Z', '7', 'Ufer vermessen | Pfeiler setzen | Geländer *prüfen*', 'zusammenfassung'),
      row('A', '5', 'beispiel.de | Weiter mit Teil 2 · Bauen', 'abspann', '../klang/outro.mp3', '../marke/wortmarke.svg'),
      row('1', '3', 'Ufer', ''),
    );
    expect(scenes.map((s) => s.frameCard)).toEqual([
      {kind: 'titel', lines: ['Brücken bauen · Teil 1 von 3', '*Planen*.'], sound: '../klang/signet.mp3'},
      {kind: 'leitfrage', lines: ['Wo steht die Brücke,', 'und wer *trägt* sie?']},
      {kind: 'zusammenfassung', lines: ['Ufer vermessen', 'Pfeiler setzen', 'Geländer *prüfen*']},
      {kind: 'abspann', lines: ['beispiel.de', 'Weiter mit Teil 2 · Bauen'], sound: '../klang/outro.mp3', image: '../marke/wortmarke.svg'},
      undefined,
    ]);
    expect(parse(row('A', '5', '', 'abspann', '', 'wortmarke.svg'))[0].frameCard).toEqual({kind: 'abspann', lines: [], image: 'wortmarke.svg'});
  });

  it('nennt fehlerhafte Rahmenkarten mit Szene und dem, was zu tun ist', () => {
    expect(() => parse(row('T', '6', 'Planen.', 'vorspann'))).toThrow(/Szene T: In der Spalte karte steht „vorspann“\. Möglich sind titel, leitfrage, zusammenfassung und abspann, für einen Einspieler intro und outro\./);
    expect(() => parse(row('T', '6', 'Planen.', 'titel'))).toThrow(/Szene T: Der Titel braucht eine Bezeichnung und eine Titelzeile/);
    expect(() => parse(row('L', '6', '*Wo* steht die *Brücke*?', 'leitfrage'))).toThrow(/Szene L: Höchstens ein Wort je Karte trägt den Marker/);
    expect(() => parse(row('L', '6', 'Wo steht *die Brücke?', 'leitfrage'))).toThrow(/Szene L: .*Sternchen/);
    expect(() => parse(row('L', '6', 'Wo steht die Brücke?', 'leitfrage', 'klang.mp3'))).toThrow(/Szene L: Leitfrage und Zusammenfassung bleiben still/);
    expect(() => parse(row('Z', '7', 'a | b | c | d | e', 'zusammenfassung'))).toThrow(/Szene Z: Die Zusammenfassung hat höchstens vier Zeilen/);
    expect(() => parse(row('A', '5', 'beispiel.de', 'abspann'))).toThrow(/Szene A: Der Abspann braucht die Wortmarke in der Spalte karte_bild/);
    expect(() => parse(row('T', '6', 'Bezeichnung | Titel.', 'titel', '', 'marke.svg'))).toThrow(/Szene T: Nur der Abspann hat ein Bild/);
    expect(() => parse(row('1', '3', 'Ufer', '', 'klang.mp3'))).toThrow(/Szene 1: .*karte_klang.*keine Rahmenkarte/);
    const withFile = `${HEADER}\tszenendatei\tkarte\n` + 'T\tRahmen\t6\t0\t\t\t\tBezeichnung | Titel.\t\tszenen/t.szene.json\ttitel';
    expect(() => parseSceneList(withFile, () => null)).toThrow(/Szene T: Titel und Abspann bleiben still und haben keine Szenendatei\. Die Spalte szenendatei bleibt dort leer\./);
  });

  it('zählt Bewegungen mit Pause dazwischen und verlangt danach das Standbild am Ende jeder Szene', () => {
    // Titel: Bezeichnung, eine Titelzeile, der Marker. Zusammenfassung: Blatt, drei Zeilen, Marker. Abspann: Wortmarke, Claim, zwei Zeilen.
    const titel = {kind: 'titel', lines: ['Brücken bauen · Teil 1 von 3', '*Planen*.']} as const;
    const zusammenfassung = {kind: 'zusammenfassung', lines: ['a', 'b', 'c *d*']} as const;
    const abspann = {kind: 'abspann', lines: ['beispiel.de', 'Weiter'], image: 'w.svg'} as const;
    const leitfrage = {kind: 'leitfrage', lines: ['Wo?']} as const;
    expect([titel, zusammenfassung, abspann, leitfrage].map(frameCardMovements)).toEqual([3, 5, 4, 1]);
    expect(FRAME_CARD_PAUSE_FRAMES).toBe(9);
    // n Bewegungen zu 15 Bildern, dazwischen n − 1 Pausen zu 9 Bildern, dann 33 Bilder Stand.
    expect(frameCardMinFrames(titel)).toBe(3 * 15 + 2 * 9 + 33);
    expect(frameCardMinFrames(leitfrage)).toBe(15 + 33);
    expect(FRAME_CARD_CLAIM).toBe('Gute digitale Dienste.');
    expect(FRAME_SOUND_LEVEL_DB).toBe(-8);
  });

  it('setzt eine Rahmenkarte mit ihrer geplanten Länge ein, ohne Untertitel, mit der Wortmarke als Adresse', () => {
    const scenes = parse(
      row('T', '6', 'Brücken bauen · Teil 1 von 3 | *Planen*.', 'titel'),
      row('1', '2', 'Ufer', ''),
      row('A', '5', 'beispiel.de', 'abspann', '', 'marke/wortmarke.svg'),
    );
    const props = buildExplainerProps('Probe', scenes, DEFAULT_EXPLAINER_DESIGN, 30, new Map(), new Map([['marke/wortmarke.svg', 'http://127.0.0.1:1/wortmarke.svg']]));
    expect(props.scenes.map((s) => [s.id, s.startFrame, s.frames])).toEqual([['T', 0, 180], ['1', 180, 60], ['A', 240, 150]]);
    expect(props.scenes[0].captions).toEqual([]);
    expect(props.scenes[2].frameImageSrc).toBe('http://127.0.0.1:1/wortmarke.svg');
    expect('frameImageSrc' in props.scenes[0]).toBe(false);
    expect(() => buildExplainerProps('Probe', [scenes[2]])).toThrow(/Szene A: Die Wortmarke marke\/wortmarke\.svg wurde nicht geladen/);
  });

  it('weist eine Rahmenkarte ab, die kürzer ist als ihre Bewegungen und das Standbild', () => {
    const scenes = parse(row('Z', '3', 'Ufer vermessen | Pfeiler setzen | Geländer *prüfen*', 'zusammenfassung'));
    // 5 Bewegungen: 5 × 15 + 4 × 9 + 33 = 144 Bilder, geplant sind 90.
    expect(() => buildExplainerProps('Probe', scenes)).toThrow(/Szene Z: Die Karte braucht mindestens 144 Bilder \(4,8 s\): 5 Bewegungen mit Pausen und 33 Bilder Stand\. Geplant sind 3 s\./);
  });

  it('legt den Klang einer Rahmenkarte auf ihr erstes Bild, 8 dB unter der Stimme', () => {
    const scenes = parse(
      row('T', '6', 'Brücken bauen · Teil 1 von 3 | Planen.', 'titel', '../klang/signet.mp3'),
      row('A', '5', '', 'abspann', '../klang/outro.mp3', 'w.svg'),
    );
    const props = buildExplainerProps('Probe', scenes, DEFAULT_EXPLAINER_DESIGN, 30, new Map(), new Map([['w.svg', 'http://x/w.svg']]));
    expect(placeExplainerSounds(props, () => [])).toEqual([
      {sceneId: 'T', id: 'signet', file: '../klang/signet.mp3', levelDb: -8, startFrame: 0},
      {sceneId: 'A', id: 'outro', file: '../klang/outro.mp3', levelDb: -8, startFrame: 180},
    ]);
  });
});

describe('Gesprochene Rahmenkarten', () => {
  // Leitfrage aus zwei Zeilen, gesprochen in einer Szene ohne Bühne: Zeile 1 steigt auf Bild 5, Zeile 2 auf Bild 56,
  // der Marker an „trägt“ wächst 24 Bilder nach seiner Zeile. Die Bilder der Szene sind leeres Papier.
  const leitfrage = {kind: 'leitfrage', lines: ['Wo steht die Brücke,', 'und wer *trägt* sie?'], lineFrames: [5, 56], markerFrame: 80};
  const zusammenfassung = {kind: 'zusammenfassung', lines: ['Ufer vermessen', 'Pfeiler *setzen*'], lineFrames: [24, 60], sheetFrame: 0, markerFrame: 84};
  const spoken = words(['Wo', 0.3, 0.5], ['steht', 0.5, 0.8], ['die', 0.8, 0.9], ['Brücke,', 0.9, 1.4], ['und', 2.0, 2.2], ['wer', 2.2, 2.4], ['trägt', 2.4, 2.8], ['sie?', 2.8, 3.0]);
  const voice = [{file: '../vertonung/clip-01_s01.mp3', fromSec: 0, toSec: 3, frame: 0}];
  const cardFile = (card: Record<string, unknown>, frames = 180, extra: Record<string, unknown> = {}) => ({...sceneFile(frames), voice, words: spoken, card, ...extra});
  const issue = (card: Record<string, unknown>, frames = 180, extra: Record<string, unknown> = {}) => {
    try {
      parseSceneFile(cardFile(card, frames, extra), 'karte.szene.json');
    } catch (error) {
      return (error as Error).message;
    }
    return '';
  };

  it('nimmt eine gesprochene Leitfrage und Zusammenfassung in der Szenendatei an', () => {
    expect(parseSceneFile(cardFile(leitfrage), 'l.szene.json').card).toEqual(leitfrage);
    expect(parseSceneFile(cardFile(zusammenfassung), 'z.szene.json').card).toEqual(zusammenfassung);
    // Die kürzeste Karte: eine Bewegung, danach 33 Bilder Stand.
    const short = {voice: [{...voice[0], toSec: 1.4}], words: spoken.slice(0, 4)};
    expect(parseSceneFile(cardFile({kind: 'leitfrage', lines: ['Wo steht die Brücke?'], lineFrames: [0]}, 48, short), 'kurz.szene.json').card?.lineFrames).toEqual([0]);
  });

  it('verlangt zu jeder Zeile ihr Bild, das Blatt nur bei der Zusammenfassung und den Marker nur mit einem Wort zwischen Sternchen', () => {
    expect(issue({...leitfrage, lineFrames: [5]})).toMatch(/karte\.szene\.json.*Die Karte hat 2 Zeilen und 1 Bild in lineFrames/);
    expect(issue({...zusammenfassung, sheetFrame: undefined})).toMatch(/Die Zusammenfassung steht auf einem Blatt: sheetFrame nennt das Bild, ab dem es sich öffnet/);
    expect(issue({...leitfrage, sheetFrame: 0})).toMatch(/Die Leitfrage hat kein Blatt, sheetFrame entfällt/);
    expect(issue({...leitfrage, markerFrame: undefined})).toMatch(/Ein Wort der Karte trägt den Marker: markerFrame nennt das Bild, ab dem er wächst/);
    expect(issue({...leitfrage, lines: ['Wo steht die Brücke,', 'und wer trägt sie?']})).toMatch(/Kein Wort der Karte trägt den Marker \(\*Wort\*\), markerFrame entfällt/);
    expect(issue({...leitfrage, lines: ['*Wo* steht die Brücke,', 'und wer *trägt* sie?']})).toMatch(/Höchstens ein Wort je Karte trägt den Marker/);
    expect(issue({kind: 'leitfrage', lines: ['a', 'b', 'c', 'd'], lineFrames: [0, 24, 48, 72]})).toMatch(/Die Leitfrage hat höchstens drei Zeilen/);
    expect(issue({...leitfrage, kind: 'titel'})).toMatch(/karte\.szene\.json/);
  });

  it('verlangt die Bewegungen in ihrer Folge, je eine Bewegung und 9 Bilder Stand auseinander', () => {
    expect(issue({...leitfrage, lineFrames: [56, 5], markerFrame: 29})).toMatch(/Zeile 2 steigt auf Bild 5, vor Zeile 1 \(Bild 56\)/);
    expect(issue({...leitfrage, lineFrames: [5, 20], markerFrame: 44})).toMatch(/Zeile 2 beginnt auf Bild 20, nur 15 Bilder nach Zeile 1: Zwischen zwei Bewegungen liegen 15 Bilder Bewegung und 9 Bilder Stand/);
    expect(issue({...zusammenfassung, lineFrames: [10, 60]})).toMatch(/Zeile 1 beginnt auf Bild 10, nur 10 Bilder nach dem Blatt/);
    expect(issue({...leitfrage, markerFrame: 70})).toMatch(/Der Marker wächst auf Bild 70, frühestens 24 Bilder nach seiner Zeile \(Bild 80\)/);
    // Der Marker an Zeile 1 wächst, bevor Zeile 2 steigt: Auch dazwischen liegen 24 Bilder.
    const early = {kind: 'leitfrage', lines: ['Wo steht die *Brücke*,', 'und wer trägt sie?'], lineFrames: [5, 40], markerFrame: 29};
    expect(issue(early)).toMatch(/Zeile 2 beginnt auf Bild 40, nur 11 Bilder nach dem Marker/);
    expect(issue({...early, lineFrames: [5, 53]})).toBe('');
  });

  it('verlangt nach der letzten Bewegung 33 Bilder Stand, eine Stimme und keine Einblendungen', () => {
    // Der Marker wächst ab Bild 80 bis Bild 95, danach stehen 33 Bilder: 128 Bilder sind genug, 127 nicht.
    expect(issue(leitfrage, 128)).toBe('');
    expect(issue(leitfrage, 127)).toMatch(/Nach der letzten Bewegung \(bis Bild 95\) steht die Karte 32 Bilder, nötig sind 33 wie am Ende jeder Szene/);
    expect(issue(leitfrage, 180, {voice: undefined, words: undefined})).toMatch(/Eine gesprochene Rahmenkarte braucht die Stimme\. Eine stille Karte steht nur in der Szenenliste \(Spalte karte\)/);
    const label = {id: 'e1', kind: 'bezeichnung', frame: 10, x: 100, y: 100, anchor: 'oben-links', text: 'Pegel'};
    expect(issue(leitfrage, 180, {overlays: [label]})).toMatch(/Eine Rahmenkarte ist das ganze Bild, ohne Einblendungen/);
  });

  const LIST = `${HEADER}\tszenendatei\tkarte`;
  const row = (id: string, inhalt: string, karte: string, datei: string) => `${id}\tRahmen\t1\t0\t\t\t\t${inhalt}\t\t${datei}\t${karte}`;
  const parse = (...rows: string[]) => parseSceneList([LIST, ...rows].join('\n'), () => null);
  const films = (card?: Record<string, unknown>) =>
    new Map([['szenen/l.szene.json', {src: 'http://127.0.0.1:1/l', frames: 180, words: spoken, ...(card ? {card: parseSceneFile(cardFile(card), 'l.szene.json').card} : {})}]]);

  it('liest Leitfrage und Zusammenfassung mit Szenendatei aus der Szenenliste', () => {
    const scenes = parse(row('L', 'Wo steht die Brücke, | und wer *trägt* sie?', 'leitfrage', 'szenen/l.szene.json'), row('Z', 'Ufer vermessen | Pfeiler *setzen*', 'zusammenfassung', 'szenen/z.szene.json'));
    expect(scenes.map((s) => [s.sceneFile, s.frameCard?.kind])).toEqual([['szenen/l.szene.json', 'leitfrage'], ['szenen/z.szene.json', 'zusammenfassung']]);
    expect(() => parse(row('A', 'beispiel.de', 'abspann', 'szenen/a.szene.json'))).toThrow(/Szene A: Titel und Abspann bleiben still und haben keine Szenendatei/);
  });

  it('nimmt Länge, Stimme, Untertitel und den Beginn jeder Bewegung aus der Szenendatei', () => {
    const scenes = parse(row('L', 'Wo steht die Brücke, | und wer *trägt* sie?', 'leitfrage', 'szenen/l.szene.json'));
    const props = buildExplainerProps('Probe', [scene('1', 1), ...scenes], DEFAULT_EXPLAINER_DESIGN, 30, films(leitfrage));
    const placed = props.scenes[1];
    // Geplant ist 1 s, die Szenendatei hat 180 Bilder.
    expect([placed.startFrame, placed.frames, props.durationInFrames]).toEqual([30, 180, 210]);
    expect(placed.frameCard).toEqual({kind: 'leitfrage', lines: ['Wo steht die Brücke,', 'und wer *trägt* sie?']});
    expect(placed.cardFrames).toEqual([5, 56, 80]);
    expect(placed.film).toEqual({src: 'http://127.0.0.1:1/l', frames: 180});
    // Untertitel wie in jeder Szene, aus den Wortzeiten.
    expect(placed.captions).toEqual(captionsFromWords(spoken, 180, 30, DEFAULT_EXPLAINER_DESIGN.captionCharsPerLine));
    expect(placed.captions.length).toBeGreaterThan(0);
    // Sie stehen auch in der Untertiteldatei neben dem Film.
    expect(explainerSrtCues(props)[0].start).toBe((30 + placed.captions[0].from) / 30);
    expect(placeExplainerVoice(props, () => voice)).toEqual([{sceneId: 'L', sceneFile: 'szenen/l.szene.json', file: '../vertonung/clip-01_s01.mp3', fromSec: 0, toSec: 3, startFrame: 30}]);
    // Eine stille Karte hat keine eigenen Bilder für ihre Bewegungen.
    const still = parse(row('L', 'Wo steht die Brücke?', 'leitfrage', '').replace('\tRahmen\t1\t', '\tRahmen\t2\t'));
    expect('cardFrames' in buildExplainerProps('Probe', still).scenes[0]).toBe(false);
  });

  it('nimmt bei der Zusammenfassung das Blatt zuerst und den Marker zuletzt', () => {
    const scenes = parse(row('Z', 'Ufer vermessen | Pfeiler *setzen*', 'zusammenfassung', 'szenen/l.szene.json'));
    const props = buildExplainerProps('Probe', scenes, DEFAULT_EXPLAINER_DESIGN, 30, films(zusammenfassung));
    expect(props.scenes[0].cardFrames).toEqual([0, 24, 60, 84]);
    expect(props.scenes[0].cardFrames).toHaveLength(frameCardMovements(props.scenes[0].frameCard!));
  });

  it('verlangt dieselbe Karte in Szenenliste und Szenendatei', () => {
    const scenes = parse(row('L', 'Wo steht die Brücke, | und wer *trägt* sie?', 'leitfrage', 'szenen/l.szene.json'));
    expect(() => buildExplainerProps('Probe', scenes, DEFAULT_EXPLAINER_DESIGN, 30, films())).toThrow(
      /Szene L: Die Szenendatei szenen\/l\.szene\.json hat keine Karte \(card\)\. Eine gesprochene Rahmenkarte entsteht mit build-kamera des CI aus einer Szene mit karte\./,
    );
    const other = parse(row('L', 'Wo steht die Brücke, | und wer *baut* sie?', 'leitfrage', 'szenen/l.szene.json'));
    expect(() => buildExplainerProps('Probe', other, DEFAULT_EXPLAINER_DESIGN, 30, films(leitfrage))).toThrow(
      /Szene L: Die Karte in der Szenenliste und in der Szenendatei szenen\/l\.szene\.json unterscheidet sich: leitfrage „Wo steht die Brücke, \| und wer \*baut\* sie\?“ gegen leitfrage „Wo steht die Brücke, \| und wer \*trägt\* sie\?“\./,
    );
    const plain = parse(`2\tRahmen\t1\t0\t\t\t\tUfer\t\tszenen/l.szene.json\t`);
    expect(() => buildExplainerProps('Probe', plain, DEFAULT_EXPLAINER_DESIGN, 30, films(leitfrage))).toThrow(
      /Szene 2: Die Szenendatei szenen\/l\.szene\.json ist eine gesprochene Rahmenkarte\. In der Spalte karte steht dann leitfrage oder zusammenfassung\./,
    );
  });
});

describe('Übergänge zwischen gezeichneten Szenen', () => {
  const LIST = `${HEADER}\tszenendatei\tuebergang\tuebergang_aus\tuebergang_in`;
  const films = new Map([
    ['a.szene.json', {src: 'http://127.0.0.1:1/a', frames: 60}],
    ['b.szene.json', {src: 'http://127.0.0.1:1/b', frames: 90}],
  ]);

  it('liest Art und Ziele aus den Spalten uebergang, uebergang_aus und uebergang_in', () => {
    const tsv = [LIST, '1\tBüro\t2\t0\t\tBüro\t\tBüro\t\ta.szene.json\t\t\t', '2\tWiese\t3\t0\t\tWiese\t\tWiese\t\tb.szene.json\tblende-eckig\t969,456\t970,400'].join('\n');
    const scenes = parseSceneList(tsv, () => null);
    expect('transition' in scenes[0]).toBe(false);
    expect(scenes[1].transition).toEqual({kind: 'blende-eckig', out: [969, 456], in: [970, 400]});
  });

  it('weist eine unbekannte Art und ein fehlendes Ziel mit Hinweis ab', () => {
    const row = (cells: string) => [LIST, `2\tWiese\t3\t0\t\tWiese\t\tWiese\t\tb.szene.json\t${cells}`].join('\n');
    expect(() => parseSceneList(row('aufloesen\t\t'), () => null)).toThrow(/Szene 2/);
    expect(() => parseSceneList(row('zoom-durch\t\t'), () => null)).toThrow(/uebergang_aus und uebergang_in/);
    expect(() => parseSceneList(row('\t969,456\t'), () => null)).toThrow(/Szene 2: In den Spalten uebergang_aus oder uebergang_in steht ein Ziel, aber in der Spalte uebergang kein Übergang/);
  });

  it('setzt den Übergang als eigenes Stück zwischen die Szenen, mit den Bildern beider Szenen', () => {
    const a: ExplainerScene = {...scene('1', 2), sceneFile: 'a.szene.json'};
    const b: ExplainerScene = {...scene('2', 3), sceneFile: 'b.szene.json', transition: {kind: 'vorhang'}};
    const props = buildExplainerProps('Probe', [a, b], DEFAULT_EXPLAINER_DESIGN, 30, films);
    expect(props.scenes.map((s) => [s.id, s.startFrame, s.frames])).toEqual([['1', 0, 60], ['U2', 60, 39], ['2', 99, 90]]);
    expect(props.scenes[1].transitionPiece).toEqual({kind: 'vorhang', from: {src: 'http://127.0.0.1:1/a', frames: 60}, to: {src: 'http://127.0.0.1:1/b', frames: 90}});
    expect(props.scenes[1].captions).toEqual([]);
    expect(props.durationInFrames).toBe(189);
  });

  it('bricht mit dem Befund ab, wenn ein Übergang gegen die Regeln steht', () => {
    const tafel = scene('1', 2);
    const b: ExplainerScene = {...scene('2', 3), sceneFile: 'b.szene.json', transition: {kind: 'wischen'}};
    expect(() => buildExplainerProps('Probe', [tafel, b], DEFAULT_EXPLAINER_DESIGN, 30, films)).toThrow(/Szene 2: Der Übergang wischen steht nur zwischen zwei gezeichneten Szenen/);
  });
});
