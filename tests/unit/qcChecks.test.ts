import {describe, expect, it} from 'vitest';
import {
  audioCheck,
  exportOnlyCheck,
  failedCheck,
  formatCheck,
  framingCheck,
  overlayCheck,
  pictureFaultCheck,
  pictureFaultCheckWithoutSource,
  runCheck,
} from '../../src/services/qc/checks';
import type {FrameMeasurement, ProbeMeasurement} from '../../src/services/qc/frameCheck';
import type {PictureFault} from '../../src/services/qc/picture';

const target = {targetLufs: -14, truePeakDb: -1};

describe('formatCheck', () => {
  const facts = {width: 1080, height: 1920, fps: 30, durationSec: 56.9, videoCodec: 'h264', audioCodec: 'aac'};

  it('fasst ein Video im Zielformat in einem Satz zusammen', () => {
    const check = formatCheck([], facts);
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('MP4 mit H.264 und AAC, 1080 × 1920, 30 Bilder pro Sekunde, 56,9 s lang.');
    expect(check.findings).toEqual([]);
  });

  it('meldet jede Abweichung vom Zielformat als Fehler', () => {
    const check = formatCheck(['Die Bildgröße ist 540 × 960 statt 1080 × 1920.', 'Die Datei hat keine Tonspur.'], facts);
    expect(check.status).toBe('fehler');
    expect(check.summary).toBe('2 Abweichungen vom Zielformat.');
    expect(check.findings).toHaveLength(2);
  });
});

describe('audioCheck', () => {
  it('besteht bei Lautheit am Ziel und Spitze unter der Grenze', () => {
    const check = audioCheck({expected: true, levels: {integratedLufs: -14.2, truePeakDb: -1.1, rangeLu: 9.6}, target, toleranceLu: 1});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('Lautheit −14,2 LUFS (Ziel −14), Spitze −1,1 dBTP (Grenze −1).');
    expect(check.values).toMatchObject({integratedLufs: -14.2, truePeakDb: -1.1});
  });

  it('meldet einen Spitzenpegel über der Grenze als Fehler', () => {
    const check = audioCheck({expected: true, levels: {integratedLufs: -14, truePeakDb: -0.82, rangeLu: 9.6}, target, toleranceLu: 1});
    expect(check.status).toBe('fehler');
    expect(check.findings.join('\n')).toMatch(/Spitzenpegel/);
  });

  it('weist auf eine Lautheit neben dem Ziel hin', () => {
    const check = audioCheck({expected: true, levels: {integratedLufs: -16.4, truePeakDb: -3, rangeLu: 5}, target, toleranceLu: 1});
    expect(check.status).toBe('warnung');
    expect(check.findings.join('\n')).toMatch(/2,4 LU leiser als das Ziel/);
  });

  it('meldet stummen Ton als Fehler', () => {
    const check = audioCheck({expected: true, levels: {integratedLufs: null, truePeakDb: null, rangeLu: null}, target, toleranceLu: 1});
    expect(check.status).toBe('fehler');
    expect(check.summary).toMatch(/stumm/);
  });

  it('meldet eine fehlende Tonspur als Fehler', () => {
    expect(audioCheck({expected: true, levels: null, target, toleranceLu: 1}).status).toBe('fehler');
  });

  it('überspringt die Prüfung bei einem Video ohne Ton', () => {
    expect(audioCheck({expected: false, levels: null, target, toleranceLu: 1}).status).toBe('uebersprungen');
  });

  it('nennt nur die Messwerte, wenn die Lautheit nicht angepasst wurde', () => {
    const check = audioCheck({expected: true, levels: {integratedLufs: -19.5, truePeakDb: -0.2, rangeLu: 6}, target: null, toleranceLu: 1});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('Lautheit −19,5 LUFS, Spitze −0,2 dBTP. Die Lautheit wurde bei diesem Export nicht angepasst.');
  });
});

