import type {ExportReport} from '../../shared/exportReport';
import {QC_LABELS, type QcCheck, type QcCheckId, type QcStatus} from '../../shared/qc';
import {clock, counted, decimal, duration, measured} from '../../shared/text';
import {verifyLevels} from '../render/verify';
import type {FrameMeasurement, ProbeMeasurement} from './frameCheck';
import type {PictureFault} from './picture';

/**
 * Macht aus Messwerten die Zeilen des Prüfberichts: Befund, ein Satz dazu und die Einzelheiten.
 * Reine Rechenlogik. Gemessen wird in den Nachbardateien.
 */

function check(id: QcCheckId, status: QcStatus, summary: string, findings: string[] = [], values: Record<string, unknown> = {}): QcCheck {
  return {id, label: QC_LABELS[id], status, summary, findings, values};
}

/** Eine Prüfung, die sich nicht ausführen ließ. Sie zählt als Fehler: Ungeprüft ist nicht bestanden. */
export function failedCheck(id: QcCheckId, error: unknown): QcCheck {
  return check(id, 'fehler', 'Diese Prüfung ließ sich nicht ausführen.', [error instanceof Error ? error.message : String(error)]);
}

export interface FormatFacts {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  videoCodec: string;
  audioCodec: string | null;
}

const CODEC_NAMES: Record<string, string> = {h264: 'H.264', aac: 'AAC', hevc: 'H.265'};
const codecName = (codec: string) => CODEC_NAMES[codec] ?? codec;

/** Dateiformat, Bildgröße, Bildrate und Länge: die Abweichungen, die verifyExport an der fertigen Datei findet. */
export function formatCheck(problems: string[], facts: FormatFacts): QcCheck {
  const values = {...facts};
  if (problems.length > 0) {
    return check('format', 'fehler', `${counted(problems.length, 'Abweichung', 'Abweichungen')} vom Zielformat.`, problems, values);
  }
  const codecs = facts.audioCodec === null ? codecName(facts.videoCodec) : `${codecName(facts.videoCodec)} und ${codecName(facts.audioCodec)}`;
  return check(
    'format',
    'ok',
    `MP4 mit ${codecs}, ${facts.width} × ${facts.height}, ${measured(facts.fps, 2)} Bilder pro Sekunde, ${decimal(facts.durationSec, 1)} s lang.`,
    [],
    values,
  );
}

export interface AudioLevels {
  integratedLufs: number | null;
  truePeakDb: number | null;
  rangeLu: number | null;
}

export interface AudioCheckInput {
  /** Ob das Video Ton haben soll. */
  expected: boolean;
  /** An der fertigen Datei gemessen. null, wenn sie keine Tonspur hat. */
  levels: AudioLevels | null;
  /** Ziel der Lautheitsanpassung oder null, wenn bei diesem Export nichts angepasst wurde. */
  target: {targetLufs: number; truePeakDb: number} | null;
  /** So weit darf die Lautheit vom Ziel abweichen, in LU. */
  toleranceLu: number;
}

/** Tonspur vorhanden, nicht stumm, Lautheit am Ziel, Spitze unter der Grenze. */
export function audioCheck(input: AudioCheckInput): QcCheck {
  if (!input.expected) return check('ton', 'uebersprungen', 'Das Video hat keinen Ton.');
  if (input.levels === null) return check('ton', 'fehler', 'Die Tonspur fehlt.');
  const {integratedLufs, truePeakDb, rangeLu} = input.levels;
  const values = {integratedLufs, truePeakDb, rangeLu, targetLufs: input.target?.targetLufs ?? null, truePeakLimitDb: input.target?.truePeakDb ?? null};
  if (integratedLufs === null || truePeakDb === null) {
    return check('ton', 'fehler', 'Der Ton des fertigen Videos ist stumm.', [], values);
  }
  if (input.target === null) {
    return check(
      'ton',
      'ok',
      `Lautheit ${measured(integratedLufs)} LUFS, Spitze ${measured(truePeakDb)} dBTP. Die Lautheit wurde bei diesem Export nicht angepasst.`,
      [],
      values,
    );
  }
  const summary = `Lautheit ${measured(integratedLufs)} LUFS (Ziel ${measured(input.target.targetLufs)}), Spitze ${measured(truePeakDb)} dBTP (Grenze ${measured(input.target.truePeakDb)}).`;
  const peakProblems = verifyLevels({integratedLufs, truePeakDb}, {truePeakLimitDb: input.target.truePeakDb});
  const findings = [...peakProblems];
  const off = integratedLufs - input.target.targetLufs;
  if (Math.abs(off) > input.toleranceLu) {
    findings.push(`Die Lautheit ist ${decimal(Math.abs(off), 1)} LU ${off < 0 ? 'leiser' : 'lauter'} als das Ziel.`);
  }
  const status: QcStatus = peakProblems.length > 0 ? 'fehler' : findings.length > 0 ? 'warnung' : 'ok';
  return check('ton', status, summary, findings, values);
}

