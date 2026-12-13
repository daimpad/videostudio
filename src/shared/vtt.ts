import type {ErklaerfilmProps} from './erklaerfilm';

/**
 * Untertitel eines Erklärfilms als WebVTT. Grundlage ist der Sprechertext, nicht eine Transkription: Je Szene wird
 * der Text in Sätze und, wo nötig, in kürzere Stücke geteilt und über die Sprechdauer verteilt, im Verhältnis der Zeichen.
 * Mit Tondatei ist das eine gute Näherung, ohne Tondatei eine Schätzung für Entwürfe.
 */

export interface Untertitel {
  startSek: number;
  endSek: number;
  /** Höchstens zwei Zeilen, getrennt durch \n. */
  text: string;
}

export const VTT_ZEICHEN_JE_ZEILE = 42;
export const VTT_ZEILEN = 2;

export function formatVttZeit(sekunden: number): string {
  const ms = Math.round(sekunden * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const rest = ms % 1000;
  const zwei = (n: number) => String(n).padStart(2, '0');
  return `${zwei(h)}:${zwei(m)}:${zwei(s)}.${String(rest).padStart(3, '0')}`;
}

/** Teilt einen Text in Sätze. Ein Satz endet an . ! ? oder : vor einem Leerzeichen. */
function saetze(text: string): string[] {
  return text
    .split(/(?<=[.!?:])\s+/)
    .map((satz) => satz.trim())
    .filter(Boolean);
}

/** Bricht Wörter in Zeilen von höchstens `max` Zeichen um. Ein einzelnes zu langes Wort steht allein. */
function zeilen(woerter: string[], max: number): string[] {
  const ergebnis: string[] = [];
  let zeile = '';
  for (const wort of woerter) {
    if (zeile && zeile.length + 1 + wort.length > max) {
      ergebnis.push(zeile);
      zeile = wort;
    } else {
      zeile = zeile ? `${zeile} ${wort}` : wort;
    }
  }
  if (zeile) ergebnis.push(zeile);
  return ergebnis;
}

/** Teilt einen Satz in Stücke, die in höchstens zwei Zeilen passen. Die Stücke sind ungefähr gleich lang. */
function stuecke(satz: string, maxZeichen: number, maxZeilen: number): string[] {
  const woerter = satz.split(/\s+/).filter(Boolean);
  const alle = zeilen(woerter, maxZeichen);
  if (alle.length <= maxZeilen) return [alle.join('\n')];
  const anzahl = Math.ceil(alle.length / maxZeilen);
  const jeStueck = Math.ceil(woerter.length / anzahl);
  const ergebnis: string[] = [];
  let i = 0;
  while (i < woerter.length) {
    let ende = Math.min(woerter.length, i + jeStueck);
    while (ende > i + 1 && zeilen(woerter.slice(i, ende), maxZeichen).length > maxZeilen) ende--;
    ergebnis.push(zeilen(woerter.slice(i, ende), maxZeichen).join('\n'));
    i = ende;
  }
  return ergebnis;
}

export function baueUntertitel(props: ErklaerfilmProps, maxZeichen = VTT_ZEICHEN_JE_ZEILE, maxZeilen = VTT_ZEILEN): Untertitel[] {
  const ergebnis: Untertitel[] = [];
  for (const szene of props.szenen) {
    if (!szene.text || szene.sprechDauerSek <= 0) continue;
    const beginn = (szene.startFrame + szene.tonStartFrame) / props.fps;
    const teile = saetze(szene.text).flatMap((satz) => stuecke(satz, maxZeichen, maxZeilen));
    const gewichte = teile.map((teil) => teil.replace(/\n/g, ' ').length);
    const summe = gewichte.reduce((a, b) => a + b, 0);
    let t = beginn;
    teile.forEach((teil, index) => {
      const ende = index === teile.length - 1 ? beginn + szene.sprechDauerSek : t + (szene.sprechDauerSek * gewichte[index]) / summe;
      ergebnis.push({startSek: t, endSek: ende, text: teil});
      t = ende;
    });
  }
  return ergebnis;
}

export function toVtt(untertitel: Untertitel[]): string {
  const bloecke = untertitel.map((u, i) => `${i + 1}\n${formatVttZeit(u.startSek)} --> ${formatVttZeit(u.endSek)}\n${u.text}\n`);
  return ['WEBVTT\n', ...bloecke].join('\n');
}
