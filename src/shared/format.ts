/** Primäres Ausgabeformat des Studios: Hochkant 9:16 für Social Media. */
export const OUTPUT_FORMAT = {
  width: 1080,
  height: 1920,
  fps: 30,
} as const;

/** Name der Komposition in src/compositions/Root.tsx. */
export const COMPOSITION_ID = 'TalkingHead';

/** Name der Komposition für Montagen aus mehreren Clips. */
export const MONTAGE_COMPOSITION_ID = 'Montage';

/** Name der Komposition für Erklärfilme im Querformat 16:9 (Format in src/shared/erklaerfilm.ts). */
export const ERKLAERFILM_COMPOSITION_ID = 'Erklaerfilm';
