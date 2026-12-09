/**
 * Vorstufe der Lautheit für die Mischung einer Montage: Sie hält die Spitzen, damit loudnorm gleichmäßig anpassen kann.
 *
 * loudnorm hebt oder senkt den ganzen Ton nur dann um denselben Betrag, wenn die Spitzen danach unter der Grenze bleiben.
 * Sonst regelt es gleitend: Leise Stellen werden lauter, laute leiser. Bei einer Mischung verschiebt das, was der Nutzer
 * eingestellt hat. Gemessen am Nachbau des Brückenvideos (Mischung -11,09 LUFS, Spitze +2,97 dBTP): die Musik am Anfang
 * 5,3 dB lauter, die Sprache am Ende 1,1 dB leiser als gewollt.
 * Deshalb wird die Mischung hier zuerst gleichmäßig auf die Ziellautheit gebracht, und ein Begrenzer nimmt nur die Spitzen
 * zurück, die danach noch über der Grenze lägen. Alles darunter bleibt, wie es gemischt ist.
 */

import {run} from '../exec';
import {buildMeasureArgs, parseLoudnormReport, type LoudnessMeasurement, type LoudnessTarget} from './loudness';

/**
 * Was loudnorm daran hindert, gleichmäßig anzupassen: Die Spitzen lägen danach über der Grenze, die Lautheitsspanne ist
 * größer als die zulässige, oder ein Messwert fehlt. Nur das Erste kann ein Begrenzer beheben.
 */
export type LinearBlock = 'spitzen' | 'spanne' | 'messwerte';

/**
 * Abstand zur Grenze, bei der loudnorm von gleichmäßig auf gleitend wechselt. loudnorm vergleicht mit „kleiner oder gleich“
 * und rechnet mit denselben auf Hundertstel gerundeten Messwerten: Genau an der Grenze entscheidet die Rundung der
 * Gleitkommazahlen. Gemessen: Bei Lautheit -14,07 und Spitze -1,07 (rechnerisch genau -1,00) wurde gleitend angepasst.
 */
export const LINEAR_SAFETY_DB = 0.05;

/**
 * So weit unter dem zulässigen Spitzenpegel setzt der Begrenzer an. Der Abstand deckt den Sicherheitsabstand,
 * das, was der Begrenzer an Lautheit nimmt, und das, was die wahre Spitze über seiner Grenze liegt
 * (an Rauschen gemessen: 0,06 LU und 0,05 dB). Reicht er nicht, wird nachgeregelt und noch einmal gemessen.
 */
export const HOLD_MARGIN_DB = 0.3;

/** So viele Messläufe gibt es höchstens. Gemessen: einer bei Rauschen, zwei bei einem Knall, der selbst zur Lautheit beiträgt. */
export const MAX_HOLD_PASSES = 5;

/** Der Begrenzer rechnet mit der vierfachen Abtastrate und sieht so auch Spitzen, die zwischen den Abtastwerten liegen. */
const LIMITER_SAMPLE_RATE = 192000;
const OUTPUT_SAMPLE_RATE = 48000;

/** alimiter nimmt Grenzen von 0,0625 bis 1 an, also von -24 bis 0 dBFS. */
const LIMIT_RANGE_DB = {min: -24, max: 0};

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Sagt, ob loudnorm mit diesen Messwerten gleichmäßig anpassen kann, und wenn nicht, woran es liegt.
 * Die Regel ist die von FFmpeg (af_loudnorm.c), an FFmpeg 8.1.1 nachgemessen: gleichmäßig nur, wenn alle Messwerte vorliegen,
 * die Lautheitsspanne nicht über der zulässigen liegt und die Spitze nach dem Anpassen die Grenze nicht überschreitet.
 * Mit `safetyDb` muss die Spitze um diesen Betrag unter der Grenze bleiben.
 */
export function linearBlockedBy(measured: LoudnessMeasurement, target: LoudnessTarget, safetyDb = 0): LinearBlock | null {
  const {inputI, inputTp, inputLra, inputThresh} = measured;
  // Diese Werte sind bei loudnorm die Vorgabe für „nicht angegeben“. Ein Ton, der überall gleich laut ist, hat die Spanne 0:
  // Er wurde gleitend angepasst, obwohl seine Spitze 12 dB unter der Grenze geblieben wäre.
  if (inputLra === 0 || inputI === 0 || inputTp === 99 || inputThresh === -70) return 'messwerte';
  if (inputLra > target.rangeLu) return 'spanne';
  // In derselben Reihenfolge gerechnet wie in FFmpeg, damit auch die Rundung dieselbe ist.
  const offset = target.targetLufs - inputI;
  if (inputTp + offset > target.truePeakDb - safetyDb) return 'spitzen';
  return null;
}

/** Einstellung der Vorstufe: erst gleichmäßig um `gainDb`, dann der Begrenzer bei `limitDb` (dBFS). */
export interface PeakHold {
  gainDb: number;
  limitDb: number;
}

const withinLimiterRange = (hold: PeakHold): PeakHold | null =>
  hold.limitDb >= LIMIT_RANGE_DB.min && hold.limitDb <= LIMIT_RANGE_DB.max ? hold : null;

/**
 * Tonfilter der Vorstufe. Vor und hinter dem Begrenzer wird ausdrücklich umgerechnet: Sonst legt FFmpeg die Abtastrate
 * selbst fest, und zwar beim Messen anders als beim Anwenden (loudnorm verlangt nur im gleitenden Betrieb 192 kHz).
 * Gemessen: Mit 48 kHz ließ der Begrenzer eine Spitze von -0,91 dBTP stehen, egal ob seine Grenze bei -1,0 oder -1,3 lag,
 * weil sie zwischen zwei Abtastwerten lag. `level=false` lässt leise Stellen, wie sie sind, `latency=true` erhält Länge und Lage.
 */