describe('pictureFaultCheck', () => {
  const frozen: PictureFault = {kind: 'standbild', startSec: 72, endSec: 75.3};
  const black: PictureFault = {kind: 'schwarz', startSec: 0, endSec: 0.8};

  it('besteht ohne Befund', () => {
    const check = pictureFaultCheck({found: [], unexplained: []});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('Keine schwarzen oder eingefrorenen Abschnitte.');
  });

  it('besteht, wenn das Quellvideo jeden Abschnitt erklärt', () => {
    const check = pictureFaultCheck({found: [frozen], unexplained: []});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('1 ruhiger Abschnitt, der im Quellvideo genauso steht.');
    expect(check.findings).toEqual(['Standbild von 1:12,0 bis 1:15,3 (3,3 s), steht im Quellvideo genauso.']);
  });

  it('meldet Abschnitte, die das Quellvideo nicht erklärt, als Fehler', () => {
    const check = pictureFaultCheck({found: [black, frozen], unexplained: [black]});
    expect(check.status).toBe('fehler');
    expect(check.summary).toBe('1 Abschnitt, den das Quellvideo nicht erklärt.');
    expect(check.findings).toEqual([
      'Schwarzbild von 0:00,0 bis 0:00,8 (0,8 s).',
      'Standbild von 1:12,0 bis 1:15,3 (3,3 s), steht im Quellvideo genauso.',
    ]);
  });

  it('nennt ein Standbild der Schnittliste als solches', () => {
    const check = pictureFaultCheck({found: [frozen], unexplained: [], planned: [frozen]});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('1 Standbild, das die Schnittliste so vorsieht. Sonst keine schwarzen oder eingefrorenen Abschnitte.');
    expect(check.findings).toEqual(['Standbild von 1:12,0 bis 1:15,3 (3,3 s), steht so in der Schnittliste.']);
  });

  it('trennt Standbilder der Schnittliste von ruhigen Stellen im Quellvideo', () => {
    const quiet: PictureFault = {kind: 'standbild', startSec: 10, endSec: 12};
    const check = pictureFaultCheck({found: [quiet, frozen], unexplained: [], planned: [frozen]});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('2 ruhige Abschnitte: 1 Standbild der Schnittliste, 1 steht im Quellvideo genauso.');
    expect(check.findings).toEqual([
      'Standbild von 0:10,0 bis 0:12,0 (2,0 s), steht im Quellvideo genauso.',
      'Standbild von 1:12,0 bis 1:15,3 (3,3 s), steht so in der Schnittliste.',
    ]);
  });
});

describe('pictureFaultCheckWithoutSource', () => {
  const frozen: PictureFault = {kind: 'standbild', startSec: 72, endSec: 75.3};
  const black: PictureFault = {kind: 'schwarz', startSec: 0, endSec: 0.8};

  it('besteht ohne Befund', () => {
    const check = pictureFaultCheckWithoutSource([]);
    expect(check).toMatchObject({id: 'bildfehler', status: 'ok', summary: 'Keine schwarzen oder eingefrorenen Abschnitte.'});
  });

  it('weist auf einen ruhigen Abschnitt hin, weil ohne Quellvideo offen bleibt, ob er gewollt ist', () => {
    const check = pictureFaultCheckWithoutSource([frozen]);
    expect(check.status).toBe('warnung');
    expect(check.summary).toBe('1 ruhiger Abschnitt gefunden. Ohne Quellvideo steht nicht fest, ob er gewollt ist.');
    expect(check.findings).toEqual(['Standbild von 1:12,0 bis 1:15,3 (3,3 s).']);
  });

  it('nennt jeden gefundenen Abschnitt', () => {
    const check = pictureFaultCheckWithoutSource([black, frozen]);
    expect(check.status).toBe('warnung');
    expect(check.summary).toBe('2 ruhige Abschnitte gefunden. Ohne Quellvideo steht nicht fest, ob sie gewollt sind.');
    expect(check.findings).toEqual(['Schwarzbild von 0:00,0 bis 0:00,8 (0,8 s).', 'Standbild von 1:12,0 bis 1:15,3 (3,3 s).']);
    expect(check.values).toEqual({found: [black, frozen]});
  });
});

describe('exportOnlyCheck', () => {
  it('überspringt eine Prüfung, die Angaben des Exports braucht, und sagt warum', () => {
    const check = exportOnlyCheck('einblendungen');
    expect(check).toEqual({
      id: 'einblendungen',
      label: 'Einblendungen',
      status: 'uebersprungen',
      summary: 'Nur bei Exporten des Studios prüfbar. Bei dieser Datei steht nicht fest, was sie zeigen soll.',
      findings: [],
      values: {},
    });
  });
});

describe('runCheck', () => {
  it('besteht, wenn der Export ohne Meldung durchlief', () => {
    const check = runCheck({verification: {ok: true, problems: []}, warnings: [], totalMs: 192_000});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('Alle Schritte liefen ohne Meldung, Dauer 3 min 12 s.');
  });

  it('gibt Hinweise des Exports weiter', () => {
    const check = runCheck({verification: {ok: true, problems: []}, warnings: ['Rendern: 1 Wiederholung nach net::ERR_NO_BUFFER_SPACE'], totalMs: 60_000});
    expect(check.status).toBe('warnung');
    expect(check.summary).toBe('Der Export lief durch, meldete aber 1 Hinweis.');
    expect(check.findings).toEqual(['Rendern: 1 Wiederholung nach net::ERR_NO_BUFFER_SPACE']);
  });

  it('meldet einen Export, dessen eigene Prüfung fehlschlug, als Fehler', () => {
    const check = runCheck({verification: {ok: false, problems: ['Die Länge ist 9.500 s statt 10.000 s.']}, warnings: [], totalMs: 60_000});
    expect(check.status).toBe('fehler');
    expect(check.findings).toEqual(['Die Länge ist 9.500 s statt 10.000 s.']);
  });
});

