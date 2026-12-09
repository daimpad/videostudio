import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {overlayAreas, planControlFrames, planOverlayProbes, type Rect} from '../../src/services/qc/overlays';
import {designSchema} from '../../src/shared/design';
import type {TalkingHeadProps} from '../../src/shared/renderProps';

const design = designSchema.parse(JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'config', 'design.json'), 'utf8')));
const OUTPUT = {width: 1080, height: 1920};
const FPS = 30;

const word = (text: string, startSec: number) => ({text, startSec, endSec: startSec + 0.3});

function props(change: Partial<TalkingHeadProps> = {}): TalkingHeadProps {
  return {
    videoSrc: 'media/working.mp4',
    source: {width: 1080, height: 1920},
    durationInFrames: 300,
    segments: [{fromFrame: 0, sourceFromFrame: 0, durationInFrames: 300}],
    review: null,
    design,
    framing: {scale: 1, focusX: 0.5, focusY: 0.5, zooms: []},
    captionPages: [],
    lowerThirds: [],
    textOverlays: [],
    logoFile: null,
    ...change,
  };
}

const inside = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const centerX = (rect: Rect) => rect.x + rect.width / 2;
const centerY = (rect: Rect) => rect.y + rect.height / 2;

describe('planOverlayProbes', () => {
  it('misst einen Untertitel in der Mitte seiner Zeit und um seine Position herum', () => {
    const pages = [{index: 0, startSec: 2, endSec: 4, scale: 1, lines: [[word('Hallo', 2), word('Welt', 2.4)], [word('zusammen', 2.8)]]}];
    const probes = planOverlayProbes(props({captionPages: pages}), FPS, OUTPUT, {maxCaptionPages: 12});
    expect(probes).toHaveLength(1);
    expect(probes[0]).toMatchObject({kind: 'untertitel', label: 'Untertitel „Hallo Welt zusammen“'});
    expect(probes[0].frame).toBeGreaterThan(66);
    expect(probes[0].frame).toBeLessThan(120);
    expect(centerX(probes[0].rect)).toBeCloseTo(540, 0);
    expect(centerY(probes[0].rect)).toBeCloseTo(0.64 * 1920, 0);
    // Zwei Zeilen zu je 68 px mal 1,15: Das Messfeld bleibt innerhalb des Textblocks.
    expect(probes[0].rect.height).toBeLessThan(2 * 68 * 1.15);
  });

  it('prüft bei vielen Untertiteln eine gleichmäßig verteilte Auswahl mit dem ersten und dem letzten', () => {
    const pages = Array.from({length: 40}, (_, index) => ({index, startSec: index * 2, endSec: index * 2 + 1.5, scale: 1, lines: [[word(`Wort${index}`, index * 2)]]}));
    const probes = planOverlayProbes(props({captionPages: pages, durationInFrames: 2400}), FPS, OUTPUT, {maxCaptionPages: 5});
    expect(probes).toHaveLength(5);
    expect(probes[0].label).toContain('Wort0');
    expect(probes[4].label).toContain('Wort39');
  });

  it('misst eine Bauchbinde, wenn sie vollständig steht, in ihrer Ecke', () => {
    const lowerThirds = [{id: 'name', title: 'Karina Beispiel', subtitle: 'Brückenbauer', startSec: 1, durationSec: 4}];
    const [probe] = planOverlayProbes(props({lowerThirds}), FPS, OUTPUT, {maxCaptionPages: 12});
    expect(probe).toMatchObject({kind: 'bauchbinde', label: 'Bauchbinde „Karina Beispiel“'});
    // Einblenden dauert 0,5 s, Ausblenden 0,35 s.
    expect(probe.frame).toBeGreaterThanOrEqual(30 + 15);
    expect(probe.frame).toBeLessThanOrEqual(150 - 11);
    // Unten links im sicheren Bereich: links 64, unten 400.
    expect(probe.rect.x).toBeGreaterThanOrEqual(64);
    expect(probe.rect.y + probe.rect.height).toBeLessThanOrEqual(1920 - 400);
    expect(probe.rect.y).toBeGreaterThan(1920 - 400 - 200);
  });

  it('setzt die Bauchbinde rechts oben an, wenn die Gestaltung das verlangt', () => {
    const moved = {...design, lowerThird: {...design.lowerThird, position: 'top-right' as const}};
    const lowerThirds = [{id: 'name', title: 'Karina Beispiel', subtitle: '', startSec: 1, durationSec: 4}];
    const [probe] = planOverlayProbes(props({lowerThirds, design: moved}), FPS, OUTPUT, {maxCaptionPages: 12});
    expect(probe.rect.x + probe.rect.width).toBeLessThanOrEqual(1080 - 64);
    expect(probe.rect.x).toBeGreaterThan(540);
    expect(probe.rect.y).toBeGreaterThanOrEqual(200);
    expect(probe.rect.y).toBeLessThan(300);
  });

  it('misst eine Texteinblendung mittig auf ihrer Höhe', () => {
    const textOverlays = [{id: 'text-1', text: 'Drei Dinge', startSec: 5, durationSec: 2}];
    const [probe] = planOverlayProbes(props({textOverlays}), FPS, OUTPUT, {maxCaptionPages: 12});
    expect(probe).toMatchObject({kind: 'text', label: 'Texteinblendung „Drei Dinge“'});
    expect(probe.frame).toBeGreaterThan(150 + 9);
    expect(probe.frame).toBeLessThan(210 - 8);
    expect(centerX(probe.rect)).toBeCloseTo(540, 0);
    expect(centerY(probe.rect)).toBeCloseTo(0.2 * 1920, 0);
  });

  it('misst das Logo am Anfang, in der Mitte und am Ende in seiner Ecke', () => {
    const probes = planOverlayProbes(props({logoFile: 'platzhalter-logo.svg'}), FPS, OUTPUT, {maxCaptionPages: 12});
    expect(probes.map((probe) => probe.kind)).toEqual(['logo', 'logo', 'logo']);
    // Das Logo blendet 0,4 s lang ein.
    expect(probes[0].frame).toBeGreaterThanOrEqual(12);
    expect(probes[1].frame).toBe(150);
    expect(probes[2].frame).toBeGreaterThan(290);
    // Oben rechts: Abstand 64 vom rechten Rand, 200 von oben, 190 breit.
    expect(probes[0].rect.x).toBe(1080 - 64 - 190);
    expect(probes[0].rect.y).toBe(200);
  });

  it('plant ohne Einblendungen nichts', () => {
    expect(planOverlayProbes(props(), FPS, OUTPUT, {maxCaptionPages: 12})).toEqual([]);
  });
});

