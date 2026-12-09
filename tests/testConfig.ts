import type {StudioConfig} from '../src/shared/config';

/** Schnelle Einstellungen für Tests mit kleinem synthetischem Material. Die echte Konfiguration steht in config/studio.json. */
export const testConfig: StudioConfig = {
  tools: {ffmpeg: 'ffmpeg', ffprobe: 'ffprobe'},
  normalize: {fps: 30, crf: 23, preset: 'ultrafast', audioBitrateKbps: 128, keyframeIntervalSec: 1},
  export: {
    crf: 28,
    preset: 'ultrafast',
    jpegQuality: 80,
    audioBitrateKbps: 128,
    concurrency: null,
    gl: null,
    loudness: {enabled: true, targetLufs: -14, truePeakDb: -1, rangeLu: 11},
    draft: {scale: 0.5, crf: 32, preset: 'ultrafast', jpegQuality: 60},
  },
  cutting: {
    silenceThresholdDb: -30,
    silenceMinSec: 0.3,
    keepPauseSec: 0.4,
    minCutSec: 0.4,
    fadeMs: 8,
    claude: {command: 'claude', model: '', timeoutSec: 60},
  },
  // Der Gleichlauf der Untertitel ist abgeschaltet: Das Testmaterial enthält keine Sprache.
  qc: {enabled: true, loudnessToleranceLu: 1, controlFrames: 3, maxCaptionPages: 4, sync: {enabled: false, model: 'base', toleranceSec: 0.25}},
  whisper: {
    model: 'base',
    language: 'de',
    computeType: 'int8',
    cpuThreads: 2,
    beamSize: 1,
    vadFilter: true,
    initialPrompt: '',
    hotwords: '',
  },
};