const frameAt = (frame: number, change: Partial<FrameMeasurement> = {}): FrameMeasurement => ({
  frame,
  timeSec: frame / 30,
  sourceFrame: frame,
  background: {meanDifference: 1.8, changedShare: 0, pixels: 100_000},
  darkEdges: [],
  probes: [],
  ...change,
});

describe('framingCheck', () => {
  const crop = {croppedShare: 0.12, maxCroppedShare: 0.12};

  it('besteht, wenn jedes Kontrollbild dem Quellvideo gleicht', () => {
    const check = framingCheck({frames: [frameAt(30), frameAt(300)], ...crop});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('Das Bild füllt das Format ohne Ränder und gleicht an 2 geprüften Stellen dem Quellvideo. 12 % des Quellbildes sind abgeschnitten.');
  });

  it('nennt den größten Beschnitt, wenn ein Zoom weiter hineingeht', () => {
    const check = framingCheck({frames: [frameAt(30)], croppedShare: 0.12, maxCroppedShare: 0.4});
    expect(check.summary).toMatch(/12 % des Quellbildes sind abgeschnitten, bei Zooms bis zu 40 %\./);
  });

  it('spricht bei einer Montage von Ausschnitten statt von Zooms', () => {
    const check = framingCheck({frames: [frameAt(30)], croppedShare: 0.12, maxCroppedShare: 0.4, perClip: true});
    expect(check.summary).toMatch(/12 % des Quellbildes sind abgeschnitten, je nach Ausschnitt bis zu 40 %\./);
  });

  it('meldet einen schwarzen Rand als Fehler', () => {
    const check = framingCheck({frames: [frameAt(30), frameAt(375, {darkEdges: ['links', 'rechts']})], ...crop});
    expect(check.status).toBe('fehler');
    expect(check.findings).toEqual(['Bei 0:12,5 ist der Rand links und rechts schwarz, obwohl das Quellvideo dort ein Bild hat.']);
  });

  it('meldet ein Bild, das vom Quellvideo abweicht, als Fehler', () => {
    const off = frameAt(375, {background: {meanDifference: 31.4, changedShare: 0.22, pixels: 100_000}});
    const check = framingCheck({frames: [frameAt(30), off], ...crop});
    expect(check.status).toBe('fehler');
    expect(check.summary).toBe('An 1 von 2 geprüften Stellen zeigt das Video nicht das erwartete Bild.');
    expect(check.findings).toEqual(['Bei 0:12,5 weicht das Bild vom Quellvideo ab (22 % der Bildpunkte).']);
  });

  it('überspringt die Prüfung ohne Kontrollbilder', () => {
    expect(framingCheck({frames: [], ...crop}).status).toBe('uebersprungen');
  });

  it('nennt, wie viel des Videos wegen Effekten nicht verglichen wurde', () => {
    const check = framingCheck({frames: [frameAt(30), frameAt(300)], ...crop, effects: {share: 0.42, frames: 3}});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe(
      'Das Bild füllt das Format ohne Ränder und gleicht an 2 geprüften Stellen dem Quellvideo. 12 % des Quellbildes sind abgeschnitten. ' +
        'Auf 42 % des Videos liegen Effekte: Dort wird das Bild nicht mit dem Quellvideo verglichen, 3 Kontrollbilder blieben deshalb aus.',
    );
    expect(check.values).toMatchObject({effectShare: 0.42, effectFrames: 3});
  });

  it('nennt den Anteil der Effekte auch, wenn kein Kontrollbild hineinfiel', () => {
    const check = framingCheck({frames: [frameAt(30)], ...crop, effects: {share: 0.003, frames: 0}});
    expect(check.summary).toMatch(/abgeschnitten\. Auf weniger als 1 % des Videos liegen Effekte: Dort wird das Bild nicht mit dem Quellvideo verglichen\.$/);
  });

  it('erwähnt Effekte nicht, wenn es keine gibt', () => {
    const check = framingCheck({frames: [frameAt(30)], ...crop, effects: {share: 0, frames: 0}});
    expect(check.summary).not.toContain('Effekt');
  });

  it('überspringt die Prüfung, wenn auf jedem Kontrollbild ein Effekt liegt, und sagt das', () => {
    const check = framingCheck({frames: [], ...crop, effects: {share: 1, frames: 5}});
    expect(check.status).toBe('uebersprungen');
    expect(check.summary).toBe('Auf 100 % des Videos liegen Effekte. An allen 5 Kontrollbildern verändert ein Effekt das Bild, deshalb ließ sich keines mit dem Quellvideo vergleichen.');
  });

  it('meldet Abweichungen weiter als Fehler, auch wenn anderswo Effekte liegen', () => {
    const off = frameAt(375, {background: {meanDifference: 31.4, changedShare: 0.22, pixels: 100_000}});
    const check = framingCheck({frames: [frameAt(30), off], ...crop, effects: {share: 0.5, frames: 4}});
    expect(check.status).toBe('fehler');
  });
});

