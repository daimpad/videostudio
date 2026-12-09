import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {fileQcReportPath} from '../../src/services/qc/fileQc';

const root = path.resolve('studio wurzel');

describe('fileQcReportPath', () => {
  it('legt den Bericht zu einem Video aus output/<name>/ nach analysis/<name>/', () => {
    const file = path.join(root, 'output', 'brueckenvideo', 'brueckenvideo-v001.mp4');
    expect(fileQcReportPath(root, file)).toBe(path.join(root, 'analysis', 'brueckenvideo', 'brueckenvideo-v001.dateipruefung.json'));
  });

  it('legt den Bericht zu jeder anderen Datei in einen eigenen Ordner unter analysis/', () => {
    const file = path.resolve('woanders', 'Mein Video (final) ü.mp4');
    expect(fileQcReportPath(root, file)).toBe(path.join(root, 'analysis', 'dateipruefung', 'mein-video-final-ue.dateipruefung.json'));
  });

  it('behandelt eine Datei direkt in output/ wie jede andere', () => {
    const file = path.join(root, 'output', 'lose.mp4');
    expect(fileQcReportPath(root, file)).toBe(path.join(root, 'analysis', 'dateipruefung', 'lose.dateipruefung.json'));
  });

  it('macht aus dem Ordnernamen eine sichere Kennung', () => {
    const file = path.join(root, 'output', 'Brücken Video', 'fassung 2.mp4');
    expect(fileQcReportPath(root, file)).toBe(path.join(root, 'analysis', 'bruecken-video', 'fassung-2.dateipruefung.json'));
  });

  it('trifft nie den Prüfbericht eines Exports des Studios', () => {
    const file = path.join(root, 'output', 'mein-projekt', 'mein-projekt-v003.mp4');
    const report = fileQcReportPath(root, file);
    expect(report).not.toBe(path.join(root, 'analysis', 'mein-projekt', 'mein-projekt-v003.qc.json'));
    expect(path.basename(report)).toBe('mein-projekt-v003.dateipruefung.json');
  });
});
