import {describe, expect, it} from 'vitest';
import {
  ERKLAERFILM_FORMAT,
  baueErklaerfilm,
  erklaerfilmPropsSchema,
  fuehreZusammen,
  leseSprechertext,
  leseSzenenplan,
} from '../../src/shared/erklaerfilm';

// Erfundene Beispielreihe im Format der Szenenpläne und Sprechertexte (Markdown mit Kopfdaten).

const PLAN = `---
title: Szenenplan Clip 2 – Ein Beispielthema
status: approved
---

# Szenenplan Clip 2 – Ein Beispielthema

Einleitender Absatz, der nicht zu den Szenen gehört.

## Einstieg

### Szene E

- Abschnitt: Einstieg
- Dauer geplant: 8 s
- Bild: Wortmarke, darunter Serientitel „Beispielreihe“ (Zilla Slab), „Teil 2 von 5“ (Space Mono) und der Clip-Titel.
- Animation: Titel baut sich auf.
- Inhalt: Serie und Clip vorstellen

## Lage im Verein

### Szene 1a

- Abschnitt: Lage im Verein
- Dauer geplant: 15 s
- Bild: Ein Haus als Linienzeichnung.
- Animation: Fenster erscheinen nacheinander.
- Inhalt: Vorstellung des Hauses

### Szene 1b

- Abschnitt: Lage im Verein
- Dauer geplant: 12,5 s
- Bild: Eine Karte mit hartem Schatten.
- Animation: Karte gleitet ein.
- Inhalt: Ein Vorhaben beginnt

## Abspann

### Szene A

- Abschnitt: Abspann
- Dauer geplant: 7 s
- Bild: Wortmarke.
- Animation: Musik klingt aus.
- Inhalt: Abschluss
`;

const SKRIPT = `---
title: Sprechertext Clip 2 – Ein Beispielthema
status: approved
---

# Sprechertext Clip 2 – Ein Beispielthema

## Einstieg

### Szene E

- Wörter: 0
- Dauer geschätzt: –

Kein Sprechertext.

## Lage im Verein

### Szene 1a

- Wörter: 9
- Dauer geschätzt: 0:04

> Das ist das Haus am Fluss. Hier treffen sich viele Menschen.

### Szene 1b

- Wörter: 6
- Dauer geschätzt: 0:03

> Im Frühjahr beginnt ein neues Vorhaben.

## Abspann

### Szene A

- Wörter: 0
- Dauer geschätzt: –

Kein Sprechertext.
`;

describe('leseSzenenplan', () => {
  it('liest Titel, Teil und alle Szenen mit ihren Feldern', () => {
    const plan = leseSzenenplan(PLAN);
    expect(plan.titel).toBe('Ein Beispielthema');
    expect(plan.szenen.map((szene) => szene.id)).toEqual(['E', '1a', '1b', 'A']);
    expect(plan.szenen[1]).toEqual({
      id: '1a',
      abschnitt: 'Lage im Verein',
      dauerGeplantSek: 15,
      bild: 'Ein Haus als Linienzeichnung.',
      animation: 'Fenster erscheinen nacheinander.',
      inhalt: 'Vorstellung des Hauses',
    });
  });

  it('versteht Dauern mit Dezimalkomma', () => {
    expect(leseSzenenplan(PLAN).szenen[2].dauerGeplantSek).toBe(12.5);
  });

  it('meldet eine Szene ohne geplante Dauer', () => {
    expect(() => leseSzenenplan(PLAN.replace('- Dauer geplant: 15 s\n', ''))).toThrow(/Szene 1a.*Dauer/);
  });

  it('meldet einen Plan ohne Szenen', () => {
    expect(() => leseSzenenplan('# Szenenplan Clip 1 – Leer\n')).toThrow(/keine Szenen/);
  });
});

