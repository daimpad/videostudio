/**
 * Schreibweisen für Zahlen und Zeiten in Meldungen, Berichten und Oberfläche: überall gleich und mit deutschem Dezimalkomma.
 */

export const decimal = (value: number, digits: number) => value.toFixed(digits).replace('.', ',');

/** Zahl mit Vorzeichen für Messwerte: "−14,2" mit echtem Minuszeichen, ohne überflüssige Nullen ("−1" statt "−1,00"). */
export function measured(value: number, maxDigits = 1): string {
  const factor = 10 ** maxDigits;
  return String(Math.round(value * factor) / factor).replace('.', ',').replace('-', '−');
}

/** Zeitmarke wie am Schnittplatz: "0:04,2" oder "1:12,0". */
export function clock(sec: number): string {
  const tenths = Math.max(0, Math.round(sec * 10));
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths - minutes * 600) / 10;
  return `${minutes}:${rest < 10 ? '0' : ''}${decimal(rest, 1)}`;
}

/** Dauer für Menschen: "42,5 s", "1 min 12 s" oder "2 min". */
export function duration(sec: number): string {
  const tenths = Math.round(sec * 10) / 10;
  if (tenths < 60) return `${decimal(tenths, 1)} s`;
  const whole = Math.round(sec);
  const rest = whole % 60;
  return rest === 0 ? `${whole / 60} min` : `${Math.floor(whole / 60)} min ${rest} s`;
}

/** Anzahl mit dem passenden Wort: „1 Satz“, „3 Sätze“. */
export const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
