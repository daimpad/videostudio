import {describe, expect, it} from 'vitest';
import path from 'node:path';
import {
  buildExplainerProps,
  captionAt,
  captionLines,
  DEFAULT_EXPLAINER_DESIGN,
  parseSceneList,
  sceneAtFrame,
  splitCaptions,
  type ExplainerScene,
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
