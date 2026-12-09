/** Schreibweisen für Zahlen und Zeiten in der Oberfläche, überall gleich und mit deutschem Dezimalkomma. */

import {clock, counted, decimal, duration} from '../shared/text';

export {clock, counted, duration};

/** "4,2 s" */
export const seconds = (value: number, digits = 1) => `${decimal(value, digits)} s`;

export function fileSize(bytes: number): string {
  if (bytes < 100_000) return `${Math.max(1, Math.round(bytes / 1000))} kB`;
  if (bytes < 10_000_000) return `${decimal(bytes / 1_000_000, 1)} MB`;
  if (bytes < 1_000_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  return `${decimal(bytes / 1_000_000_000, 2)} GB`;
}

export const percent = (fraction: number) => `${Math.round(fraction * 100)} %`;
export const dateTime = (iso: string) => new Date(iso).toLocaleString('de-DE', {dateStyle: 'medium', timeStyle: 'short'});

/** Auf zwei Nachkommastellen, wie Zeiten in Schnittplan und edit.json stehen. */
export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Zahl für ein Eingabefeld: höchstens zwei Nachkommastellen, mit Komma, ohne überflüssige Nullen. */
export const inputNumber = (value: number) => String(round2(value)).replace('.', ',');

const PLAIN_SECONDS = /^\d+(?:[.,]\d+)?$/;
const WITH_MINUTES = /^(\d+):(\d{1,2}(?:[.,]\d+)?)$/;

/**
 * Liest eine Zeitangabe aus einem Eingabefeld: Sekunden mit Komma oder Punkt ("4,2") oder eine Zeitmarke ("1:12,5").
 * null, wenn die Eingabe keine Zeit ist.
 */
export function parseSeconds(input: string): number | null {
  const text = input.trim().replace(/\s*s$/, '');
  const toNumber = (part: string) => Number(part.replace(',', '.'));
  if (PLAIN_SECONDS.test(text)) return toNumber(text);
  const match = WITH_MINUTES.exec(text);
  if (match === null) return null;
  const rest = toNumber(match[2]);
  return rest < 60 ? Number(match[1]) * 60 + rest : null;
}

/** Eine Kennung, die es in der Liste noch nicht gibt: "text-1", "text-2" … */
export function nextId(prefix: string, existing: {id: string}[]): string {
  for (let number = existing.length + 1; ; number++) {
    const id = `${prefix}-${number}`;
    if (!existing.some((item) => item.id === id)) return id;
  }
}
