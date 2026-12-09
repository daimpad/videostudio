import {describe, expect, it} from 'vitest';
import type {OutputFile, ProjectBundle, ProjectSummary, QcSummary} from '../../src/shared/api';
import {approvePlan, decideProposals} from '../../src/shared/cutplan';
import {defaultEdit} from '../../src/shared/edit';
import {nextStep, projectNote, stepInfos, STEP_IDS, type StepId} from '../../src/ui/steps';
import {sampleTranscript} from '../sampleTranscript';
import {NOW, pauseDraft, planInfo, sampleBundle, samplePlan} from '../uiFixtures';

const transcript = sampleTranscript();
const openPlan = samplePlan(transcript);
const decided = decideProposals(openPlan, 'alle', 'entfernt', NOW);
const approved = approvePlan(decided, NOW);
/** Die Regeln haben nichts gefunden: ein Plan ohne einen einzigen Vorschlag. */
const emptyPlan = samplePlan(transcript, []);

const output = (kind: OutputFile['kind'], fileName: string): OutputFile => ({kind, fileName, sizeBytes: 1000, modifiedAt: NOW, url: `/api/x/${fileName}`, report: null, qc: null});

/** Ein fertiges Video mit dem Ergebnis seiner Qualitätsprüfung. */
const checked = (fileName: string, status: QcSummary['status']): OutputFile => ({
  ...output('final', fileName),
  qc: {status, headline: 'Gesamtergebnis in einem Satz.', createdAt: NOW, checks: []},
});

const step = (bundle: ProjectBundle | null, id: StepId) => stepInfos(bundle).find((info) => info.id === id)!;

