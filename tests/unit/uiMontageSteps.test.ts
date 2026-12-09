import {describe, expect, it} from 'vitest';
import type {MontageBundle, MontageSummary, OutputFile, QcSummary} from '../../src/shared/api';
import {defaultEdit} from '../../src/shared/edit';
import {createMontage, montageSchema, type Montage, type MontageApprovalState} from '../../src/shared/montage';
import {buildMontagePreview} from '../../src/ui/montagePreview';
import {
  montageNote,
  montageRouteHash,
  montageSaveText,
  montageStepInfos,
  MONTAGE_STEP_IDS,
  nextMontageStep,
  parseMontageRoute,
  type MontageStepId,
} from '../../src/ui/montageSteps';
import {sampleTranscript} from '../sampleTranscript';
import {FPS, NOW, sampleDesign, sampleWorking} from '../uiFixtures';

// Das Beispiel-Transkript: "Lächerlich." 0 bis 0,4 s, "Wie macht ihr das den?" 1,4 bis 3,4 s, "Du musst runter zählen." 4,4 bis 6,0 s.
const transcript = sampleTranscript();
const NOT_APPROVED: MontageApprovalState = {approved: false, reason: 'offen', message: 'Die Schnittliste von "probe" ist nicht freigegeben.'};
const APPROVED: MontageApprovalState = {approved: true, approvedAt: NOW};

const list = (clips: unknown[], extra: Record<string, unknown> = {}): Montage => montageSchema.parse({...createMontage({id: 'probe', name: 'Probe', now: NOW}), clips, ...extra});
const good = list([{id: 'c01', project: 'clip-a', startSec: 1.3, endSec: 3.6, note: ''}]);
/** Endet bei 2,0 s mitten im Wort "macht" (1,8 bis 2,2 s). */
const inWord = list([{id: 'c01', project: 'clip-a', startSec: 1.3, endSec: 2, note: ''}]);
const withSound = list([{id: 'c01', project: 'clip-a', startSec: 1.3, endSec: 3.6, note: ''}], {
  audio: [{id: 't01', clip: 'c01', offsetSec: 0, file: 'fehlt.mp3'}],
});

const output = (kind: OutputFile['kind'], fileName: string, qc: QcSummary['status'] | null = null): OutputFile => ({
  kind,
  fileName,
  sizeBytes: 1000,
  modifiedAt: NOW,
  url: `/api/montages/probe/files/${kind}/${fileName}`,
  report: null,
  qc: qc === null ? null : {status: qc, headline: 'Gesamtergebnis in einem Satz.', createdAt: NOW, checks: []},
});

const bundle = (montage: Montage, overrides: Partial<MontageBundle> = {}): MontageBundle => ({
  montage,
  fingerprint: 'abc',
  approval: NOT_APPROVED,
  sources: [{project: 'clip-a', exists: true, videoUrl: 'http://127.0.0.1:1/clip-a', working: sampleWorking, sourceFrames: 210, transcript}],
  material: [],
  edit: defaultEdit(),
  design: sampleDesign,
  outputs: [],
  missingAssets: [],
  file: 'C:/studio/projects/probe/montage.json',
  ...overrides,
});

const view = (source: MontageBundle, draft: Montage = source.montage) => ({bundle: source, check: buildMontagePreview(source, draft, [], FPS).check});
const step = (source: MontageBundle, id: MontageStepId, draft?: Montage) => {
  const {check} = view(source, draft);
  return montageStepInfos(source, check).find((info) => info.id === id)!;
};
const next = (source: MontageBundle, draft?: Montage) => nextMontageStep(source, view(source, draft).check);

describe('montageStepInfos', () => {
  it('nennt die drei Schritte einer Montage', () => {
    expect(MONTAGE_STEP_IDS).toEqual(['schnittliste', 'material', 'export']);
    const infos = montageStepInfos(bundle(good), view(bundle(good)).check);
    expect(infos.map((info) => info.label)).toEqual(['Schnittliste', 'Ton und Bilder', 'Export']);
    expect(infos.map((info) => info.number)).toEqual([1, 2, 3]);
    expect(infos.every((info) => info.enabled)).toBe(true);
  });

  it('zeigt an der Schnittliste, ob sie leer, fehlerhaft, freigegeben oder geändert ist', () => {
    expect(step(bundle(list([])), 'schnittliste')).toMatchObject({state: 'leer', note: 'noch leer'});
    expect(step(bundle(good), 'schnittliste')).toMatchObject({state: 'achtung', note: 'Freigabe fehlt'});
    expect(step(bundle(inWord), 'schnittliste')).toMatchObject({state: 'achtung', note: '1 Fehler'});
    expect(step(bundle(good, {approval: APPROVED}), 'schnittliste')).toMatchObject({state: 'bereit', note: 'freigegeben'});
    expect(step(bundle(good, {approval: {approved: false, reason: 'geaendert', message: 'x'}}), 'schnittliste')).toMatchObject({state: 'achtung', note: 'geändert'});
    expect(step(bundle(good, {approval: {approved: false, reason: 'veraltet', message: 'x'}}), 'schnittliste')).toMatchObject({state: 'achtung', note: 'veraltet'});
  });

  it('zählt beim Material, was platziert ist, und meldet dessen Fehler dort', () => {
    expect(step(bundle(good), 'material')).toMatchObject({state: 'leer', note: 'nichts platziert'});
    const placed = bundle(withSound, {material: [{file: 'fehlt.mp3', kind: 'ton', durationSec: 10, picture: null, sizeBytes: 1000, url: 'http://127.0.0.1:1/m'}]});
    expect(step(placed, 'material')).toMatchObject({state: 'bereit', note: '1 Tonspur'});
    // Die Datei der Tonspur liegt nicht im Materialordner.
    expect(step(bundle(withSound), 'material')).toMatchObject({state: 'achtung', note: '1 Fehler'});
    expect(step(bundle(withSound), 'schnittliste')).toMatchObject({state: 'achtung', note: 'Freigabe fehlt'});
  });

  it('zeigt am Export die Ergebnisse', () => {
    expect(step(bundle(good), 'export')).toMatchObject({state: 'leer', note: 'noch nichts'});
    expect(step(bundle(good, {outputs: [output('entwurf', 'probe-entwurf-v001.mp4')]}), 'export')).toMatchObject({state: 'leer', note: '1 Entwurf'});
    expect(step(bundle(good, {outputs: [output('final', 'probe-v002.mp4'), output('final', 'probe-v001.mp4')]}), 'export')).toMatchObject({state: 'bereit', note: '2 Exporte'});
    expect(step(bundle(good, {outputs: [output('final', 'probe-v002.mp4', 'fehler'), output('final', 'probe-v001.mp4', 'ok')]}), 'export')).toMatchObject({
      state: 'achtung',
      note: 'Prüfung: Fehler',
    });
  });

  it('rechnet mit dem Arbeitsstand, nicht mit dem gespeicherten', () => {
    expect(step(bundle(good), 'schnittliste', inWord)).toMatchObject({state: 'achtung', note: '1 Fehler'});
  });
});