describe('overlayCheck', () => {
  const probe = (kind: ProbeMeasurement['kind'], label: string, present = true): ProbeMeasurement => ({kind, label, changedShare: present ? 0.5 : 0.001, present});
  const planned = {captionPages: 37};

  it('besteht, wenn jede Einblendung im Bild steht', () => {
    const frames = [
      frameAt(14, {probes: [probe('logo', 'Logo „logo.svg“')]}),
      frameAt(15, {probes: [probe('untertitel', 'Untertitel „Hallo“')]}),
      frameAt(90, {probes: [probe('untertitel', 'Untertitel „Welt“')]}),
      frameAt(142, {probes: [probe('bauchbinde', 'Bauchbinde „Name“')]}),
      frameAt(853, {probes: [probe('logo', 'Logo „logo.svg“')]}),
    ];
    const check = overlayCheck({frames, ...planned});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('Im Bild gefunden: 2 von 37 Untertiteln (Stichprobe), 1 Bauchbinde, das Logo.');
  });

  it('meldet eine fehlende Bauchbinde als Fehler', () => {
    const frames = [frameAt(15, {probes: [probe('untertitel', 'Untertitel „Hallo“')]}), frameAt(142, {probes: [probe('bauchbinde', 'Bauchbinde „Name“', false)]})];
    const check = overlayCheck({frames, ...planned});
    expect(check.status).toBe('fehler');
    expect(check.findings).toEqual(['Bauchbinde „Name“ ist bei 0:04,7 nicht im Bild.']);
  });

  it('weist auf ein Logo hin, das sich nicht nachweisen lässt', () => {
    const check = overlayCheck({frames: [frameAt(14, {probes: [probe('logo', 'Logo „logo.svg“', false)]})], ...planned});
    expect(check.status).toBe('warnung');
    expect(check.findings).toEqual(['Logo „logo.svg“ ließ sich bei 0:00,5 nicht nachweisen. Bei einem sehr blassen Logo kann das vorkommen.']);
  });

  it('überspringt ein Video ohne Einblendungen', () => {
    const check = overlayCheck({frames: [frameAt(30)], captionPages: 0});
    expect(check.status).toBe('uebersprungen');
    expect(check.summary).toBe('Das Video hat keine Einblendungen.');
  });

  it('nennt Einblendungen, die in einem Effekt liegen und sich nicht prüfen ließen', () => {
    const check = overlayCheck({frames: [frameAt(15, {probes: [probe('untertitel', 'Untertitel „Hallo“')]})], ...planned, unverifiable: 2});
    expect(check.status).toBe('ok');
    expect(check.summary).toBe('Im Bild gefunden: 1 von 37 Untertiteln (Stichprobe). 2 weitere Messstellen liegen in einem Effekt oder unter einem Bild und ließen sich nicht prüfen.');
    expect(check.values).toMatchObject({unverifiable: 2});
  });

  it('überspringt die Prüfung, wenn jede Messstelle in einem Effekt liegt, statt von einem Video ohne Einblendungen zu sprechen', () => {
    const check = overlayCheck({frames: [frameAt(30)], captionPages: 4, unverifiable: 5});
    expect(check.status).toBe('uebersprungen');
    expect(check.summary).toBe('Die Einblendungen ließen sich nicht prüfen: Alle 5 Messstellen liegen in einem Effekt oder unter einem Bild.');
  });

  it('meldet eine fehlende Einblendung weiter als Fehler, auch wenn andere nicht prüfbar waren', () => {
    const frames = [frameAt(142, {probes: [probe('bauchbinde', 'Bauchbinde „Name“', false)]})];
    expect(overlayCheck({frames, ...planned, unverifiable: 3}).status).toBe('fehler');
  });
});

describe('failedCheck', () => {
  it('meldet eine Prüfung, die sich nicht ausführen ließ, als Fehler und nennt den Grund', () => {
    const check = failedCheck('bildfehler', new Error('ffmpeg wurde nicht gefunden'));
    expect(check).toMatchObject({id: 'bildfehler', label: 'Schwarzbild und Standbild', status: 'fehler'});
    expect(check.summary).toBe('Diese Prüfung ließ sich nicht ausführen.');
    expect(check.findings).toEqual(['ffmpeg wurde nicht gefunden']);
  });
});
