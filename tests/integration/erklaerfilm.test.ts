import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {bereiteErklaerfilmVor, erklaerfilmName, ladeErklaerfilmQuelle} from '../../src/services/erklaerfilm/erklaerfilm';
import {erklaerfilmPropsSchema} from '../../src/shared/erklaerfilm';

// Ein erfundener Clip-Ordner wie in einem Projekt außerhalb des Studios: 03_skript und 04_storyboard.

const PLAN = `# Szenenplan Clip 1 – Ein Beispielthema

## Einstieg

### Szene E

- Abschnitt: Einstieg
- Dauer geplant: 8 s
- Bild: Serientitel „Beispielreihe“ und „Teil 1 von 2“.
- Animation: Titel baut sich auf.
- Inhalt: Serie vorstellen

## Begriff

### Szene 2a

- Abschnitt: Begriff
- Dauer geplant: 20 s
- Bild: Vier Felder.
- Animation: Felder erscheinen.
- Inhalt: Vier Glieder

## Abspann

### Szene A

- Abschnitt: Abspann
- Dauer geplant: 7 s
- Bild: Wortmarke.
- Animation: Musik klingt aus.
- Inhalt: Abschluss
`;

const SKRIPT = `# Sprechertext Clip 1 – Ein Beispielthema

### Szene E

Kein Sprechertext.

### Szene 2a

> Eine Kette hat vier Glieder. Jedes Glied hängt am vorigen.

### Szene A

Kein Sprechertext.
`;

let root: string;
let clip: string;

const pruefsumme = async (file: string) => createHash('sha256').update(await fs.readFile(file)).digest('hex');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'erklaerfilm-wurzel-'));
  clip = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'erklaerfilm-quelle-')), 'clip-01');
  await fs.mkdir(path.join(clip, '03_skript'), {recursive: true});
  await fs.mkdir(path.join(clip, '04_storyboard'), {recursive: true});
  await fs.writeFile(path.join(clip, '04_storyboard', 'szenenplan.md'), PLAN);
  await fs.writeFile(path.join(clip, '03_skript', 'skript-aktuell.md'), SKRIPT);
});

afterEach(async () => {
  await fs.rm(root, {recursive: true, force: true});
  await fs.rm(path.dirname(clip), {recursive: true, force: true});
});

describe('ladeErklaerfilmQuelle', () => {
  it('liest Szenenplan und Sprechertext eines Clip-Ordners', async () => {
    const quelle = await ladeErklaerfilmQuelle(clip);
    expect(quelle.serie).toBe('Beispielreihe');
    expect(quelle.szenen.map((szene) => szene.id)).toEqual(['E', '2a', 'A']);
    expect(quelle.szenen[1].text).toContain('vier Glieder');
  });

  it('nennt die fehlende Datei, wenn der Ordner kein Clip-Ordner ist', async () => {
    await expect(ladeErklaerfilmQuelle(root)).rejects.toThrow(/szenenplan\.md/);
  });
});

describe('erklaerfilmName', () => {
  it('bildet die Kennung aus Serie und Ordnername', () => {
    expect(erklaerfilmName('Beispielreihe', '/irgendwo/clip-01')).toBe('beispielreihe-clip-01');
  });
});

describe('bereiteErklaerfilmVor', () => {
  it('schreibt Angaben und Untertitel nach analysis/<name> und lässt die Quelle unverändert', async () => {
    const vorher = [await pruefsumme(path.join(clip, '04_storyboard', 'szenenplan.md')), await pruefsumme(path.join(clip, '03_skript', 'skript-aktuell.md'))];
    const ergebnis = await bereiteErklaerfilmVor(root, clip, {});
    expect(ergebnis.name).toBe('beispielreihe-clip-01');
    expect(ergebnis.analysisDir).toBe(path.join(root, 'analysis', 'beispielreihe-clip-01'));
    const props = erklaerfilmPropsSchema.parse(JSON.parse(await fs.readFile(ergebnis.propsFile, 'utf8')));
    expect(props.durationInFrames).toBe((8 + 20 + 7) * 30);
    const vtt = await fs.readFile(ergebnis.vttFile, 'utf8');
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('Eine Kette hat vier Glieder.');
    const nachher = [await pruefsumme(path.join(clip, '04_storyboard', 'szenenplan.md')), await pruefsumme(path.join(clip, '03_skript', 'skript-aktuell.md'))];
    expect(nachher).toEqual(vorher);
    expect(await fs.readdir(clip)).toEqual(['03_skript', '04_storyboard']);
  });

  it('nimmt einen eigenen Namen und ein Logo an', async () => {
    const ergebnis = await bereiteErklaerfilmVor(root, clip, {name: 'Mein Film', logo: 'logos/marke.svg'});
    expect(ergebnis.name).toBe('mein-film');
    expect(ergebnis.props.logo).toBe('logos/marke.svg');
  });
});