export function peakHoldFilter(hold: PeakHold): string {
  const limit = (10 ** (hold.limitDb / 20)).toFixed(6);
  return [
    `volume=${hold.gainDb}dB`,
    `aresample=${LIMITER_SAMPLE_RATE}`,
    `alimiter=limit=${limit}:level=false:latency=true`,
    `aresample=${OUTPUT_SAMPLE_RATE}`,
  ].join(',');
}

/** Erster Versuch: die Mischung auf die Ziellautheit, die Grenze knapp unter den zulässigen Spitzenpegel. */
export function firstPeakHold(measured: LoudnessMeasurement, target: LoudnessTarget): PeakHold | null {
  return withinLimiterRange({
    gainDb: round2(target.targetLufs - measured.inputI),
    limitDb: round2(target.truePeakDb - HOLD_MARGIN_DB),
  });
}

/**
 * Nächster Versuch nach einem Messlauf, der noch nicht reichte. Was der Begrenzer an Lautheit genommen hat, kommt zur
 * Anpassung dazu. Liegt die wahre Spitze über der Grenze des Begrenzers, sinkt die Grenze um diesen Betrag.
 */
export function nextPeakHold(hold: PeakHold, after: LoudnessMeasurement, target: LoudnessTarget): PeakHold | null {
  const missingLu = target.targetLufs - after.inputI;
  const overshootDb = Math.max(0, after.inputTp - hold.limitDb);
  return withinLimiterRange({
    gainDb: round2(hold.gainDb + missingLu),
    limitDb: round2(Math.min(hold.limitDb, target.truePeakDb - HOLD_MARGIN_DB - overshootDb)),
  });
}

export interface PeakHoldResult {
  /** Tonfilter, der vor loudnorm gehört, oder null, wenn die Mischung bleibt, wie sie ist. */
  filter: string | null;
  /** Die Messwerte für loudnorm: mit Vorstufe die des Tons hinter ihr, sonst die übergebenen. */
  measurement: LoudnessMeasurement;
  /** Was loudnorm weiterhin am gleichmäßigen Anpassen hindert, oder null, wenn es gleichmäßig anpassen kann. */
  blockedBy: LinearBlock | null;
  /** Was die Vorstufe tut, für den Exportbericht. null, wenn es keine gibt. */
  applied: {
    gainDb: number;
    limitDb: number;
    /** So weit lag die höchste Spitze der Mischung nach dem Anpassen über der Grenze: Um so viel nimmt der Begrenzer sie zurück. */
    reductionDb: number;
    /** Zahl der Messläufe, bis die Einstellung stimmte. */
    passes: number;
  } | null;
}

/**
 * Sucht die Vorstufe, mit der loudnorm die Mischung gleichmäßig anpassen kann. Die Tondatei wird nur gelesen und gemessen.
 * `measured` sind die Messwerte der Mischung, `target.truePeakDb` der Spitzenpegel, den dieser Durchgang einhalten soll.
 */
export async function holdPeaks(ffmpeg: string, audio: string, target: LoudnessTarget, measured: LoudnessMeasurement): Promise<PeakHoldResult> {
  const untouched = (blockedBy: LinearBlock | null): PeakHoldResult => ({filter: null, measurement: measured, blockedBy, applied: null});
  const blocked = linearBlockedBy(measured, target, LINEAR_SAFETY_DB);
  if (blocked !== 'spitzen') return untouched(blocked);

  let hold = firstPeakHold(measured, target);
  for (let pass = 1; hold !== null && pass <= MAX_HOLD_PASSES; pass++) {
    const filter = peakHoldFilter(hold);
    const after = parseLoudnormReport((await run(ffmpeg, buildMeasureArgs(audio, target, filter))).stderr);
    if (!after) {
      throw new Error('Die Lautheit hinter dem Begrenzer konnte nicht gemessen werden: FFmpeg hat keinen Messbericht geliefert.');
    }
    const still = linearBlockedBy(after, target, LINEAR_SAFETY_DB);
    if (still === null) {
      return {
        filter,
        measurement: after,
        blockedBy: null,
        applied: {...hold, reductionDb: round2(measured.inputTp + hold.gainDb - hold.limitDb), passes: pass},
      };
    }
    // Spanne oder fehlende Messwerte hinter dem Begrenzer: Daran ändert eine andere Einstellung nichts.
    if (still !== 'spitzen') return untouched(still);
    hold = nextPeakHold(hold, after, target);
  }
  return untouched('spitzen');
}

const lu = (value: number) => String(value).replace('.', ',');

/** Hinweis für den Exportbericht, wenn die Mischung einer Montage doch gleitend angepasst wurde. */
export function peakHoldWarning(blockedBy: LinearBlock, measured: LoudnessMeasurement, target: LoudnessTarget): string {
  const reason =
    blockedBy === 'spanne'
      ? `zwischen ihren leisen und lauten Stellen ${lu(measured.inputLra)} LU liegen und export.loudness.rangeLu nur ${lu(target.rangeLu)} LU zulässt`
      : blockedBy === 'spitzen'
        ? 'sich ihre Spitzen nicht weit genug zurücknehmen ließen'
        : 'sich an ihr keine Lautheitsspanne messen ließ (sie ist sehr kurz oder überall gleich laut)';
  return (
    `Die Lautheit der Mischung wurde gleitend statt gleichmäßig angepasst, weil ${reason}. ` +
    'Leise Stellen können dadurch lauter und laute leiser geworden sein: Das Verhältnis von Musik, Geräuschen und Sprache im fertigen Video kann von der Mischung abweichen.'
  );
}
