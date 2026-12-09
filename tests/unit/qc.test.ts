import {describe, expect, it} from 'vitest';
import {overallStatus, qcHeadline, qcLines, qcReportSchema, type QcCheck, type QcReport} from '../../src/shared/qc';

const check = (id: QcCheck['id'], status: QcCheck['status'], label: string = id): QcCheck => ({id, label, status, summary: '', findings: [], values: {}});

const report = (checks: QcCheck[]): QcReport => ({
  version: 1,
  project: 'demo',
  exportFile: 'demo-v001.mp4',
  exportVersion: 1,
  createdAt: '2026-12-08T08:00:00.000Z',
  durationMs: 1200,
  status: overallStatus(checks),
  checks,
});

describe('overallStatus', () => {
  it('ist in Ordnung, wenn jede Prüfung bestanden oder übersprungen ist', () => {
    expect(overallStatus([check('format', 'ok'), check('untertitel', 'uebersprungen')])).toBe('ok');
  });

  it('richtet sich nach dem schwersten Befund', () => {
    expect(overallStatus([check('format', 'ok'), check('ton', 'warnung')])).toBe('warnung');
    expect(overallStatus([check('format', 'fehler'), check('ton', 'warnung')])).toBe('fehler');
  });
});

describe('qcHeadline', () => {
  it('nennt die Zahl der bestandenen Prüfungen', () => {
    expect(qcHeadline(report([check('format', 'ok'), check('ton', 'ok')]))).toBe('Alle 2 Prüfungen bestanden.');
  });

  it('zählt übersprungene Prüfungen nicht als bestanden', () => {
    expect(qcHeadline(report([check('format', 'ok'), check('untertitel', 'uebersprungen', 'Untertitel')]))).toBe(
      '1 Prüfung bestanden, 1 übersprungen (Untertitel).',
    );
  });

  it('nennt Fehler und Hinweise beim Namen', () => {
    const headline = qcHeadline(report([check('format', 'ok'), check('ton', 'fehler', 'Ton'), check('bildfehler', 'warnung', 'Bildfehler')]));
    expect(headline).toBe('1 Fehler (Ton), 1 Hinweis (Bildfehler), 1 Prüfung bestanden.');
  });

  it('setzt die Mehrzahl richtig', () => {
    const headline = qcHeadline(report([check('ton', 'warnung', 'Ton'), check('bildfehler', 'warnung', 'Bildfehler')]));
    expect(headline).toBe('2 Hinweise (Ton, Bildfehler).');
  });
});

describe('qcLines', () => {
  it('schreibt den Bericht als Text: je Prüfung eine Zeile, Befunde eingerückt darunter', () => {
    const lines = qcLines(
      report([
        {...check('format', 'ok', 'Dateiformat'), summary: 'MP4 mit H.264 und AAC.'},
        {...check('ton', 'fehler', 'Ton'), summary: 'Spitze −0,8 dBTP (Grenze −1).', findings: ['Der Spitzenpegel liegt über der Grenze.']},
        {...check('bildfehler', 'warnung', 'Schwarzbild und Standbild'), summary: 'Ein ruhiger Abschnitt.'},
        {...check('untertitel', 'uebersprungen', 'Untertitel'), summary: 'Die Prüfung ist abgeschaltet.'},
      ]),
    );
    expect(lines).toEqual([
      'Qualitätsprüfung von demo-v001.mp4: 1 Fehler (Ton), 1 Hinweis (Schwarzbild und Standbild), 1 Prüfung bestanden, 1 übersprungen (Untertitel).',
      '  [ok]      Dateiformat: MP4 mit H.264 und AAC.',
      '  [FEHLER]  Ton: Spitze −0,8 dBTP (Grenze −1).',
      '              - Der Spitzenpegel liegt über der Grenze.',
      '  [Hinweis] Schwarzbild und Standbild: Ein ruhiger Abschnitt.',
      '  [--]      Untertitel: Die Prüfung ist abgeschaltet.',
    ]);
  });
});

describe('qcReportSchema', () => {
  it('nimmt einen vollständigen Bericht an', () => {
    expect(qcReportSchema.safeParse(report([check('format', 'ok')])).success).toBe(true);
  });

  it('lehnt eine unbekannte Prüfung ab', () => {
    const broken = {...report([]), checks: [{...check('format', 'ok'), id: 'geschmack'}]};
    expect(qcReportSchema.safeParse(broken).success).toBe(false);
  });
});