const FAULT_NAMES: Record<PictureFault['kind'], string> = {schwarz: 'Schwarzbild', standbild: 'Standbild'};

export interface PictureFaultInput {
  /** Alle Abschnitte, die im fertigen Video gefunden wurden. */
  found: PictureFault[];
  /** Davon die, die das Quellvideo nicht erklärt. */
  unexplained: PictureFault[];
  /** Montage: die eingefrorenen Abschnitte, die Standbilder der Schnittliste sind. */
  planned?: PictureFault[];
}

/**
 * Schwarze und eingefrorene Abschnitte. Ein Fehler ist nur, was im Quellvideo nicht genauso steht
 * und was bei einer Montage kein Standbild der Schnittliste ist.
 */
export function pictureFaultCheck(input: PictureFaultInput): QcCheck {
  const planned = input.planned ?? [];
  const values = planned.length > 0 ? {found: input.found, unexplained: input.unexplained, planned} : {found: input.found, unexplained: input.unexplained};
  if (input.found.length === 0) return check('bildfehler', 'ok', 'Keine schwarzen oder eingefrorenen Abschnitte.', [], values);
  const isPlanned = (fault: PictureFault) => planned.includes(fault) && !input.unexplained.includes(fault);
  const findings = input.found.map((fault) => {
    const span = `${FAULT_NAMES[fault.kind]} von ${clock(fault.startSec)} bis ${clock(fault.endSec)} (${decimal(fault.endSec - fault.startSec, 1)} s)`;
    if (input.unexplained.includes(fault)) return `${span}.`;
    return isPlanned(fault) ? `${span}, steht so in der Schnittliste.` : `${span}, steht im Quellvideo genauso.`;
  });
  if (input.unexplained.length > 0) {
    const count = input.unexplained.length;
    return check('bildfehler', 'fehler', `${count} ${count === 1 ? 'Abschnitt, den' : 'Abschnitte, die'} das Quellvideo nicht erklärt.`, findings, values);
  }
  const count = input.found.length;
  const stills = input.found.filter(isPlanned).length;
  const fromSource = count - stills;
  let summary = count === 1 ? '1 ruhiger Abschnitt, der im Quellvideo genauso steht.' : `${count} ruhige Abschnitte, die im Quellvideo genauso stehen.`;
  if (stills > 0 && fromSource === 0) {
    summary = `${stills === 1 ? '1 Standbild, das die Schnittliste so vorsieht' : `${stills} Standbilder, die die Schnittliste so vorsieht`}. Sonst keine schwarzen oder eingefrorenen Abschnitte.`;
  } else if (stills > 0) {
    summary = `${count} ruhige Abschnitte: ${counted(stills, 'Standbild', 'Standbilder')} der Schnittliste, ${fromSource === 1 ? '1 steht' : `${fromSource} stehen`} im Quellvideo genauso.`;
  }
  return check('bildfehler', 'ok', summary, findings, values);
}

/**
 * Schwarze und eingefrorene Abschnitte in einer Datei, zu der kein Quellvideo bekannt ist (Dateiprüfung).
 * Ob ein Standbild gewollt ist, lässt sich dann nicht entscheiden. Jeder Abschnitt ist deshalb ein Hinweis, kein Fehler.
 */
export function pictureFaultCheckWithoutSource(found: PictureFault[]): QcCheck {
  const values = {found};
  if (found.length === 0) return check('bildfehler', 'ok', 'Keine schwarzen oder eingefrorenen Abschnitte.', [], values);
  const findings = found.map(
    (fault) => `${FAULT_NAMES[fault.kind]} von ${clock(fault.startSec)} bis ${clock(fault.endSec)} (${decimal(fault.endSec - fault.startSec, 1)} s).`,
  );
  const single = found.length === 1;
  return check(
    'bildfehler',
    'warnung',
    `${counted(found.length, 'ruhiger Abschnitt', 'ruhige Abschnitte')} gefunden. Ohne Quellvideo steht nicht fest, ob ${single ? 'er gewollt ist' : 'sie gewollt sind'}.`,
    findings,
    values,
  );
}

/** Eine Prüfung, die wissen muss, was das Video zeigen soll. Das steht nur bei Exporten des Studios fest. */
export function exportOnlyCheck(id: QcCheckId): QcCheck {
  return check(id, 'uebersprungen', 'Nur bei Exporten des Studios prüfbar. Bei dieser Datei steht nicht fest, was sie zeigen soll.');
}