describe('stepInfos', () => {
  it('nennt die fünf Schritte in der Reihenfolge des Ablaufs', () => {
    expect(STEP_IDS).toEqual(['video', 'transkript', 'schnitt', 'gestaltung', 'export']);
    expect(stepInfos(null).map((info) => info.label)).toEqual(['Video', 'Transkript', 'Schnitt', 'Gestaltung', 'Export']);
    expect(stepInfos(null).map((info) => info.number)).toEqual([1, 2, 3, 4, 5]);
  });

  it('lässt ohne Projekt nur den ersten Schritt zu', () => {
    const infos = stepInfos(null);
    expect(infos.map((info) => info.enabled)).toEqual([true, false, false, false, false]);
    expect(infos.every((info) => info.state === 'leer')).toBe(true);
  });

  it('zeigt am Video seine Länge', () => {
    expect(step(sampleBundle(), 'video')).toMatchObject({state: 'bereit', note: '6,0 s', enabled: true});
  });

  it('zeigt am Transkript, ob es fehlt, und sonst die Zahl der Sätze', () => {
    expect(step(sampleBundle({transcript: null}), 'transkript')).toMatchObject({state: 'leer', note: 'fehlt noch'});
    expect(step(sampleBundle(), 'transkript')).toMatchObject({state: 'bereit', note: '3 Sätze'});
  });

  it('nennt Textkorrekturen am Transkript', () => {
    const corrected = sampleBundle({corrections: [{sentenceId: 1, text: 'Lächerlich!', original: 'Lächerlich.', correctedAt: NOW}]});
    expect(step(corrected, 'transkript').note).toBe('3 Sätze, 1 korrigiert');
  });

  it('zeigt am Schnitt, was noch zu tun ist', () => {
    expect(step(sampleBundle(), 'schnitt')).toMatchObject({state: 'leer', note: 'keine Vorschläge'});
    expect(step(sampleBundle({cutPlan: planInfo(openPlan, transcript)}), 'schnitt')).toMatchObject({state: 'achtung', note: '3 offen'});
    expect(step(sampleBundle({cutPlan: planInfo(decided, transcript)}), 'schnitt')).toMatchObject({state: 'achtung', note: 'Freigabe fehlt'});
    expect(step(sampleBundle({cutPlan: planInfo(approved, transcript)}), 'schnitt')).toMatchObject({state: 'bereit', note: 'freigegeben'});
  });

  it('warnt vor einem veralteten Schnittplan, auch wenn er freigegeben war', () => {
    const newer = sampleTranscript({createdAt: '2026-12-08T10:00:00+00:00'});
    const bundle = sampleBundle({transcript: newer, cutPlan: planInfo(approved, newer)});
    expect(step(bundle, 'schnitt')).toMatchObject({state: 'achtung', note: 'veraltet'});
  });

  it('verlangt für einen Plan ohne Vorschläge keine Freigabe', () => {
    expect(step(sampleBundle({cutPlan: planInfo(emptyPlan, transcript)}), 'schnitt')).toMatchObject({state: 'bereit', note: 'nichts zu schneiden'});
    expect(step(sampleBundle({cutPlan: planInfo(approvePlan(emptyPlan, NOW), transcript)}), 'schnitt')).toMatchObject({state: 'bereit', note: 'freigegeben'});
  });

  it('zeigt an der Gestaltung, ob das Video von der Vorgabe abweicht', () => {
    expect(step(sampleBundle(), 'gestaltung')).toMatchObject({state: 'bereit', note: 'Vorgabe'});
    const changed = sampleBundle({edit: {...defaultEdit(), designOverrides: {captions: {fontSize: 90}}}});
    expect(step(changed, 'gestaltung').note).toBe('angepasst');
    const framed = sampleBundle({edit: {...defaultEdit(), framing: {scale: 1.2, focusX: 0.5, focusY: 0.4, zooms: []}}});
    expect(step(framed, 'gestaltung').note).toBe('angepasst');
  });

  it('zählt am Export die fertigen Videos, Entwürfe nur ersatzweise', () => {
    expect(step(sampleBundle(), 'export')).toMatchObject({state: 'leer', note: 'noch nichts'});
    expect(step(sampleBundle({outputs: [output('entwurf', 'a.mp4')]}), 'export')).toMatchObject({state: 'leer', note: '1 Entwurf'});
    expect(step(sampleBundle({outputs: [output('entwurf', 'a.mp4'), output('schnittvorschau', 'b.mp4')]}), 'export').note).toBe('2 Entwürfe');
    expect(step(sampleBundle({outputs: [output('final', 'c.mp4'), output('entwurf', 'a.mp4')]}), 'export')).toMatchObject({state: 'bereit', note: '1 Export'});
    expect(step(sampleBundle({outputs: [output('final', 'c.mp4'), output('final', 'd.mp4')]}), 'export').note).toBe('2 Exporte');
  });

  it('warnt am Export, wenn die Prüfung des neuesten fertigen Videos einen Fehler gefunden hat', () => {
    // Die Liste ist nach Alter sortiert, das neueste Video steht vorn.
    const failed = checked('d.mp4', 'fehler');
    const passed = checked('c.mp4', 'ok');
    expect(step(sampleBundle({outputs: [failed, passed]}), 'export')).toMatchObject({state: 'achtung', note: 'Prüfung: Fehler'});
    expect(step(sampleBundle({outputs: [output('entwurf', 'a.mp4'), failed]}), 'export')).toMatchObject({state: 'achtung', note: 'Prüfung: Fehler'});
  });

  it('lässt einen alten Prüffehler ruhen, sobald ein neueres fertiges Video ihn nicht mehr hat', () => {
    const failed = checked('c.mp4', 'fehler');
    expect(step(sampleBundle({outputs: [checked('d.mp4', 'ok'), failed]}), 'export')).toMatchObject({state: 'bereit', note: '2 Exporte'});
    expect(step(sampleBundle({outputs: [checked('d.mp4', 'warnung'), failed]}), 'export')).toMatchObject({state: 'bereit', note: '2 Exporte'});
    expect(step(sampleBundle({outputs: [output('final', 'd.mp4'), failed]}), 'export')).toMatchObject({state: 'bereit', note: '2 Exporte'});
  });
});

describe('projectNote', () => {
  const summary = (overrides: Partial<ProjectSummary>): ProjectSummary => ({
    id: 'beispiel',
    name: 'Beispiel',
    createdAt: NOW,
    sourceFileName: 'beispiel.mp4',
    durationSec: 6,
    transcribed: true,
    cutPlan: null,
    exports: 0,
    ...overrides,
  });

  it('nennt in der Projektliste, wie weit ein Projekt ist', () => {
    expect(projectNote(summary({transcribed: false}))).toBe('noch nicht transkribiert');
    expect(projectNote(summary({}))).toBe('transkribiert, kein Schnittplan');
    expect(projectNote(summary({cutPlan: {approved: false, open: 2, total: 5}}))).toBe('2 von 5 Schnittvorschlägen offen');
    expect(projectNote(summary({cutPlan: {approved: false, open: 0, total: 5}}))).toBe('Schnittplan wartet auf Freigabe');
    expect(projectNote(summary({cutPlan: {approved: true, open: 0, total: 5}}))).toBe('Schnitt freigegeben');
  });

  it('verlangt für einen Plan ohne Vorschläge keine Freigabe', () => {
    expect(projectNote(summary({cutPlan: {approved: false, open: 0, total: 0}}))).toBe('transkribiert, nichts zu schneiden');
  });

  it('zählt die fertigen Exporte dazu, auch ohne freigegebenen Schnitt', () => {
    expect(projectNote(summary({cutPlan: {approved: true, open: 0, total: 5}, exports: 1}))).toBe('Schnitt freigegeben, 1 Export');
    expect(projectNote(summary({cutPlan: {approved: false, open: 0, total: 5}, exports: 2}))).toBe('Schnittplan wartet auf Freigabe, 2 Exporte');
    expect(projectNote(summary({cutPlan: {approved: false, open: 0, total: 0}, exports: 1}))).toBe('transkribiert, nichts zu schneiden, 1 Export');
  });
});

