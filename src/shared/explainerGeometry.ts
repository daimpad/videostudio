/**
 * Geometrie der Bausteine des Erklärfilms als reine Funktionen. Die Komponenten unter src/components/erklaerfilm/
 * zeichnen nur, was hier gerechnet wird.
 */

export type Point = {x: number; y: number};

/** Endpunkte der Achsen eines Radars: erste Achse nach oben, weiter im Uhrzeigersinn. */
export function radarSpokes(count: number, center: Point, radius: number): Point[] {
  return Array.from({length: count}, (_, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / count;
    return {x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle)};
  });
}

/** Punkte der Werte auf den Achsen. Stufe max liegt auf dem äußeren Ring, Stufe 0 in der Mitte. */
export function radarPoints(values: readonly number[], max: number, center: Point, radius: number): Point[] {
  for (const value of values) {
    if (!Number.isFinite(value) || value < 0 || value > max) {
      throw new Error(`Radar: Stufe ${value} liegt außerhalb von 0 bis ${max}.`);
    }
  }
  const spokes = radarSpokes(values.length, center, radius);
  return spokes.map((end, i) => ({
    x: center.x + ((end.x - center.x) * values[i]) / max,
    y: center.y + ((end.y - center.y) * values[i]) / max,
  }));
}

export function polygonPath(points: readonly Point[]): string {
  return `${points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${fmt(p.x)} ${fmt(p.y)}`).join(' ')} Z`;
}

export function polylinePath(points: readonly Point[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${fmt(p.x)} ${fmt(p.y)}`).join(' ');
}

/** Länge eines Linienzugs, für die Zeichenbewegung. */
export function polylineLength(points: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return length;
}

/** Ein Punkt als Paar, wie ihn die Szenendatei für ein Blatt aus Formen nennt. */
export type Pair = readonly [number, number];

/** Der Anfang eines Linienzugs bis zum Anteil `progress` seiner Länge: So wird eine Linie gezogen, auch eine gestrichelte. */
export function partialPolyline(points: readonly Pair[], progress: number): [number, number][] {
  const whole = points.map(([x, y]): [number, number] => [x, y]);
  if (progress >= 1 || points.length < 2) return whole;
  const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]));
  let rest = lengths.reduce((sum, length) => sum + length, 0) * Math.max(0, progress);
  const drawn: [number, number][] = [whole[0]];
  for (let i = 1; i < points.length; i++) {
    const length = lengths[i - 1];
    if (rest >= length && i < points.length - 1) {
      drawn.push(whole[i]);
      rest -= length;
      continue;
    }
    const share = length ? Math.min(1, rest / length) : 0;
    if (share === 0 && drawn.length > 1) break;
    drawn.push([points[i - 1][0] + (points[i][0] - points[i - 1][0]) * share, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * share]);
    break;
  }
  return drawn;
}

/**
 * Ein Linienzug nur aus waagerechten und senkrechten Stücken, so gelegt, dass seine Striche ganze Bildpunkte decken:
 * quer zur Richtung auf die Lage, in der ein Strich der Breite `width` an Bildpunktgrenzen endet, längs auf ganze
 * Bildpunkte. Sonst bessert der Kodierer die Zwischentöne an der Kante nach, wenn die Linie längst steht. Ein Linienzug
 * mit einem schrägen Stück bleibt, wie er ist.
 */
export function crispPolyline(points: readonly Pair[], width: number): [number, number][] {
  const straight = points.every(([x, y], i) => i === 0 || x === points[i - 1][0] || y === points[i - 1][1]);
  if (!straight) return points.map(([x, y]): [number, number] => [x, y]);
  const across = (value: number) => Math.round(value - width / 2) + width / 2;
  return points.map(([x, y], i): [number, number] => {
    const neighbours = [points[i - 1], points[i + 1]].filter((point): point is Pair => point !== undefined);
    const vertical = neighbours.some((point) => point[0] === x && point[1] !== y);
    const horizontal = neighbours.some((point) => point[1] === y && point[0] !== x);
    return [vertical ? across(x) : Math.round(x), horizontal ? across(y) : Math.round(y)];
  });
}

/** Treppe von links unten nach rechts oben: je Stufe ein Anstieg und ein Tritt. */
export function stairPoints({
  steps,
  x,
  y,
  width,
  height,
}: {
  steps: number;
  x: number;
  y: number;
  width: number;
  height: number;
}): Point[] {
  const run = width / steps;
  const rise = height / steps;
  const points: Point[] = [{x, y: y + height}];
  for (let i = 0; i < steps; i++) {
    const top = y + height - rise * (i + 1);
    points.push({x: x + run * i, y: top});
    points.push({x: x + run * (i + 1), y: top});
  }
  return points;
}

/** Gleichmäßige Lage von Stationen zwischen from und to; eine einzelne Station steht in der Mitte. */
export function stationPositions(count: number, from: number, to: number): number[] {
  if (count === 1) return [(from + to) / 2];
  return Array.from({length: count}, (_, i) => from + ((to - from) * i) / (count - 1));
}

export function axisTicks({count, from, to}: {count: number; from: number; to: number}): {position: number; index: number}[] {
  return stationPositions(count, from, to).map((position, index) => ({position, index}));
}

export type RoleShape = 'kreis' | 'quadrat' | 'dreieck';

/** Umriss einer Rollenform um die Mitte, alle drei gleich breit (2 × half). */
export function rolePath(shape: RoleShape, c: Point, half: number): string {
  if (shape === 'quadrat') {
    return polygonPath([
      {x: c.x - half, y: c.y - half},
      {x: c.x + half, y: c.y - half},
      {x: c.x + half, y: c.y + half},
      {x: c.x - half, y: c.y + half},
    ]);
  }
  if (shape === 'dreieck') {
    // Gleichseitig, auf derselben Grundlinie wie das Quadrat.
    const top = c.y + half - Math.sqrt(3) * half;
    return polygonPath([
      {x: c.x, y: top},
      {x: c.x + half, y: c.y + half},
      {x: c.x - half, y: c.y + half},
    ]);
  }
  const l = fmt(c.x - half);
  const r = fmt(c.x + half);
  const y = fmt(c.y);
  const h = fmt(half);
  return `M ${l} ${y} A ${h} ${h} 0 1 0 ${r} ${y} A ${h} ${h} 0 1 0 ${l} ${y} Z`;
}

/** Umfang einer Rollenform, für die Zeichenbewegung. */
export function rolePerimeter(shape: RoleShape, half: number): number {
  if (shape === 'quadrat') return 8 * half;
  if (shape === 'dreieck') return 6 * half;
  return 2 * Math.PI * half;
}

function fmt(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded + 0);
}
