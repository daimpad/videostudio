import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

/** Kleinste Schrift im Erklärfilm, VIDEO.md des CI, Abschnitt 5. */
const MIN_PX = 28;

const components = path.join('src', 'components', 'erklaerfilm');
const files = [
  path.join('src', 'compositions', 'Erklaerfilm.tsx'),
  ...readdirSync(components).filter((name) => name.endsWith('.tsx')).map((name) => path.join(components, name)),
];

const fixedSizes = (file: string): number[] =>
  [...readFileSync(file, 'utf8').matchAll(/(?:fontSize(?::\s*|=\{)|labelSize = )(\d+(?:\.\d+)?)\s*[,;}\n]/g)].map((match) => Number(match[1]));

describe('Schriftgrößen im Erklärfilm', () => {
  it('findet die festen Größen im Quelltext', () => {
    expect(files.flatMap(fixedSizes).length).toBeGreaterThan(15);
  });

  it.each(files)('%s zeichnet keine Schrift unter 28 px', (file) => {
    expect(fixedSizes(file).filter((size) => size < MIN_PX)).toEqual([]);
  });
});
