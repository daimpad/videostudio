import type {MontageBundle, MontageSummary} from '../shared/api';
import type {MontageCheck, MontageFinding} from '../shared/montageCheck';
import {counted} from './format';
import type {SaveState} from './useStudio';

/**
 * Die drei Schritte einer Montage und ihr Stand, für dieselbe Kopfzeile wie die fünf Schritte eines einzelnen Videos.
 * Gerechnet wird mit der Prüfung des Arbeitsstands (buildMontagePreview): Ein Fehler steht da, sobald er entsteht.
 */

export const MONTAGE_STEP_IDS = ['schnittliste', 'material', 'export'] as const;
export type MontageStepId = (typeof MONTAGE_STEP_IDS)[number];

export interface MontageStepInfo {
  id: MontageStepId;
  number: number;
  label: string;
  /** "leer": noch nichts da. "bereit": erledigt. "achtung": hier wartet etwas auf den Nutzer. */
  state: 'leer' | 'bereit' | 'achtung';
  note: string;
  enabled: boolean;
}

export const MONTAGE_STEP_LABELS: Record<MontageStepId, string> = {schnittliste: 'Schnittliste', material: 'Ton und Bilder', export: 'Export'};
const LABELS = MONTAGE_STEP_LABELS;

type Status = Pick<MontageStepInfo, 'state' | 'note'>;

const isError = (finding: MontageFinding) => finding.level === 'fehler';
/** Fehler an Tonspuren und Bildern gehören zum Schritt "Ton und Bilder", alle anderen zur Schnittliste. */
const isMaterialError = (finding: MontageFinding) => isError(finding) && (finding.code === 'ton' || finding.code === 'bild');

export const materialErrors = (check: MontageCheck) => check.findings.filter(isMaterialError);
export const listErrors = (check: MontageCheck) => check.findings.filter((finding) => isError(finding) && !isMaterialError(finding));

const errorNote = (count: number) => counted(count, 'Fehler', 'Fehler');

const latestFinalFailed = (bundle: MontageBundle) => bundle.outputs.find((output) => output.kind === 'final')?.qc?.status === 'fehler';

function statusOf(id: MontageStepId, bundle: MontageBundle, check: MontageCheck): Status {
  switch (id) {
    case 'schnittliste': {
      if (check.clips.length === 0) return {state: 'leer', note: 'noch leer'};
      const errors = listErrors(check).length;
      if (errors > 0) return {state: 'achtung', note: errorNote(errors)};
      if (bundle.approval.approved) return {state: 'bereit', note: 'freigegeben'};
      return {state: 'achtung', note: {offen: 'Freigabe fehlt', geaendert: 'geändert', veraltet: 'veraltet'}[bundle.approval.reason]};
    }
    case 'material': {
      const errors = materialErrors(check).length;
      if (errors > 0) return {state: 'achtung', note: errorNote(errors)};
      const placed = [
        check.audio.length > 0 ? counted(check.audio.length, 'Tonspur', 'Tonspuren') : null,
        check.images.length > 0 ? counted(check.images.length, 'Bild', 'Bilder') : null,
      ].filter((part) => part !== null);
      return placed.length === 0 ? {state: 'leer', note: 'nichts platziert'} : {state: 'bereit', note: placed.join(', ')};
    }
    case 'export': {
      const finals = bundle.outputs.filter((output) => output.kind === 'final').length;
      if (latestFinalFailed(bundle)) return {state: 'achtung', note: 'Prüfung: Fehler'};
      if (finals > 0) return {state: 'bereit', note: counted(finals, 'Export', 'Exporte')};
      const drafts = bundle.outputs.length;
      return {state: 'leer', note: drafts === 0 ? 'noch nichts' : counted(drafts, 'Entwurf', 'Entwürfe')};
    }
  }
}

export function montageStepInfos(bundle: MontageBundle, check: MontageCheck): MontageStepInfo[] {
  return MONTAGE_STEP_IDS.map((id, position) => ({id, number: position + 1, label: LABELS[id], ...statusOf(id, bundle, check), enabled: true}));
}