describe('nextStep', () => {
  it('beginnt mit der Auswahl eines Videos', () => {
    expect(nextStep(null).step).toBe('video');
  });

  it('verlangt nach dem Import die Analyse', () => {
    const next = nextStep(sampleBundle({transcript: null}));
    expect(next.step).toBe('transkript');
    expect(next.hint).toContain('Analyse');
  });

  it('führt zum Schnitt, solange kein freigegebener Plan vorliegt', () => {
    expect(nextStep(sampleBundle()).step).toBe('schnitt');
    expect(nextStep(sampleBundle({cutPlan: planInfo(openPlan, transcript)})).step).toBe('schnitt');
    expect(nextStep(sampleBundle({cutPlan: planInfo(decided, transcript)})).hint).toContain('freigeben');
  });

  it('führt bei einem veralteten Plan zurück zum Schnitt', () => {
    const newer = sampleTranscript({createdAt: '2026-12-08T10:00:00+00:00'});
    const next = nextStep(sampleBundle({transcript: newer, cutPlan: planInfo(approved, newer)}));
    expect(next.step).toBe('schnitt');
    expect(next.hint).toContain('neu');
  });

  it('führt nach der Freigabe zur Gestaltung', () => {
    expect(nextStep(sampleBundle({cutPlan: planInfo(approved, transcript)})).step).toBe('gestaltung');
  });

  it('hält sich bei einem Plan ohne Vorschläge nicht mit dem Schnitt auf', () => {
    const plan = planInfo(emptyPlan, transcript);
    const next = nextStep(sampleBundle({cutPlan: plan}));
    expect(next.step).toBe('gestaltung');
    expect(next.hint).toContain('keine Schnitte');
    expect(next.hint).not.toContain('freigegeben');
    expect(nextStep(sampleBundle({cutPlan: plan, outputs: [output('entwurf', 'a.mp4')]})).step).toBe('export');
    expect(nextStep(sampleBundle({cutPlan: plan, outputs: [output('final', 'c.mp4')]})).hint).toContain('Ergebnisordner');
  });

  it('führt zurück zum Schnitt, sobald ein eigener Schnitt im Plan steht', () => {
    const withOwnCut = samplePlan(transcript, [{...pauseDraft, kind: 'manuell', source: 'nutzer'}]);
    expect(nextStep(sampleBundle({cutPlan: planInfo(withOwnCut, transcript)})).step).toBe('schnitt');
  });

  it('führt zum Export, sobald die Gestaltung angefasst oder schon etwas gerendert wurde', () => {
    const plan = planInfo(approved, transcript);
    const designed = sampleBundle({cutPlan: plan, edit: {...defaultEdit(), logo: {enabled: false}}});
    expect(nextStep(designed).step).toBe('export');
    expect(nextStep(sampleBundle({cutPlan: plan, outputs: [output('entwurf', 'a.mp4')]})).step).toBe('export');
  });

  it('bleibt nach dem fertigen Export beim Export und nennt den Ergebnisordner', () => {
    const next = nextStep(sampleBundle({cutPlan: planInfo(approved, transcript), outputs: [output('final', 'c.mp4')]}));
    expect(next.step).toBe('export');
    expect(next.hint).toContain('Ergebnisordner');
  });

  it('weist nach dem Export auf einen Fehler aus der Qualitätsprüfung hin, statt das Video als fertig zu melden', () => {
    const plan = planInfo(approved, transcript);
    const next = nextStep(sampleBundle({cutPlan: plan, outputs: [checked('d.mp4', 'fehler'), checked('c.mp4', 'ok')]}));
    expect(next).toEqual({step: 'export', hint: 'Die Prüfung des fertigen Videos hat einen Fehler gefunden. Die Einzelheiten stehen beim Video.'});
    expect(nextStep(sampleBundle({cutPlan: plan, outputs: [checked('d.mp4', 'ok'), checked('c.mp4', 'fehler')]})).hint).toContain('Ergebnisordner');
  });
});
