/**
 * Leseform eines Sprechertexts: Jahreszahlen und Tage stehen im gesprochenen Text als Wörter, damit die Stimme sie richtig
 * ausspricht, im Untertitel als Ziffern („zweiten Februar zweitausendfünfundzwanzig“ wird „2. Februar 2025“).
 * Andere Zahlen bleiben Wörter. Der gesprochene Text und seine Zeiten ändern sich nicht.
 */

const ONES = ['', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun'];
const TEENS = ['zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
const TENS = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'];

/** Zahlwort von 1 bis 99, wie es am Ende einer Zahl steht: „eins“, sonst „ein“ nur vor „und“. */
function numeral(value: number): string {
  if (value === 1) return 'eins';
  if (value < 10) return ONES[value];
  if (value < 20) return TEENS[value - 10];
  const ones = value % 10;
  return `${ones ? `${ONES[ones]}und` : ''}${TENS[Math.floor(value / 10)]}`;
}

/** Jahre von 1801 bis 2099. Volle Hunderter fehlen: „zweitausend“ ist fast immer eine Menge. */
const YEARS = new Map<string, number>();
for (const [prefix, base] of [['achtzehnhundert', 1800], ['neunzehnhundert', 1900], ['zweitausend', 2000]] as const) {
  for (let rest = 1; rest < 100; rest++) {
    YEARS.set(prefix + numeral(rest), base + rest);
    YEARS.set(`${prefix}und${numeral(rest)}`, base + rest);
  }
}

const IRREGULAR_DAYS: Record<number, string> = {1: 'erst', 3: 'dritt', 7: 'siebt', 8: 'acht'};
const DAYS = new Map<string, number>();
for (let day = 1; day <= 31; day++) {
  const stem = IRREGULAR_DAYS[day] ?? numeral(day) + (day < 20 ? 't' : 'st');
  for (const ending of ['e', 'en', 'er', 'em']) DAYS.set(stem + ending, day);
}

const MONTH = /^(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)(?!\p{L})/u;
/** Steht eines dieser Wörter danach, ist die Zahl eine Menge und kein Jahr. */
const UNIT = /^(?:Euro|Cent|Prozent|Meter|Kilometer|Kilogramm|Tonnen|Stück|Stunden|Menschen|Personen)(?!\p{L})/u;
/** Zeichen vor dem Wort, das Wort, Zeichen danach. */
const PARTS = /^([^\p{L}]*)(\p{L}+)([^\p{L}]*)$/u;

/** Geschütztes Leerzeichen: Tag und Monat bleiben in einer Zeile, und der Punkt des Tages beendet keinen Satz. */
export const NO_BREAK_SPACE = '\u00a0';

/** Trennt einen Text in Wörter, ein geschütztes Leerzeichen hält zusammen. */
export function splitReadingWords(text: string): string[] {
  return text.split(/[^\S\u00a0]+/).filter(Boolean);
}

/**
 * Leseform einer Folge von Wörtern mit ihren Zeiten. Tag und Monat werden ein Eintrag, der mit dem Tag beginnt und mit dem
 * Monat endet.
 */
export function readingWords<T extends {text: string; startSec: number; endSec: number}>(words: readonly T[]): T[] {
  const result: T[] = [];
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    const next = words[index + 1];
    const parts = PARTS.exec(word.text);
    const spoken = parts?.[2].toLowerCase() ?? '';
    const day = DAYS.get(spoken);
    if (parts && day !== undefined && parts[3] === '' && next && MONTH.test(next.text)) {
      result.push({...word, text: `${parts[1]}${day}.${NO_BREAK_SPACE}${next.text}`, endSec: next.endSec});
      index++;
      continue;
    }
    const year = YEARS.get(spoken);
    const isYear = parts && year !== undefined && !(parts[3] === '' && next && UNIT.test(next.text));
    result.push(isYear ? {...word, text: `${parts[1]}${year}${parts[3]}`} : word);
  }
  return result;
}

/** Leseform eines Textes ohne Zeiten. */
export function readingText(text: string): string {
  return readingWords(splitReadingWords(text).map((word) => ({text: word, startSec: 0, endSec: 0})))
    .map((word) => word.text)
    .join(' ');
}