describe('overlayAreas', () => {
  const pages = [{index: 0, startSec: 2, endSec: 4, scale: 1, lines: [[word('Hallo', 2)]]}];
  const lowerThirds = [{id: 'name', title: 'Karina Beispiel', subtitle: 'Brückenbauer', startSec: 1, durationSec: 4}];
  const all = props({captionPages: pages, lowerThirds, logoFile: 'platzhalter-logo.svg'});

  it('nennt nur die Flächen, auf denen in diesem Bild etwas eingeblendet ist', () => {
    expect(overlayAreas(all, 10, FPS, OUTPUT)).toHaveLength(1); // nur das Logo
    expect(overlayAreas(all, 45, FPS, OUTPUT)).toHaveLength(2); // Logo und Bauchbinde
    expect(overlayAreas(all, 90, FPS, OUTPUT)).toHaveLength(3); // dazu der Untertitel
    expect(overlayAreas(props(), 90, FPS, OUTPUT)).toEqual([]);
  });

  it('spart großzügiger aus, als gemessen wird', () => {
    const areas = overlayAreas(all, 90, FPS, OUTPUT);
    for (const probe of planOverlayProbes(all, FPS, OUTPUT, {maxCaptionPages: 12})) {
      expect(areas.some((area) => inside(probe.rect, area))).toBe(true);
    }
  });

  it('bleibt mit jeder Fläche im Bild', () => {
    for (const area of overlayAreas(all, 90, FPS, OUTPUT)) expect(inside(area, {x: 0, y: 0, ...OUTPUT})).toBe(true);
  });
});

describe('planControlFrames', () => {
  it('verteilt die Kontrollbilder gleichmäßig über das Video', () => {
    expect(planControlFrames(props(), 3)).toEqual([50, 150, 250]);
  });

  it('nimmt an jedem Schnitt das letzte Bild davor und das erste danach hinzu', () => {
    const cut = props({
      durationInFrames: 150,
      segments: [
        {fromFrame: 0, sourceFromFrame: 0, durationInFrames: 60},
        {fromFrame: 60, sourceFromFrame: 150, durationInFrames: 90},
      ],
    });
    expect(planControlFrames(cut, 3)).toEqual([25, 59, 60, 75, 125]);
  });

  it('kommt mit einem sehr kurzen Video zurecht', () => {
    expect(planControlFrames(props({durationInFrames: 2, segments: [{fromFrame: 0, sourceFromFrame: 0, durationInFrames: 2}]}), 5)).toEqual([0, 1]);
  });
});
