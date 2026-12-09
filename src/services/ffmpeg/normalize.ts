import type {MediaInfo} from '../../shared/media';
import {run} from '../exec';
import {parseProgressSeconds, progressPercent} from './progress';

export interface NormalizeOptions {
  fps: number;
  crf: number;
  preset: string;
  audioBitrateKbps: number;
  keyframeIntervalSec: number;
}

export interface ImportWarning {
  code: 'hdr' | 'variable-frame-rate' | 'no-audio';
  message: string;
}

/**
 * Argumente für die Arbeitskopie: konstante Bildrate, Drehung angewandt (macht FFmpeg von selbst),
 * H.264/AAC, Bild und Ton beginnen bei 0. Metadaten der Quelle (z. B. Standort) werden nicht übernommen.
 */
export function buildNormalizeArgs(input: string, output: string, info: MediaInfo, options: NormalizeOptions): string[] {
  const videoFilter = [`fps=${options.fps}:start_time=0`, 'scale=trunc(iw/2)*2:trunc(ih/2)*2'].join(',');
  const args = [
    '-hide_banner', '-nostdin', '-y',
    '-i', input,
    '-map', '0:v:0',
    '-vf', videoFilter,
    '-fps_mode', 'cfr',
    '-c:v', 'libx264',
    '-preset', options.preset,
    '-crf', String(options.crf),
    '-pix_fmt', 'yuv420p',
    '-g', String(Math.round(options.fps * options.keyframeIntervalSec)),
  ];
  if (info.audio) {
    args.push(
      '-map', '0:a:0',
      '-c:a', 'aac',
      '-b:a', `${options.audioBitrateKbps}k`,
      '-ar', '48000',
      '-ac', '2',
      '-af', 'aresample=async=1:first_pts=0',
    );
  } else {
    args.push('-an');
  }
  args.push('-map_metadata', '-1', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', output);
  return args;
}

export function collectImportWarnings(info: MediaInfo): ImportWarning[] {
  const warnings: ImportWarning[] = [];
  if (info.video?.isHdr) {
    warnings.push({
      code: 'hdr',
      message: 'HDR-Material erkannt. Die Umrechnung nach SDR ist noch nicht umgesetzt, Farben können blass wirken.',
    });
  }
  if (info.video?.variableFrameRateSuspected) {
    warnings.push({
      code: 'variable-frame-rate',
      message: 'Variable Bildrate erkannt. Die Arbeitskopie wird auf konstante Bildrate umgerechnet.',
    });
  }
  if (!info.audio) {
    warnings.push({code: 'no-audio', message: 'Keine Tonspur gefunden. Eine Transkription ist nicht möglich.'});
  }
  return warnings;
}

export interface NormalizeRequest {
  ffmpegPath: string;
  input: string;
  /** Zieldatei. Geschrieben wird dorthin, wohin der Aufrufer zeigt, typischerweise eine .partial-Datei. */
  output: string;
  info: MediaInfo;
  options: NormalizeOptions;
  onProgress?: (percent: number) => void;
}

export async function normalizeVideo(request: NormalizeRequest): Promise<void> {
  const args = buildNormalizeArgs(request.input, request.output, request.info, request.options);
  await run(request.ffmpegPath, args, {
    onStdoutLine: (line) => {
      const seconds = parseProgressSeconds(line);
      if (seconds !== null) request.onProgress?.(progressPercent(seconds, request.info.durationSec));
    },
  });
}
