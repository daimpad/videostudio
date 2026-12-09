import {run} from '../exec';

/**
 * Sucht in einem Video nach schwarzen und eingefrorenen Abschnitten (FFmpeg-Filter blackdetect und freezedetect).
 * Beides sind die sichtbaren Folgen eines Fehlers beim Rendern: ein Bild, das nicht geladen wurde, oder ein Video, das stehen blieb.
 */

export interface PictureFault {
  kind: 'schwarz' | 'standbild';
  startSec: number;
  endSec: number;
}

export interface PictureFaultSettings {
  /** Kürzere schwarze Abschnitte zählen nicht. */
  blackMinSec: number;
  /** Kürzere Standbilder zählen nicht. */
  freezeMinSec: number;
  /** Wie stark sich zwei Bilder unterscheiden dürfen, um noch als gleich zu gelten (0 bis 1). */
  freezeNoise: number;
}

/** Was im fertigen Video als Fehler gilt. */
export const OUTPUT_FAULTS: PictureFaultSettings = {blackMinSec: 0.5, freezeMinSec: 1.5, freezeNoise: 0.001};
/**
 * Großzügigere Suche im Quellvideo: Steht das Bild dort an derselben Stelle (fast) still, ist das Standbild
 * im fertigen Video kein Fehler des Exports.
 */
export const SOURCE_FAULTS: PictureFaultSettings = {blackMinSec: 0.2, freezeMinSec: 0.5, freezeNoise: 0.004};

export function buildPictureFaultArgs(input: string, settings: PictureFaultSettings): string[] {
  return [
    '-hide_banner', '-nostdin', '-nostats',
    '-i', input,
    '-an',
    '-vf', `blackdetect=d=${settings.blackMinSec}:pix_th=0.10:pic_th=0.98,freezedetect=n=${settings.freezeNoise}:d=${settings.freezeMinSec}`,
    '-f', 'null', '-',
  ];
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Liest die Befunde aus der Ausgabe von FFmpeg. Ein Standbild bis zum Dateiende hat dort kein eigenes Ende. */
export function parsePictureFaults(stderr: string, durationSec: number): PictureFault[] {
  const faults: PictureFault[] = [];
  const clamp = (value: number) => round3(Math.min(durationSec, Math.max(0, value)));
  const add = (kind: PictureFault['kind'], startSec: number, endSec: number) => {
    if (endSec > startSec) faults.push({kind, startSec, endSec});
  };
  let freezeStart: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const black = /black_start:\s*(-?[\d.]+)\s+black_end:\s*(-?[\d.]+)/.exec(line);
    if (black) {
      add('schwarz', clamp(Number(black[1])), clamp(Number(black[2])));
      continue;
    }
    const start = /freezedetect\.freeze_start:\s*(-?[\d.]+)/.exec(line);
    if (start) {
      freezeStart = clamp(Number(start[1]));
      continue;
    }
    const end = /freezedetect\.freeze_end:\s*(-?[\d.]+)/.exec(line);
    if (end && freezeStart !== null) {
      add('standbild', freezeStart, clamp(Number(end[1])));
      freezeStart = null;
    }
  }
  if (freezeStart !== null) add('standbild', freezeStart, round3(durationSec));
  return faults.sort((a, b) => a.startSec - b.startSec || a.kind.localeCompare(b.kind));
}

/** Schwarze und eingefrorene Abschnitte einer Datei. Die Datei wird nur gelesen. */
export async function detectPictureFaults(file: string, settings: PictureFaultSettings, durationSec: number, ffmpegPath = 'ffmpeg'): Promise<PictureFault[]> {
  const {stderr} = await run(ffmpegPath, buildPictureFaultArgs(file, settings));
  return parsePictureFaults(stderr, durationSec);
}

/** Ein gezeigter Abschnitt der Arbeitskopie, wie er in den Angaben zum Rendern steht. */
export interface ShownSegment {
  fromFrame: number;
  /** Erstes gezeigtes Bild der Arbeitskopie. Bei einem Standbild das Bild, das stehen bleibt. */
  sourceFromFrame: number;
  durationInFrames: number;
  /** Montage: Tempo einer Zeitlupe, kleiner als 1. */
  speed?: number;
  /** Montage: Der Abschnitt ist ein Standbild der Schnittliste. */
  still?: boolean;
}

