import type {CutPlanInfo, ProjectBundle} from '../shared/api';
import {resolveCuts, type CutMode, type ResolvedCuts} from '../shared/cutplan';
import type {Edit} from '../shared/edit';
import {buildRenderProps, type RenderPropsResult} from '../shared/renderProps';

/**
 * Was die Vorschau zeigt. Sie rechnet mit denselben Funktionen wie der Export (resolveCuts, buildRenderProps),
 * nur nicht streng: Wo ein Export abbricht, zeigt die Vorschau das ungeschnittene Video und sagt warum.
 */

export interface Preview extends Pick<RenderPropsResult, 'props' | 'warnings' | 'timeline'> {
  /** Was tatsächlich zu sehen ist. Weicht von der gewünschten Ansicht ab, wenn die nicht möglich ist. */
  mode: CutMode;
  /** Warum etwas anderes zu sehen ist als gewünscht. */
  notice: string | null;
}

type PreviewSource = Pick<ProjectBundle, 'working' | 'transcript' | 'design' | 'cutPlan' | 'videoUrl'>;

const UNCUT: ResolvedCuts = {mode: 'ohne', cuts: [], review: false, notice: null};

function cutsFor(cutPlan: CutPlanInfo | null, mode: CutMode): ResolvedCuts {
  if (mode === 'ohne') return UNCUT;
  if (cutPlan === null) {
    return {...UNCUT, notice: 'Es gibt noch keinen Schnittplan. Gezeigt wird das ungeschnittene Video.'};
  }
  if (cutPlan.outdated) {
    return {...UNCUT, notice: 'Der Schnittplan ist veraltet, weil neu transkribiert wurde. Gezeigt wird das ungeschnittene Video.'};
  }
  return resolveCuts(cutPlan.plan, mode, {strict: false});
}

export function buildPreview(source: PreviewSource, edit: Edit, mode: CutMode, fps: number): Preview {
  const input = {working: source.working, transcript: source.transcript, design: source.design, edit, videoSrc: source.videoUrl, fps};
  const cuts = cutsFor(source.cutPlan, mode);
  try {
    const {props, warnings, timeline} = buildRenderProps({...input, cuts});
    return {props, warnings, timeline, mode: cuts.mode, notice: cuts.notice};
  } catch (error) {
    if (cuts.cuts.length === 0) throw error;
    // Die Schnitte selbst sind das Problem, etwa weil sie zusammen das ganze Video entfernen würden.
    const {props, warnings, timeline} = buildRenderProps(input);
    const reason = error instanceof Error ? error.message : String(error);
    return {props, warnings, timeline, mode: 'ohne', notice: `${reason} Gezeigt wird das ungeschnittene Video.`};
  }
}

/** Die Ansicht, mit der ein Projekt öffnet: ein freigegebener Schnitt, sonst das ungeschnittene Video. */
export function defaultPreviewMode(cutPlan: CutPlanInfo | null): CutMode {
  return cutPlan !== null && !cutPlan.outdated && cutPlan.plan.approval.status === 'freigegeben' ? 'freigegeben' : 'ohne';
}

/**
 * Die Ansicht, nachdem die Freigabe erteilt wurde oder weggefallen ist. Mit der Freigabe zeigt die Vorschau, was freigegeben wurde.
 * Fällt sie weg, zeigt eine Vorschau des freigegebenen Schnitts wieder die geplanten Schnitte.
 */
export function modeAfterApprovalChange(current: CutMode, cutPlan: CutPlanInfo | null): CutMode {
  if (defaultPreviewMode(cutPlan) === 'freigegeben') return 'freigegeben';
  if (current !== 'freigegeben') return current;
  return previewModes(cutPlan).some((option) => option.mode === 'vorschau' && option.enabled) ? 'vorschau' : 'ohne';
}

export interface PreviewModeOption {
  mode: CutMode;
  label: string;
  enabled: boolean;
  /** Was die Ansicht zeigt, oder warum sie gerade nicht geht. */
  hint: string;
}

export function previewModes(cutPlan: CutPlanInfo | null): PreviewModeOption[] {
  const usable = cutPlan !== null && !cutPlan.outdated;
  const missing = cutPlan === null ? 'Es gibt noch keinen Schnittplan.' : 'Der Schnittplan ist veraltet.';
  const hasProposals = usable && cutPlan.plan.proposals.length > 0;
  const approved = usable && cutPlan.plan.approval.status === 'freigegeben';
  return [
    {mode: 'ohne', label: 'Ungeschnitten', enabled: true, hint: 'Das ganze Video, ohne Schnitte.'},
    {
      mode: 'vorschau',
      label: 'Geplante Schnitte',
      enabled: hasProposals,
      hint: hasProposals
        ? 'Alle Vorschläge, die nicht abgelehnt sind. Das Bild ist als Schnittvorschau gekennzeichnet.'
        : usable
          ? 'Der Schnittplan enthält keine Vorschläge.'
          : missing,
    },
    {
      mode: 'freigegeben',
      label: 'Freigegeben',
      enabled: approved,
      hint: approved ? 'So wird das fertige Video geschnitten.' : usable ? 'Der Schnittplan ist noch nicht freigegeben.' : missing,
    },
  ];
}