export interface RunFacts {
  verification: ExportReport['verification'];
  warnings: string[];
  totalMs: number;
}

/** Ablauf des Exports: die Prüfung, die der Export selbst gemacht hat, und alles, was er dabei gemeldet hat. */
export function runCheck(facts: RunFacts): QcCheck {
  const values = {totalMs: facts.totalMs};
  if (!facts.verification.ok) {
    return check('ablauf', 'fehler', 'Die Prüfung beim Export selbst ist fehlgeschlagen.', [...facts.verification.problems, ...facts.warnings], values);
  }
  if (facts.warnings.length > 0) {
    return check('ablauf', 'warnung', `Der Export lief durch, meldete aber ${counted(facts.warnings.length, 'Hinweis', 'Hinweise')}.`, facts.warnings, values);
  }
  return check('ablauf', 'ok', `Alle Schritte liefen ohne Meldung, Dauer ${duration(facts.totalMs / 1000)}.`, [], values);
}

/** Bis zu diesem mittleren Unterschied (von 255) gilt ein Bild als gleich. Gemessen wurden am echten Material 1 bis 3. */
export const BACKGROUND_MAX_DIFFERENCE = 8;
/** Bis zu diesem Anteil deutlich veränderter Bildpunkte gilt ein Bild als gleich. Gemessen wurde am echten Material 0. */
export const BACKGROUND_MAX_CHANGED_SHARE = 0.01;

const percent = (share: number) => `${Math.round(share * 100)} %`;
const places = (count: number) => `${count} ${count === 1 ? 'geprüften Stelle' : 'geprüften Stellen'}`;

