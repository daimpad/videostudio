import {describe, expect, it} from 'vitest';
import {buildPictureFaultArgs, parsePictureFaults, plannedStills, unexplainedFaults, unexplainedFaultsAcross, type PictureFault} from '../../src/services/qc/picture';

const FFMPEG_OUTPUT = [
  '[Parsed_freezedetect_1 @ 000002d610af1300] lavfi.freezedetect.freeze_start: 0',
  '[Parsed_blackdetect_0 @ 000002d610af0a80] black_start:0 black_end:2 black_duration:2',
  '[Parsed_freezedetect_1 @ 000002d610af1300] lavfi.freezedetect.freeze_duration: 2',
  '[Parsed_freezedetect_1 @ 000002d610af1300] lavfi.freezedetect.freeze_end: 2',
  '[Parsed_freezedetect_1 @ 000002d610af1300] lavfi.freezedetect.freeze_start: 4',
  'frame=  210 fps=0.0 q=-0.0 Lsize=N/A time=00:00:06.96 bitrate=N/A speed= 100x',
].join('\r\n');

describe('parsePictureFaults', () => {
  it('liest schwarze und eingefrorene Abschnitte aus der Ausgabe von FFmpeg', () => {
    expect(parsePictureFaults(FFMPEG_OUTPUT, 7)).toEqual([
      {kind: 'schwarz', startSec: 0, endSec: 2},
      {kind: 'standbild', startSec: 0, endSec: 2},
      {kind: 'standbild', startSec: 4, endSec: 7},
    ]);
  });

  it('schließt ein Standbild, das bis zum Ende reicht, mit der Länge des Videos ab', () => {
    const faults = parsePictureFaults('[freezedetect @ 1] lavfi.freezedetect.freeze_start: 1.5', 3.2);
    expect(faults).toEqual([{kind: 'standbild', startSec: 1.5, endSec: 3.2}]);
  });

  it('findet in einer Ausgabe ohne Befund nichts', () => {
    expect(parsePictureFaults('frame= 1706 fps=455 q=-0.0 Lsize=N/A time=00:00:56.86', 56.9)).toEqual([]);
  });
});

describe('buildPictureFaultArgs', () => {
  it('sucht in einem Durchgang nach Schwarzbild und Standbild und schreibt nichts', () => {
    const args = buildPictureFaultArgs('C:/Ordner mit ü/video.mp4', {blackMinSec: 0.5, freezeMinSec: 1.5, freezeNoise: 0.001});
    expect(args).toContain('C:/Ordner mit ü/video.mp4');
    expect(args.join(' ')).toContain('blackdetect=d=0.5');
    expect(args.join(' ')).toContain('freezedetect=n=0.001:d=1.5');
    expect(args.slice(-3)).toEqual(['-f', 'null', '-']);
  });
});

describe('unexplainedFaults', () => {
  const uncut = [{fromFrame: 0, sourceFromFrame: 0, durationInFrames: 300}];
  const frozen = (startSec: number, endSec: number): PictureFault => ({kind: 'standbild', startSec, endSec});

  it('lässt einen Abschnitt gelten, der an derselben Stelle auch im Quellvideo steht', () => {
    expect(unexplainedFaults([frozen(2, 5)], [frozen(1.8, 5.4)], uncut, 30)).toEqual([]);
  });

  it('meldet einen Abschnitt, den das Quellvideo nicht hat', () => {
    expect(unexplainedFaults([frozen(2, 5)], [], uncut, 30)).toEqual([frozen(2, 5)]);
  });

  it('meldet einen Abschnitt, den das Quellvideo nur zum Teil erklärt', () => {
    expect(unexplainedFaults([frozen(2, 5)], [frozen(2, 3)], uncut, 30)).toEqual([frozen(2, 5)]);
  });

  it('verwechselt Schwarzbild und Standbild nicht', () => {
    const black: PictureFault = {kind: 'schwarz', startSec: 2, endSec: 5};
    expect(unexplainedFaults([black], [frozen(0, 10)], uncut, 30)).toEqual([black]);
  });

  it('rechnet bei einem geschnittenen Video auf die Zeit des Quellvideos zurück', () => {
    // Bilder 0–59 der Quelle, dann Bilder 150–239: Im fertigen Video liegt der Schnitt bei 2 s.
    const cut = [
      {fromFrame: 0, sourceFromFrame: 0, durationInFrames: 60},
      {fromFrame: 60, sourceFromFrame: 150, durationInFrames: 90},
    ];
    // 1–4 s im fertigen Video sind 1–2 s und 5–7 s im Quellvideo.
    expect(unexplainedFaults([frozen(1, 4)], [frozen(0.9, 2.1), frozen(4.9, 7.2)], cut, 30)).toEqual([]);
    expect(unexplainedFaults([frozen(1, 4)], [frozen(0.9, 4.1)], cut, 30)).toEqual([frozen(1, 4)]);
  });
});

