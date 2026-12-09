import {describe, expect, it} from 'vitest';
import {approvePlan, decideProposals} from '../../src/shared/cutplan';
import {defaultEdit} from '../../src/shared/edit';
import {REVIEW_LABEL} from '../../src/shared/renderProps';
import {buildPreview, defaultPreviewMode, modeAfterApprovalChange, previewModes} from '../../src/ui/preview';
import {sampleTranscript} from '../sampleTranscript';
import {FPS, NOW, pauseDraft, planInfo, sampleBundle, samplePlan, sentenceDraft} from '../uiFixtures';

const transcript = sampleTranscript();
const edit = defaultEdit();
const openPlan = samplePlan(transcript);
/** Pause entfernt, das Füllwort behalten, der letzte Satz entfernt. */
const decided = decideProposals(decideProposals(openPlan, ['s01', 's03'], 'entfernt', NOW), ['s02'], 'behalten', NOW);
const approved = approvePlan(decided, NOW);

const bundleWith = (plan: typeof openPlan | null, usedTranscript = transcript) =>
  sampleBundle({transcript: usedTranscript, cutPlan: plan === null ? null : planInfo(plan, usedTranscript)});

describe('buildPreview', () => {
  it('zeigt ohne Schnitte das ganze Video', () => {
    const preview = buildPreview(bundleWith(openPlan), edit, 'ohne', FPS);
    expect(preview.mode).toBe('ohne');
    expect(preview.notice).toBeNull();
    expect(preview.timeline.cuts).toEqual([]);
    expect(preview.props.durationInFrames).toBe(180);
    expect(preview.props.review).toBeNull();
    expect(preview.props.videoSrc).toBe(bundleWith(openPlan).videoUrl);
  });

  it('wendet in der Schnittvorschau alle nicht abgelehnten Vorschläge an und kennzeichnet das Bild', () => {
    const preview = buildPreview(bundleWith(openPlan), edit, 'vorschau', FPS);
    expect(preview.mode).toBe('vorschau');
    expect(preview.timeline.cuts.map((cut) => cut.ids)).toEqual([['s01'], ['s02'], ['s03']]);
    expect(preview.props.review?.label).toBe(REVIEW_LABEL);
    // 0,6 s + 0,4 s + 1,8 s entfallen.
    expect(preview.props.durationInFrames).toBe(180 - 18 - 12 - 54);
  });

  it('lässt abgelehnte Vorschläge in der Schnittvorschau stehen', () => {
    const preview = buildPreview(bundleWith(decided), edit, 'vorschau', FPS);
    expect(preview.timeline.cuts.map((cut) => cut.ids)).toEqual([['s01'], ['s03']]);
  });

  it('zeigt ohne Freigabe das ungeschnittene Video und sagt warum', () => {
    const preview = buildPreview(bundleWith(decided), edit, 'freigegeben', FPS);
    expect(preview.mode).toBe('ohne');
    expect(preview.timeline.cuts).toEqual([]);
    expect(preview.notice).toContain('nicht freigegeben');
  });

  it('wendet nach der Freigabe genau die entfernten Vorschläge an, ohne Kennzeichnung', () => {
    const preview = buildPreview(bundleWith(approved), edit, 'freigegeben', FPS);
    expect(preview.mode).toBe('freigegeben');
    expect(preview.notice).toBeNull();
    expect(preview.timeline.cuts.map((cut) => cut.ids)).toEqual([['s01'], ['s03']]);
    expect(preview.props.review).toBeNull();
  });

  it('zeigt ohne Schnittplan das ungeschnittene Video und nennt den nächsten Schritt', () => {
    const preview = buildPreview(bundleWith(null), edit, 'vorschau', FPS);
    expect(preview.mode).toBe('ohne');
    expect(preview.timeline.cuts).toEqual([]);
    expect(preview.notice).toContain('noch keinen Schnittplan');
  });

  it('wendet einen veralteten Schnittplan nicht an', () => {
    const newer = sampleTranscript({createdAt: '2026-12-08T10:00:00+00:00'});
    const preview = buildPreview(bundleWith(approved, newer), edit, 'freigegeben', FPS);
    expect(preview.mode).toBe('ohne');
    expect(preview.timeline.cuts).toEqual([]);
    expect(preview.notice).toContain('veraltet');
  });

  it('zeigt das ungeschnittene Video, wenn die Schnitte alles entfernen würden', () => {
    const everything = samplePlan(transcript, [{...sentenceDraft, startSec: 0, endSec: 6}]);
    const preview = buildPreview(bundleWith(everything), edit, 'vorschau', FPS);
    expect(preview.mode).toBe('ohne');
    expect(preview.timeline.cuts).toEqual([]);
    expect(preview.notice).toContain('das ganze Video entfernen');
  });

  it('reicht die Hinweise der Berechnung weiter', () => {
    const preview = buildPreview(sampleBundle({transcript: null}), edit, 'ohne', FPS);
    expect(preview.warnings).toEqual(['Keine Untertitel: Das Projekt ist noch nicht transkribiert.']);
  });

  it('übernimmt Änderungen an der Gestaltung sofort', () => {
    const changed = {...edit, designOverrides: {captions: {fontSize: 90}}, logo: {enabled: false}};
    const preview = buildPreview(bundleWith(null), changed, 'ohne', FPS);
    expect(preview.props.design.captions.fontSize).toBe(90);
    expect(preview.props.logoFile).toBeNull();
  });
});