/** Wie viel eines Abschnitts unerklärt bleiben darf: Die beiden Suchläufe treffen Anfang und Ende nicht auf das Bild gleich. */
const EXPLAIN_TOLERANCE_SEC = 0.25;

/** Ein gezeigter Abschnitt zusammen mit den Befunden der Arbeitskopie, aus der er stammt. */
export interface SourcedSegment extends ShownSegment {
  faults: readonly PictureFault[];
}

/** Der Teil eines Befundes, der in einem Abschnitt des fertigen Videos liegt. null, wenn er ihn nicht berührt. */
function overlap(fault: PictureFault, segment: ShownSegment, fps: number): {from: number; to: number} | null {
  const from = Math.max(fault.startSec, segment.fromFrame / fps);
  const to = Math.min(fault.endSec, (segment.fromFrame + segment.durationInFrames) / fps);
  return to > from ? {from, to} : null;
}

/**
 * Die Befunde im fertigen Video, die das Quellmaterial nicht erklärt. Jeder Abschnitt bringt die Befunde seiner
 * eigenen Arbeitskopie mit: Bei einer Montage stammen die Abschnitte aus verschiedenen Clips.
 * Ein Abschnitt gilt als erklärt, wenn seine Arbeitskopie an den gezeigten Stellen denselben Befund hat.
 * Ein Standbild der Schnittliste erklärt sich selbst. In einer Zeitlupe vergeht die Zeit der Arbeitskopie langsamer.
 */
export function unexplainedFaultsAcross(output: PictureFault[], segments: readonly SourcedSegment[], fps: number): PictureFault[] {
  return output.filter((fault) => {
    let uncovered = 0;
    for (const segment of segments) {
      const part = overlap(fault, segment, fps);
      if (part === null) continue;
      const sourceStart = segment.sourceFromFrame / fps;
      if (segment.still) {
        // Dass das Bild steht, ist gewollt. Schwarz ist es nur zu Recht, wenn das angehaltene Bild des Clips schwarz ist.
        const blackInSource = segment.faults.some((candidate) => candidate.kind === 'schwarz' && sourceStart >= candidate.startSec && sourceStart < candidate.endSec);
        if (fault.kind === 'schwarz' && !blackInSource) uncovered += part.to - part.from;
        continue;
      }
      // Dieselbe Stelle in der Zeit der Arbeitskopie.
      const speed = segment.speed ?? 1;
      const segmentStart = segment.fromFrame / fps;
      const sourceFrom = sourceStart + (part.from - segmentStart) * speed;
      const sourceTo = sourceStart + (part.to - segmentStart) * speed;
      let covered = 0;
      for (const candidate of segment.faults) {
        if (candidate.kind !== fault.kind) continue;
        covered += Math.max(0, Math.min(sourceTo, candidate.endSec) - Math.max(sourceFrom, candidate.startSec));
      }
      // Zurück in die Zeit des fertigen Videos: Dort ist die unerklärte Strecke entsprechend länger.
      uncovered += Math.max(0, sourceTo - sourceFrom - covered) / speed;
    }
    return uncovered > EXPLAIN_TOLERANCE_SEC;
  });
}

/** Die eingefrorenen Abschnitte, die die Schnittliste so vorsieht: Sie liegen bis auf die Toleranz ganz in Standbildern. */
export function plannedStills(output: PictureFault[], segments: readonly ShownSegment[], fps: number): PictureFault[] {
  return output.filter((fault) => {
    if (fault.kind !== 'standbild') return false;
    let inStills = 0;
    for (const segment of segments) {
      if (!segment.still) continue;
      const part = overlap(fault, segment, fps);
      if (part !== null) inStills += part.to - part.from;
    }
    return inStills > 0 && fault.endSec - fault.startSec - inStills <= EXPLAIN_TOLERANCE_SEC;
  });
}

/** Dasselbe für ein einzelnes Video: Alle Abschnitte stammen aus einer Arbeitskopie. */
export function unexplainedFaults(output: PictureFault[], source: PictureFault[], segments: readonly ShownSegment[], fps: number): PictureFault[] {
  return unexplainedFaultsAcross(output, segments.map((segment) => ({...segment, faults: source})), fps);
}
