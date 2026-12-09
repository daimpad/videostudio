import {describe, expect, it} from 'vitest';
import type {RenderJobResult} from '../../src/shared/api';
import {isRenderJobResult, qcNotices, renderNotices} from '../../src/ui/exportResult';

const result = (change: Partial<RenderJobResult> = {}): RenderJobResult => ({
  fileName: 'demo-v001.mp4',
  verified: true,
  problems: [],
  warnings: [],
  qc: null,
  qcError: null,
  ...change,
});

describe('renderNotices', () => {
  it('meldet einen Entwurf schlicht als fertig', () => {
    expect(renderNotices(result({fileName: 'demo-entwurf-v001.mp4'}), 'entwurf')).toEqual([{kind: 'ok', text: 'demo-entwurf-v001.mp4 ist fertig.'}]);
  });

  it('nennt beim fertigen Video das Ergebnis der Qualitätsprüfung', () => {
    const notices = renderNotices(result({qc: {status: 'ok', headline: 'Alle 7 Prüfungen bestanden.'}}), 'final');
    expect(notices).toEqual([{kind: 'ok', text: 'demo-v001.mp4 ist fertig und geprüft. Alle 7 Prüfungen bestanden.'}]);
  });

  it('macht aus Hinweisen der Qualitätsprüfung einen Hinweis, der stehen bleibt', () => {
    const [notice] = renderNotices(result({qc: {status: 'warnung', headline: '1 Hinweis (Ton), 6 Prüfungen bestanden.'}}), 'final');
    expect(notice.kind).toBe('hinweis');
    expect(notice.text).toBe('demo-v001.mp4 ist fertig. Die Qualitätsprüfung hat dazu einen Hinweis: 1 Hinweis (Ton), 6 Prüfungen bestanden. Die Einzelheiten stehen beim Video.');
  });

  it('macht aus Fehlern der Qualitätsprüfung eine Fehlermeldung', () => {
    const [notice] = renderNotices(result({qc: {status: 'fehler', headline: '1 Fehler (Einblendungen), 6 Prüfungen bestanden.'}}), 'final');
    expect(notice.kind).toBe('fehler');
    expect(notice.text).toBe(
      'demo-v001.mp4 ist entstanden, aber die Qualitätsprüfung hat etwas gefunden: 1 Fehler (Einblendungen), 6 Prüfungen bestanden. Die Einzelheiten stehen beim Video.',
    );
  });

  it('sagt, wenn die Qualitätsprüfung nicht lief, und dass sie sich nachholen lässt', () => {
    const [notice] = renderNotices(result({qcError: 'Die Arbeitskopie fehlt.'}), 'final');
    expect(notice.kind).toBe('hinweis');
    expect(notice.text).toBe('demo-v001.mp4 ist fertig, die Qualitätsprüfung lief aber nicht: Die Arbeitskopie fehlt. Sie lässt sich beim Video nachholen.');
  });

  it('meldet ein fertiges Video ohne Qualitätsprüfung mit dem, was geprüft wurde', () => {
    expect(renderNotices(result(), 'final')).toEqual([{kind: 'ok', text: 'demo-v001.mp4 ist fertig. Format, Bildrate, Ton und Länge der Datei stimmen.'}]);
  });

  it('stellt Abweichungen der Datei vom Zielformat vor alles andere', () => {
    const notices = renderNotices(result({verified: false, problems: ['Die Bildrate ist nicht konstant.'], qc: {status: 'ok', headline: 'Alle 7 Prüfungen bestanden.'}}), 'final');
    expect(notices).toEqual([{kind: 'fehler', text: 'demo-v001.mp4 ist entstanden, aber die Prüfung der Datei hat etwas gefunden: Die Bildrate ist nicht konstant.'}]);
  });

  it('reicht die Hinweise des Exports einzeln weiter', () => {
    const notices = renderNotices(result({warnings: ['Der Ton ist still.', 'Ein Bild wurde wiederholt.']}), 'entwurf');
    expect(notices.slice(1)).toEqual([
      {kind: 'hinweis', text: 'Der Ton ist still.'},
      {kind: 'hinweis', text: 'Ein Bild wurde wiederholt.'},
    ]);
  });
});

describe('qcNotices', () => {
  it('meldet das Ergebnis einer nachgeholten Prüfung', () => {
    expect(qcNotices(result({qc: {status: 'ok', headline: 'Alle 7 Prüfungen bestanden.'}}))).toEqual([{kind: 'ok', text: 'demo-v001.mp4 ist geprüft. Alle 7 Prüfungen bestanden.'}]);
    expect(qcNotices(result({qc: {status: 'warnung', headline: '1 Hinweis (Ton).'}}))[0]).toEqual({
      kind: 'hinweis',
      text: 'demo-v001.mp4 ist geprüft: 1 Hinweis (Ton). Die Einzelheiten stehen beim Video.',
    });
    expect(qcNotices(result({qc: {status: 'fehler', headline: '1 Fehler (Ton).'}}))[0]).toEqual({
      kind: 'fehler',
      text: 'demo-v001.mp4 ist geprüft: 1 Fehler (Ton). Die Einzelheiten stehen beim Video.',
    });
  });
});

describe('isRenderJobResult', () => {
  it('erkennt das Ergebnis eines Export-Auftrags', () => {
    expect(isRenderJobResult(result())).toBe(true);
    expect(isRenderJobResult({fileName: 'x.mp4'})).toBe(false);
    expect(isRenderJobResult(null)).toBe(false);
    expect(isRenderJobResult('fertig')).toBe(false);
  });
});