describe('defaultPreviewMode', () => {
  it('zeigt einen freigegebenen Schnitt von selbst', () => {
    expect(defaultPreviewMode(planInfo(approved, transcript))).toBe('freigegeben');
  });

  it('bleibt sonst beim ungeschnittenen Video', () => {
    expect(defaultPreviewMode(null)).toBe('ohne');
    expect(defaultPreviewMode(planInfo(decided, transcript))).toBe('ohne');
  });

  it('traut einem veralteten Plan nicht, auch wenn er freigegeben war', () => {
    const newer = sampleTranscript({createdAt: '2026-12-08T10:00:00+00:00'});
    expect(defaultPreviewMode(planInfo(approved, newer))).toBe('ohne');
  });
});

describe('previewModes', () => {
  const byMode = (info: Parameters<typeof previewModes>[0]) => Object.fromEntries(previewModes(info).map((entry) => [entry.mode, entry.enabled]));

  it('bietet ohne Schnittplan nur das ungeschnittene Video an', () => {
    expect(byMode(null)).toEqual({ohne: true, vorschau: false, freigegeben: false});
  });

  it('bietet mit offenem Plan die geplanten Schnitte an', () => {
    expect(byMode(planInfo(openPlan, transcript))).toEqual({ohne: true, vorschau: true, freigegeben: false});
  });

  it('bietet nach der Freigabe auch den freigegebenen Schnitt an', () => {
    expect(byMode(planInfo(approved, transcript))).toEqual({ohne: true, vorschau: true, freigegeben: true});
  });

  it('bietet bei einem Plan ohne Vorschläge keine geplanten Schnitte an', () => {
    expect(byMode(planInfo(samplePlan(transcript, []), transcript)).vorschau).toBe(false);
  });

  it('nennt zu jeder gesperrten Ansicht den Grund', () => {
    const locked = previewModes(planInfo(samplePlan(transcript, [pauseDraft]), transcript)).filter((entry) => !entry.enabled);
    expect(locked.map((entry) => entry.mode)).toEqual(['freigegeben']);
    expect(locked[0].hint).toContain('freigegeben');
  });
});

describe('modeAfterApprovalChange', () => {
  it('zeigt nach der Freigabe den freigegebenen Schnitt, egal welche Ansicht vorher lief', () => {
    const info = planInfo(approved, transcript);
    expect(modeAfterApprovalChange('ohne', info)).toBe('freigegeben');
    expect(modeAfterApprovalChange('vorschau', info)).toBe('freigegeben');
  });

  it('zeigt nach dem Wegfall der Freigabe wieder die geplanten Schnitte', () => {
    expect(modeAfterApprovalChange('freigegeben', planInfo(decided, transcript))).toBe('vorschau');
  });

  it('lässt nach dem Wegfall der Freigabe eine andere Ansicht stehen', () => {
    expect(modeAfterApprovalChange('ohne', planInfo(decided, transcript))).toBe('ohne');
  });

  it('fällt auf das ungeschnittene Video zurück, wenn es keine geplanten Schnitte gibt', () => {
    expect(modeAfterApprovalChange('freigegeben', planInfo(samplePlan(transcript, []), transcript))).toBe('ohne');
    expect(modeAfterApprovalChange('freigegeben', null)).toBe('ohne');
  });
});