export interface NextMontageStep {
  step: MontageStepId;
  /** Was dort zu tun ist, als ein Satz. */
  hint: string;
}

/** Der Schritt, bei dem es weitergeht. */
export function nextMontageStep(bundle: MontageBundle, check: MontageCheck): NextMontageStep {
  if (check.clips.length === 0) return {step: 'schnittliste', hint: 'Den ersten Ausschnitt aus einem Clip wählen.'};
  const inList = listErrors(check).length;
  if (inList > 0) {
    return {step: 'schnittliste', hint: `Die Prüfung meldet ${errorNote(inList)} in der Schnittliste. Was nicht stimmt, steht beim betroffenen Ausschnitt.`};
  }
  const inMaterial = materialErrors(check).length;
  if (inMaterial > 0) {
    return {step: 'material', hint: `Die Prüfung meldet ${errorNote(inMaterial)} bei Ton und Bildern. Was nicht stimmt, steht beim betroffenen Eintrag.`};
  }
  const approval = bundle.approval;
  if (!approval.approved) {
    if (approval.reason === 'veraltet') return {step: 'schnittliste', hint: `${approval.message} Die Schnittliste ansehen und neu freigeben.`};
    if (approval.reason === 'geaendert') {
      return {step: 'schnittliste', hint: 'Die Schnittliste wurde seit der Freigabe geändert. Ansehen und neu freigeben.'};
    }
    return {step: 'schnittliste', hint: 'Die Schnittliste in der Vorschau ansehen und dann freigeben.'};
  }
  if (latestFinalFailed(bundle)) {
    return {step: 'export', hint: 'Die Prüfung des fertigen Videos hat einen Fehler gefunden. Die Einzelheiten stehen beim Video.'};
  }
  if (bundle.outputs.some((output) => output.kind === 'final')) return {step: 'export', hint: 'Das fertige Video liegt im Ergebnisordner.'};
  return {step: 'export', hint: 'Die Schnittliste ist freigegeben. Jetzt das fertige Video exportieren.'};
}

/** Der Stand einer Montage in der Übersicht, als eine Zeile. */
export function montageNote(montage: MontageSummary): string {
  if (montage.clips === null) return 'Die Schnittliste lässt sich nicht lesen.';
  if (montage.clips === 0) return 'noch leer';
  const exports = montage.exports > 0 ? `, ${counted(montage.exports, 'Export', 'Exporte')}` : '';
  return `${counted(montage.clips, 'Ausschnitt', 'Ausschnitte')}${exports}`;
}

/** Was unter der Vorschau über das Speichern der Schnittliste steht. */
export function montageSaveText(state: SaveState): string {
  switch (state.status) {
    case 'gespeichert':
      return 'Schnittliste gespeichert';
    case 'offen':
      return 'Änderung wird gleich gespeichert';
    case 'speichert':
      return 'Speichert';
    case 'fehler':
      return `Nicht gespeichert: ${state.error}`;
  }
}

/**
 * Eine Montage steht in der Adresse wie ein Projekt (`#/<montage>/<schritt>`), nur mit ihren eigenen Schritten.
 * Ob eine Kennung eine Montage oder ein Projekt meint, weiß die Oberfläche aus den beiden Listen.
 */
export interface MontageRoute {
  slug: string | null;
  /** null: Die Adresse nennt keinen Schritt einer Montage. */
  step: MontageStepId | null;
}

export function parseMontageRoute(hash: string): MontageRoute {
  const [rawSlug = '', rawStep = ''] = hash.replace(/^#\/?/, '').split('/');
  if (rawSlug === '') return {slug: null, step: null};
  let slug: string;
  try {
    slug = decodeURIComponent(rawSlug);
  } catch {
    return {slug: null, step: null};
  }
  return {slug, step: (MONTAGE_STEP_IDS as readonly string[]).includes(rawStep) ? (rawStep as MontageStepId) : null};
}

export const montageRouteHash = (slug: string, step: MontageStepId): string => `#/${encodeURIComponent(slug)}/${step}`;