describe('unexplainedFaultsAcross', () => {
  const frozen = (startSec: number, endSec: number): PictureFault => ({kind: 'standbild', startSec, endSec});
  // Eine Montage: 0 bis 2 s stammen aus Clip A (dort 4 bis 6 s), 2 bis 5 s aus Clip B (dort 0 bis 3 s).
  const montage = (faultsA: PictureFault[], faultsB: PictureFault[]) => [
    {fromFrame: 0, sourceFromFrame: 120, durationInFrames: 60, faults: faultsA},
    {fromFrame: 60, sourceFromFrame: 0, durationInFrames: 90, faults: faultsB},
  ];

  it('erklärt jeden Abschnitt mit den Befunden seines eigenen Clips', () => {
    expect(unexplainedFaultsAcross([frozen(0, 5)], montage([frozen(3.9, 6)], [frozen(0, 3.1)]), 30)).toEqual([]);
  });

  it('lässt den Befund eines anderen Clips nicht als Erklärung gelten', () => {
    // Clip A steht bei 0 bis 3 s still, gezeigt werden von ihm aber 4 bis 6 s.
    expect(unexplainedFaultsAcross([frozen(0, 5)], montage([frozen(0, 3)], [frozen(0, 3)]), 30)).toEqual([frozen(0, 5)]);
  });

  it('meldet nur, was in keinem Clip steht', () => {
    const output = [frozen(0.2, 1.8), frozen(2.5, 4.5)];
    expect(unexplainedFaultsAcross(output, montage([frozen(4, 6)], []), 30)).toEqual([frozen(2.5, 4.5)]);
  });
});

describe('Standbild und Zeitlupe einer Montage', () => {
  const frozen = (startSec: number, endSec: number): PictureFault => ({kind: 'standbild', startSec, endSec});
  const black = (startSec: number, endSec: number): PictureFault => ({kind: 'schwarz', startSec, endSec});
  // 0 bis 2 s laufendes Bild, 2 bis 5 s ein Standbild: Bild 100 des Clips, das ist dort die Zeit 3,33 s.
  const withStill = (faults: PictureFault[] = []) => [
    {fromFrame: 0, sourceFromFrame: 0, durationInFrames: 60, faults},
    {fromFrame: 60, sourceFromFrame: 100, durationInFrames: 90, still: true, faults},
  ];

  it('erklärt ein Standbild der Schnittliste, ohne dass der Clip dort stillsteht', () => {
    expect(unexplainedFaultsAcross([frozen(2.03, 5)], withStill(), 30)).toEqual([]);
  });

  it('lässt ein Standbild nicht gelten, das über den Ausschnitt hinausreicht', () => {
    expect(unexplainedFaultsAcross([frozen(1, 5)], withStill(), 30)).toEqual([frozen(1, 5)]);
  });

  it('erklärt Schwarz in einem Standbild nur, wenn das angehaltene Bild des Clips schwarz ist', () => {
    expect(unexplainedFaultsAcross([black(2, 5)], withStill([black(3, 4)]), 30)).toEqual([]);
    expect(unexplainedFaultsAcross([black(2, 5)], withStill([black(0, 3)]), 30)).toEqual([black(2, 5)]);
  });

  it('rechnet in der Zeitlupe mit dem Tempo auf die Zeit des Clips zurück', () => {
    // 0 bis 4 s im Video sind 1 bis 3 s des Clips in halbem Tempo: 1 bis 3 s im Video sind dort 1,5 bis 2,5 s.
    const slow = (faults: PictureFault[]) => [{fromFrame: 0, sourceFromFrame: 30, durationInFrames: 120, speed: 0.5, faults}];
    expect(unexplainedFaultsAcross([frozen(1, 3)], slow([frozen(1.4, 2.6)]), 30)).toEqual([]);
    // Steht der Clip nur eine halbe Sekunde still, erklärt das eine der zwei Sekunden im Video.
    expect(unexplainedFaultsAcross([frozen(1, 3)], slow([frozen(1.5, 2)]), 30)).toEqual([frozen(1, 3)]);
  });

  it('nennt die Befunde, die ein Standbild der Schnittliste sind', () => {
    const found = [frozen(0, 1.6), black(2, 5), frozen(2.03, 5)];
    expect(plannedStills(found, withStill(), 30)).toEqual([frozen(2.03, 5)]);
    expect(plannedStills(found, [{fromFrame: 0, sourceFromFrame: 0, durationInFrames: 150}], 30)).toEqual([]);
  });
});
