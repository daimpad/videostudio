import {run} from '../exec';

/** Argumente für die Tonspur der Spracherkennung: 16 kHz, Mono, unkomprimiert. */
export function buildExtractAudioArgs(input: string, output: string): string[] {
  return [
    '-hide_banner', '-nostdin', '-y',
    '-i', input,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-c:a', 'pcm_s16le',
    '-map_metadata', '-1',
    output,
  ];
}

export async function extractAudio16k(ffmpegPath: string, input: string, output: string): Promise<void> {
  await run(ffmpegPath, buildExtractAudioArgs(input, output));
}