describe('leseSprechertext', () => {
  it('liest den Text jeder Szene aus dem Zitat, Szenen ohne Text sind leer', () => {
    const texte = leseSprechertext(SKRIPT);
    expect([...texte.keys()]).toEqual(['E', '1a', '1b', 'A']);
    expect(texte.get('1a')).toBe('Das ist das Haus am Fluss. Hier treffen sich viele Menschen.');
    expect(texte.get('E')).toBe('');
  });

  it('fügt ein Zitat über mehrere Zeilen zu einem Text zusammen', () => {
    const texte = leseSprechertext(SKRIPT.replace('> Im Frühjahr beginnt ein neues Vorhaben.', '> Im Frühjahr beginnt\n> ein neues Vorhaben.'));
    expect(texte.get('1b')).toBe('Im Frühjahr beginnt ein neues Vorhaben.');
  });
});

describe('fuehreZusammen', () => {
  it('verbindet Szenenplan und Sprechertext über die Kennung', () => {
    const quelle = fuehreZusammen(leseSzenenplan(PLAN), leseSprechertext(SKRIPT));
    expect(quelle.szenen.map((szene) => [szene.id, szene.text.length > 0])).toEqual([
      ['E', false],
      ['1a', true],
      ['1b', true],
      ['A', false],
    ]);
    expect(quelle.serie).toBe('Beispielreihe');
    expect(quelle.teil).toBe(2);
    expect(quelle.teileGesamt).toBe(5);
  });

  it('bricht ab, wenn die Szenen nicht übereinstimmen', () => {
    const texte = leseSprechertext(SKRIPT);
    texte.delete('1b');
    expect(() => fuehreZusammen(leseSzenenplan(PLAN), texte)).toThrow(/1b/);
  });
});

describe('baueErklaerfilm', () => {
  const quelle = () => fuehreZusammen(leseSzenenplan(PLAN), leseSprechertext(SKRIPT));

  it('nimmt ohne Ton die geplanten Dauern und legt die Szenen lückenlos hintereinander', () => {
    const props = baueErklaerfilm(quelle(), {});
    const fps = ERKLAERFILM_FORMAT.fps;
    expect(props.szenen.map((szene) => szene.durationInFrames)).toEqual([8 * fps, 15 * fps, Math.round(12.5 * fps), 7 * fps]);
    expect(props.szenen.map((szene) => szene.startFrame)).toEqual([0, 240, 690, 1065]);
    expect(props.durationInFrames).toBe(1065 + 210);
    expect(props.szenen.every((szene) => szene.tonSrc === null)).toBe(true);
    expect(erklaerfilmPropsSchema.parse(props)).toEqual(props);
  });

  it('schätzt ohne Ton die Sprechdauer aus den Wörtern, höchstens bis zum Ende der Szene', () => {
    const props = baueErklaerfilm(quelle(), {sprechtempoWpm: 120});
    const szene = props.szenen[1];
    expect(szene.sprechDauerSek).toBeCloseTo((11 / 120) * 60, 5);
    expect(props.szenen[0].sprechDauerSek).toBe(0);
  });

  it('richtet Szenen mit Ton nach der Länge der Tondatei, mit Vorlauf und Pause', () => {
    const props = baueErklaerfilm(quelle(), {
      ton: {'1a': {src: 'http://127.0.0.1:1/1a.mp3', dauerSek: 4}},
      vorlaufSek: 0.5,
      pauseSek: 1,
    });
    const szene = props.szenen[1];
    expect(szene.tonSrc).toBe('http://127.0.0.1:1/1a.mp3');
    expect(szene.tonStartFrame).toBe(15);
    expect(szene.sprechDauerSek).toBe(4);
    expect(szene.durationInFrames).toBe(Math.ceil((0.5 + 4 + 1) * 30));
    expect(props.szenen[2].startFrame).toBe(props.szenen[1].startFrame + szene.durationInFrames);
  });

  it('meldet eine Tondatei zu einer Szene ohne Sprechertext', () => {
    expect(() => baueErklaerfilm(quelle(), {ton: {E: {src: 'x.mp3', dauerSek: 2}}})).toThrow(/Szene E/);
  });

  it('übernimmt Farben und Logo, wenn sie angegeben sind', () => {
    const props = baueErklaerfilm(quelle(), {logo: 'logos/marke.svg', farben: {markierung: '#123456'}});
    expect(props.logo).toBe('logos/marke.svg');
    expect(props.farben.markierung).toBe('#123456');
    expect(props.farben.grund).toMatch(/^#/);
  });
});
