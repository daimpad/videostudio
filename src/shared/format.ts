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

/** Ausgabeformat der animierten Erklärfilme: Querformat 16:9. */
export const EXPLAINER_FORMAT = {
  width: 1920,
  height: 1080,
  fps: 30,
} as const;

/** Name der Komposition für animierte Erklärfilme. */
export const EXPLAINER_COMPOSITION_ID = 'Erklaerfilm';
/** Bausteinseite des Erklärfilms (Stufe 8b), nur zum Ansehen und für Render-Tests. */
export const EXPLAINER_BLOCKS_COMPOSITION_ID = 'ErklaerfilmBausteine';
