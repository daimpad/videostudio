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

/** Ausgabeformat der animierten Erklärfilme: Querformat 16:9 (Definition in explainer.ts). */
export {EXPLAINER_FORMAT} from './explainer';
/** Gestaltungsprobe des Erklärfilms aus config/design-erklaerfilm.json (Stufe 8a). */
export const EXPLAINER_PROBE_COMPOSITION_ID = 'ErklaerfilmProbe';
/** Bausteinseite des Erklärfilms (Stufe 8b), nur zum Ansehen und für Render-Tests. */
export const EXPLAINER_BLOCKS_COMPOSITION_ID = 'ErklaerfilmBausteine';