function listed(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} und ${items[items.length - 1]}`;
}

export interface FramingInput {
  /** Die Kontrollbilder aus measureFrames. */
  frames: FrameMeasurement[];
  /** Anteil des Quellbildes, den der Grundausschnitt abschneidet. */
  croppedShare: number;
  /** Dasselbe für den stärksten Zoom. */
  maxCroppedShare: number;
  /** Montage: Die beiden Anteile sind der kleinste und der größte Beschnitt unter den Ausschnitten, Zooms gibt es dort nicht. */
  perClip?: boolean;
  /**
   * Montage: Wo ein Effekt das Bild verändert, wird nicht mit dem Quellvideo verglichen. `share` ist der Anteil des Videos,
   * auf dem Effekte liegen, `frames` die Zahl der Kontrollbilder, die deshalb ausblieben.
   */
  effects?: {share: number; frames: number};
}

/** Bildausschnitt: keine schwarzen Ränder, und außerhalb der Einblendungen dasselbe Bild wie im Quellvideo. */
export function framingCheck(input: FramingInput): QcCheck {
  const effects = input.effects !== undefined && (input.effects.share > 0 || input.effects.frames > 0) ? input.effects : null;
  const values = {
    croppedShare: input.croppedShare,
    maxCroppedShare: input.maxCroppedShare,
    ...(effects === null ? {} : {effectShare: effects.share, effectFrames: effects.frames}),
    frames: input.frames.map(({probes: _probes, ...frame}) => frame),
  };
  const effectShare = effects === null ? '' : effects.share > 0 && effects.share < 0.005 ? 'weniger als 1 %' : percent(effects.share);
  if (input.frames.length === 0) {
    if (effects === null || effects.frames === 0) return check('bildausschnitt', 'uebersprungen', 'Es gab kein Bild zum Vergleichen.', [], values);
    const all = effects.frames === 1 ? 'Am einzigen Kontrollbild' : `An allen ${effects.frames} Kontrollbildern`;
    return check(
      'bildausschnitt',
      'uebersprungen',
      `Auf ${effectShare} des Videos liegen Effekte. ${all} verändert ein Effekt das Bild, deshalb ließ sich keines mit dem Quellvideo vergleichen.`,
      [],
      values,
    );
  }

  const findings: string[] = [];
  let failedFrames = 0;
  for (const frame of input.frames) {
    const before = findings.length;
    if (frame.darkEdges.length > 0) {
      findings.push(`Bei ${clock(frame.timeSec)} ist der Rand ${listed(frame.darkEdges)} schwarz, obwohl das Quellvideo dort ein Bild hat.`);
    }
    if (frame.background.changedShare > BACKGROUND_MAX_CHANGED_SHARE) {
      findings.push(`Bei ${clock(frame.timeSec)} weicht das Bild vom Quellvideo ab (${percent(frame.background.changedShare)} der Bildpunkte).`);
    } else if (frame.background.meanDifference > BACKGROUND_MAX_DIFFERENCE) {
      findings.push(`Bei ${clock(frame.timeSec)} weicht das Bild vom Quellvideo ab (im Mittel um ${Math.round(frame.background.meanDifference)} von 255 Stufen).`);
    }
    if (findings.length > before) failedFrames++;
  }
  if (findings.length > 0) {
    return check('bildausschnitt', 'fehler', `An ${failedFrames} von ${places(input.frames.length)} zeigt das Video nicht das erwartete Bild.`, findings, values);
  }
  const zoomed =
    input.maxCroppedShare > input.croppedShare + 0.005 ? `, ${input.perClip ? 'je nach Ausschnitt' : 'bei Zooms'} bis zu ${percent(input.maxCroppedShare)}` : '';
  return check(
    'bildausschnitt',
    'ok',
    `Das Bild füllt das Format ohne Ränder und gleicht an ${places(input.frames.length)} dem Quellvideo. ${percent(input.croppedShare)} des Quellbildes sind abgeschnitten${zoomed}.${
      effects === null
        ? ''
        : ` Auf ${effectShare} des Videos liegen Effekte: Dort wird das Bild nicht mit dem Quellvideo verglichen${
            effects.frames === 0 ? '' : `, ${effects.frames === 1 ? '1 Kontrollbild blieb' : `${effects.frames} Kontrollbilder blieben`} deshalb aus`
          }.`
    }`,
    [],
    values,
  );
}

export interface OverlayInput {
  frames: FrameMeasurement[];
  /** Zahl der Untertitel im ganzen Video. Geprüft wird davon eine Stichprobe. */
  captionPages: number;
  /** Montage: So viele Messstellen liegen in einem Effekt oder unter einem Bild der Schnittliste und ließen sich nicht prüfen. */
  unverifiable?: number;
}

/** Einblendungen: Untertitel, Bauchbinden, Texte und Logo stehen an den geplanten Stellen im Bild. */
export function overlayCheck(input: OverlayInput): QcCheck {
  const probes = input.frames.flatMap((frame) => frame.probes.map((probe) => ({...probe, frame: frame.frame, timeSec: frame.timeSec})));
  const unverifiable = input.unverifiable ?? 0;
  const values = unverifiable > 0 ? {captionPages: input.captionPages, unverifiable, probes} : {captionPages: input.captionPages, probes};
  if (probes.length === 0) {
    if (unverifiable === 0) return check('einblendungen', 'uebersprungen', 'Das Video hat keine Einblendungen.', [], values);
    const all = unverifiable === 1 ? 'Die einzige Messstelle liegt' : `Alle ${unverifiable} Messstellen liegen`;
    return check('einblendungen', 'uebersprungen', `Die Einblendungen ließen sich nicht prüfen: ${all} in einem Effekt oder unter einem Bild.`, [], values);
  }

  const missing = probes.filter((probe) => !probe.present);
  if (missing.length > 0) {
    const findings = missing.map((probe) =>
      probe.kind === 'logo'
        ? `${probe.label} ließ sich bei ${clock(probe.timeSec)} nicht nachweisen. Bei einem sehr blassen Logo kann das vorkommen.`
        : `${probe.label} ist bei ${clock(probe.timeSec)} nicht im Bild.`,
    );
    const status: QcStatus = missing.some((probe) => probe.kind !== 'logo') ? 'fehler' : 'warnung';
    const summary = `${missing.length} von ${probes.length} geprüften Einblendungen ${missing.length === 1 ? 'ist' : 'sind'} im Bild nicht nachweisbar.`;
    return check('einblendungen', status, summary, findings, values);
  }

  const count = (kind: ProbeMeasurement['kind']) => probes.filter((probe) => probe.kind === kind).length;
  const parts: string[] = [];
  const captions = count('untertitel');
  if (captions > 0) {
    parts.push(captions < input.captionPages ? `${captions} von ${input.captionPages} Untertiteln (Stichprobe)` : counted(captions, 'Untertitel', 'Untertitel'));
  }
  if (count('bauchbinde') > 0) parts.push(counted(count('bauchbinde'), 'Bauchbinde', 'Bauchbinden'));
  if (count('text') > 0) parts.push(counted(count('text'), 'Texteinblendung', 'Texteinblendungen'));
  if (count('logo') > 0) parts.push('das Logo');
  const left =
    unverifiable === 0
      ? ''
      : ` ${unverifiable === 1 ? '1 weitere Messstelle liegt' : `${unverifiable} weitere Messstellen liegen`} in einem Effekt oder unter einem Bild und ${
          unverifiable === 1 ? 'ließ' : 'ließen'
        } sich nicht prüfen.`;
  return check('einblendungen', 'ok', `Im Bild gefunden: ${parts.join(', ')}.${left}`, [], values);
}