describe('nextMontageStep', () => {
  it('führt von der leeren Schnittliste bis zum fertigen Video', () => {
    expect(next(bundle(list([])))).toEqual({step: 'schnittliste', hint: 'Den ersten Ausschnitt aus einem Clip wählen.'});
    expect(next(bundle(inWord))).toMatchObject({step: 'schnittliste', hint: expect.stringContaining('1 Fehler')});
    expect(next(bundle(withSound))).toMatchObject({step: 'material', hint: expect.stringContaining('1 Fehler')});
    expect(next(bundle(good))).toMatchObject({step: 'schnittliste', hint: expect.stringContaining('freigeben')});
    expect(next(bundle(good, {approval: {approved: false, reason: 'geaendert', message: 'x'}}))).toMatchObject({step: 'schnittliste', hint: expect.stringContaining('seit der Freigabe geändert')});
    expect(next(bundle(good, {approval: APPROVED}))).toMatchObject({step: 'export', hint: expect.stringContaining('exportieren')});
    expect(next(bundle(good, {approval: APPROVED, outputs: [output('final', 'probe-v001.mp4', 'ok')]}))).toMatchObject({step: 'export', hint: expect.stringContaining('Ergebnisordner')});
    expect(next(bundle(good, {approval: APPROVED, outputs: [output('final', 'probe-v001.mp4', 'fehler')]}))).toMatchObject({step: 'export', hint: expect.stringContaining('Fehler gefunden')});
  });

  it('nennt bei einer veralteten Freigabe den Grund', () => {
    const outdated = bundle(good, {approval: {approved: false, reason: 'veraltet', message: 'Der Clip clip-a wurde neu transkribiert.'}});
    expect(next(outdated)).toEqual({step: 'schnittliste', hint: 'Der Clip clip-a wurde neu transkribiert. Die Schnittliste ansehen und neu freigeben.'});
  });
});

describe('montageNote', () => {
  const summary = (overrides: Partial<MontageSummary>): MontageSummary => ({id: 'probe', name: 'Probe', createdAt: NOW, clips: 3, exports: 0, problem: null, ...overrides});

  it('fasst den Stand einer Montage für die Übersicht in eine Zeile', () => {
    expect(montageNote(summary({clips: 0}))).toBe('noch leer');
    expect(montageNote(summary({}))).toBe('3 Ausschnitte');
    expect(montageNote(summary({clips: 1, exports: 2}))).toBe('1 Ausschnitt, 2 Exporte');
    expect(montageNote(summary({clips: null, problem: 'kaputt'}))).toBe('Die Schnittliste lässt sich nicht lesen.');
  });
});

describe('Adresse einer Montage', () => {
  it('liest Montage und Schritt aus der Adresse', () => {
    expect(parseMontageRoute('#/probe/material')).toEqual({slug: 'probe', step: 'material'});
    expect(parseMontageRoute('#/probe/export')).toEqual({slug: 'probe', step: 'export'});
    expect(parseMontageRoute('#/probe')).toEqual({slug: 'probe', step: null});
    // Die Schritte eines einzelnen Videos gibt es an einer Montage nicht.
    expect(parseMontageRoute('#/probe/transkript')).toEqual({slug: 'probe', step: null});
    expect(parseMontageRoute('#/')).toEqual({slug: null, step: null});
    expect(parseMontageRoute('#/%E0%A4%A/material')).toEqual({slug: null, step: null});
  });

  it('schreibt sie so, dass sie sich wieder lesen lässt', () => {
    expect(montageRouteHash('probe', 'schnittliste')).toBe('#/probe/schnittliste');
    expect(parseMontageRoute(montageRouteHash('probe', 'export'))).toEqual({slug: 'probe', step: 'export'});
  });
});

describe('montageSaveText', () => {
  it('sagt, ob die Schnittliste gespeichert ist', () => {
    expect(montageSaveText({status: 'gespeichert'})).toBe('Schnittliste gespeichert');
    expect(montageSaveText({status: 'offen'})).toBe('Änderung wird gleich gespeichert');
    expect(montageSaveText({status: 'speichert'})).toBe('Speichert');
    expect(montageSaveText({status: 'fehler', error: 'Die Datei wurde geändert.'})).toBe('Nicht gespeichert: Die Datei wurde geändert.');
  });
});
