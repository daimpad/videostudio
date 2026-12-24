import {describe, expect, it} from 'vitest';
import {
  axisTicks,
  crispPolyline,
  partialPolyline,
  polygonPath,
  radarPoints,
  radarSpokes,
  rolePath,
  stairPoints,
  stationPositions,
} from '../../src/shared/explainerGeometry';

describe('Radar mit acht Achsen und vier Stufen', () => {
  const center = {x: 500, y: 500};

  it('legt die erste Achse nach oben und die übrigen im Uhrzeigersinn', () => {
    const spokes = radarSpokes(8, center, 400);
    expect(spokes).toHaveLength(8);
    expect(spokes[0].x).toBeCloseTo(500, 6);
    expect(spokes[0].y).toBeCloseTo(100, 6);
    // Zweite Achse rechts oben, dritte genau rechts.
    expect(spokes[1].x).toBeGreaterThan(500);
    expect(spokes[1].y).toBeLessThan(500);
    expect(spokes[2].x).toBeCloseTo(900, 6);
    expect(spokes[2].y).toBeCloseTo(500, 6);
  });

  it('setzt Stufe 4 auf den äußeren Ring und Stufe 0 in die Mitte', () => {
    const points = radarPoints([4, 0, 2, 4, 1, 3, 4, 4], 4, center, 400);
    expect(points[0].y).toBeCloseTo(100, 6);
    expect(points[1].x).toBeCloseTo(500, 6);
    expect(points[1].y).toBeCloseTo(500, 6);
    expect(points[2].x).toBeCloseTo(700, 6);
  });

  it('weist Werte außerhalb der Stufen ab', () => {
    expect(() => radarPoints([5, 0, 0, 0, 0, 0, 0, 0], 4, center, 400)).toThrow(/Stufe/);
    expect(() => radarPoints([-1, 0, 0, 0, 0, 0, 0, 0], 4, center, 400)).toThrow(/Stufe/);
  });
});

describe('Geschlossener Linienzug', () => {
  it('beschreibt die Punkte als SVG-Pfad und schließt ihn', () => {
    expect(polygonPath([{x: 0, y: 0}, {x: 10, y: 0}, {x: 10, y: 5}])).toBe('M 0 0 L 10 0 L 10 5 Z');
  });
});

describe('Treppe', () => {
  it('steigt von links unten nach rechts oben in gleich hohen Stufen', () => {
    const points = stairPoints({steps: 4, x: 0, y: 0, width: 400, height: 200});
    expect(points[0]).toEqual({x: 0, y: 200});
    expect(points[points.length - 1]).toEqual({x: 400, y: 0});
    // Je Stufe ein Anstieg und ein Tritt.
    expect(points).toHaveLength(4 * 2 + 1);
    expect(points[1]).toEqual({x: 0, y: 150});
    expect(points[2]).toEqual({x: 100, y: 150});
  });
});

describe('Stationen auf einem Pfad', () => {
  it('verteilt die Stationen gleichmäßig zwischen Anfang und Ende', () => {
    expect(stationPositions(4, 100, 400)).toEqual([100, 200, 300, 400]);
    expect(stationPositions(1, 100, 400)).toEqual([250]);
  });
});

describe('Achse mit Teilstrichen', () => {
  it('setzt die Teilstriche gleichmäßig und nennt ihren Wert', () => {
    expect(axisTicks({count: 3, from: 0, to: 600})).toEqual([
      {position: 0, index: 0},
      {position: 300, index: 1},
      {position: 600, index: 2},
    ]);
  });
});

describe('Rollenformen', () => {
  it('zeichnet das Quadrat als geschlossenen Umriss um die Mitte', () => {
    expect(rolePath('quadrat', {x: 100, y: 100}, 50)).toBe('M 50 50 L 150 50 L 150 150 L 50 150 Z');
  });

  it('stellt das Dreieck auf die Grundlinie, Spitze nach oben, mit derselben Breite wie die anderen Formen', () => {
    const d = rolePath('dreieck', {x: 100, y: 100}, 50);
    expect(d.startsWith('M 100 ')).toBe(true);
    expect(d).toContain('L 150 150');
    expect(d).toContain('L 50 150');
  });

  it('zeichnet den Kreis als zwei Bögen', () => {
    expect(rolePath('kreis', {x: 100, y: 100}, 50)).toBe('M 50 100 A 50 50 0 1 0 150 100 A 50 50 0 1 0 50 100 Z');
  });
});

describe('Linien eines Blatts aus Formen', () => {
  it('zieht einen Linienzug bis zum Anteil seiner Länge, auch über eine Ecke', () => {
    const haken: [number, number][] = [[0, 0], [30, 40], [30, 90]];
    expect(partialPolyline(haken, 0)).toEqual([[0, 0], [0, 0]]);
    expect(partialPolyline(haken, 0.25)).toEqual([[0, 0], [15, 20]]);
    expect(partialPolyline(haken, 0.5)).toEqual([[0, 0], [30, 40]]);
    expect(partialPolyline(haken, 0.75)).toEqual([[0, 0], [30, 40], [30, 65]]);
    expect(partialPolyline(haken, 1)).toEqual(haken);
    expect(partialPolyline(haken, 1.4)).toEqual(haken);
  });

  it('legt gerade Linien auf ganze Bildpunkte: 3 px um einen halben versetzt, 2 px auf die Grenze', () => {
    // Waagerecht bei y 100 mit 3 px deckt 99 bis 102 statt 98,5 bis 101,5; die Enden stehen auf ganzen Bildpunkten.
    expect(crispPolyline([[40, 100], [100.4, 100]], 3)).toEqual([[40, 100.5], [100, 100.5]]);
    expect(crispPolyline([[3, 76.5], [328, 76.5]], 3)).toEqual([[3, 76.5], [328, 76.5]]);
    expect(crispPolyline([[100, 88], [100, 150.5]], 2)).toEqual([[100, 88], [100, 151]]);
    // Eine Ecke aus zwei geraden Stücken liegt in beiden Richtungen auf ganzen Bildpunkten.
    expect(crispPolyline([[10, 20], [10, 60], [80, 60]], 3)).toEqual([[10.5, 20], [10.5, 60.5], [80, 60.5]]);
  });

  it('lässt schräge Linien, wie sie sind', () => {
    expect(crispPolyline([[36, 119], [44, 127], [58, 109]], 3)).toEqual([[36, 119], [44, 127], [58, 109]]);
    expect(crispPolyline([[10, 20], [10, 60], [80, 61]], 3)).toEqual([[10, 20], [10, 60], [80, 61]]);
  });
});
