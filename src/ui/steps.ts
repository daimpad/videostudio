import type {CutPlanInfo, ProjectBundle, ProjectSummary} from '../shared/api';
import {isDefaultEdit} from './editing';
import {counted, duration} from './format';

/**
 * Die fünf Schritte des Ablaufs und ihr Stand. Die Kopfzeile der Oberfläche zeigt sie als zentrale Steuerung:
 * wo das Projekt steht und was als Nächstes zu tun ist.
 */

export const STEP_IDS = ['video', 'transkript', 'schnitt', 'gestaltung', 'export'] as const;
export type StepId = (typeof STEP_IDS)[number];

export interface StepInfo {
  id: StepId;
  number: number;
  label: string;
  /** "leer": noch nichts da. "bereit": erledigt. "achtung": hier wartet etwas auf den Nutzer. */
  state: 'leer' | 'bereit' | 'achtung';
  /** Der Stand in ein, zwei Wörtern. */
  note: string;
  /** Ohne Projekt lässt sich nur der erste Schritt öffnen. */
  enabled: boolean;
}

const LABELS: Record<StepId, string> = {video: 'Video', transkript: 'Transkript', schnitt: 'Schnitt', gestaltung: 'Gestaltung', export: 'Export'};

type Status = Pick<StepInfo, 'state' | 'note'>;

/** Ein Plan ohne einen einzigen Vorschlag: Es gibt nichts zu entscheiden, und ohne Freigabe fehlt dem Video nichts. */
export const nothingToCut = (info: CutPlanInfo) => info.summary.total === 0;

/**
 * Hat die Qualitätsprüfung am neuesten fertigen Video einen Fehler gefunden? Die Ergebnisse stehen nach Alter
 * sortiert im Projektstand, das neueste vorn. Ein älterer Fehler ist mit einem neueren Export erledigt.
 */
function latestFinalFailed(bundle: ProjectBundle): boolean {
  return bundle.outputs.find((output) => output.kind === 'final')?.qc?.status === 'fehler';
}

function statusOf(id: StepId, bundle: ProjectBundle | null): Status {
  if (bundle === null) return {state: 'leer', note: id === 'video' ? 'auswählen' : ''};
  switch (id) {
    case 'video':
      return {state: 'bereit', note: duration(bundle.working.video?.durationSec ?? bundle.working.durationSec)};
    case 'transkript': {
      if (bundle.transcript === null) return {state: 'leer', note: 'fehlt noch'};
      const sentences = counted(bundle.transcript.sentences.length, 'Satz', 'Sätze');
      return {state: 'bereit', note: bundle.corrections.length === 0 ? sentences : `${sentences}, ${bundle.corrections.length} korrigiert`};
    }
    case 'schnitt': {
      const info = bundle.cutPlan;
      if (info === null) return {state: 'leer', note: 'keine Vorschläge'};
      if (info.outdated) return {state: 'achtung', note: 'veraltet'};
      if (info.plan.approval.status === 'freigegeben') return {state: 'bereit', note: 'freigegeben'};
      if (nothingToCut(info)) return {state: 'bereit', note: 'nichts zu schneiden'};
      return {state: 'achtung', note: info.summary.open > 0 ? `${info.summary.open} offen` : 'Freigabe fehlt'};
    }
    case 'gestaltung':
      return {state: 'bereit', note: isDefaultEdit(bundle.edit) ? 'Vorgabe' : 'angepasst'};
    case 'export': {
      const finals = bundle.outputs.filter((output) => output.kind === 'final').length;
      if (latestFinalFailed(bundle)) return {state: 'achtung', note: 'Prüfung: Fehler'};
      if (finals > 0) return {state: 'bereit', note: counted(finals, 'Export', 'Exporte')};
      const drafts = bundle.outputs.length;
      return {state: 'leer', note: drafts === 0 ? 'noch nichts' : counted(drafts, 'Entwurf', 'Entwürfe')};
    }
  }
}

export function stepInfos(bundle: ProjectBundle | null): StepInfo[] {
  return STEP_IDS.map((id, position) => ({
    id,
    number: position + 1,
    label: LABELS[id],
    ...statusOf(id, bundle),
    enabled: bundle !== null || id === 'video',
  }));
}

/** Der Stand eines Projekts in der Projektliste, als eine Zeile. */
export function projectNote(project: ProjectSummary): string {
  if (!project.transcribed) return 'noch nicht transkribiert';
  const exports = project.exports > 0 ? `, ${counted(project.exports, 'Export', 'Exporte')}` : '';
  const plan = project.cutPlan;
  if (plan === null) return `transkribiert, kein Schnittplan${exports}`;
  if (plan.approved) return `Schnitt freigegeben${exports}`;
  if (plan.total === 0) return `transkribiert, nichts zu schneiden${exports}`;
  return `${plan.open > 0 ? `${plan.open} von ${plan.total} Schnittvorschlägen offen` : 'Schnittplan wartet auf Freigabe'}${exports}`;
}

export interface NextStep {
  step: StepId;
  /** Was dort zu tun ist, als ein Satz. */
  hint: string;
}

/** Der Schritt, bei dem es weitergeht. */
export function nextStep(bundle: ProjectBundle | null): NextStep {
  if (bundle === null) return {step: 'video', hint: 'Ein Projekt öffnen oder ein neues Video aufnehmen.'};
  if (bundle.transcript === null) {
    return {step: 'transkript', hint: 'Die Analyse starten: Sie transkribiert das Video und schlägt Schnitte vor.'};
  }
  const info = bundle.cutPlan;
  if (info === null) return {step: 'schnitt', hint: 'Schnitte vorschlagen lassen.'};
  if (info.outdated) {
    return {step: 'schnitt', hint: 'Der Schnittplan passt nicht mehr zum Transkript. Die Schnitte neu vorschlagen lassen.'};
  }
  const approved = info.plan.approval.status === 'freigegeben';
  if (!approved && !nothingToCut(info)) {
    return info.summary.open > 0
      ? {step: 'schnitt', hint: `${counted(info.summary.open, 'Schnittvorschlag', 'Schnittvorschläge')} prüfen, dann den Plan freigeben.`}
      : {step: 'schnitt', hint: 'Alle Vorschläge sind entschieden. Jetzt den Schnittplan freigeben.'};
  }
  if (latestFinalFailed(bundle)) {
    return {step: 'export', hint: 'Die Prüfung des fertigen Videos hat einen Fehler gefunden. Die Einzelheiten stehen beim Video.'};
  }
  if (bundle.outputs.some((output) => output.kind === 'final')) {
    return {step: 'export', hint: 'Das fertige Video liegt im Ergebnisordner.'};
  }
  if (isDefaultEdit(bundle.edit) && bundle.outputs.length === 0) {
    return {step: 'gestaltung', hint: `${approved ? 'Der Schnitt ist freigegeben.' : 'Die Analyse schlägt keine Schnitte vor.'} Jetzt die Gestaltung einstellen.`};
  }
  return {step: 'export', hint: 'Eine Vorschau rendern oder das fertige Video exportieren.'};
}
