import type {RenderJobResult} from '../shared/api';

/**
 * Was die Oberfläche nach einem Export oder einer nachgeholten Prüfung meldet.
 * Reine Rechenlogik: Aus dem Ergebnis des Auftrags werden die Meldungen, die Ansicht zeigt sie nur an.
 */

export interface Notice {
  /** "ok" verschwindet nach kurzer Zeit, "hinweis" und "fehler" bleiben stehen. */
  kind: 'ok' | 'hinweis' | 'fehler';
  text: string;
}

export function isRenderJobResult(value: unknown): value is RenderJobResult {
  if (typeof value !== 'object' || value === null) return false;
  const result = value as Partial<RenderJobResult>;
  return typeof result.fileName === 'string' && Array.isArray(result.problems) && Array.isArray(result.warnings);
}

const DETAILS = 'Die Einzelheiten stehen beim Video.';

function mainNotice(result: RenderJobResult, quality: 'entwurf' | 'final'): Notice {
  const {fileName, qc} = result;
  if (result.problems.length > 0) {
    return {kind: 'fehler', text: `${fileName} ist entstanden, aber die Prüfung der Datei hat etwas gefunden: ${result.problems.join(' ')}`};
  }
  if (quality === 'entwurf') return {kind: 'ok', text: `${fileName} ist fertig.`};
  if (result.qcError) {
    return {kind: 'hinweis', text: `${fileName} ist fertig, die Qualitätsprüfung lief aber nicht: ${result.qcError} Sie lässt sich beim Video nachholen.`};
  }
  if (!qc) return {kind: 'ok', text: `${fileName} ist fertig. Format, Bildrate, Ton und Länge der Datei stimmen.`};
  if (qc.status === 'fehler') {
    return {kind: 'fehler', text: `${fileName} ist entstanden, aber die Qualitätsprüfung hat etwas gefunden: ${qc.headline} ${DETAILS}`};
  }
  if (qc.status === 'warnung') {
    return {kind: 'hinweis', text: `${fileName} ist fertig. Die Qualitätsprüfung hat dazu einen Hinweis: ${qc.headline} ${DETAILS}`};
  }
  return {kind: 'ok', text: `${fileName} ist fertig und geprüft. ${qc.headline}`};
}

/** Die Meldungen nach einem Export: zuerst das Ergebnis, dann jeder Hinweis des Exports für sich. */
export function renderNotices(result: RenderJobResult, quality: 'entwurf' | 'final'): Notice[] {
  return [mainNotice(result, quality), ...result.warnings.map((text): Notice => ({kind: 'hinweis', text}))];
}

/** Die Meldung nach einer nachgeholten oder wiederholten Qualitätsprüfung. */
export function qcNotices(result: RenderJobResult): Notice[] {
  const {fileName, qc} = result;
  if (!qc) return [];
  if (qc.status === 'ok') return [{kind: 'ok', text: `${fileName} ist geprüft. ${qc.headline}`}];
  return [{kind: qc.status === 'fehler' ? 'fehler' : 'hinweis', text: `${fileName} ist geprüft: ${qc.headline} ${DETAILS}`}];
}
