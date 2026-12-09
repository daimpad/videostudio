import {withDesignOverride, type Design} from './design';

/**
 * Untertitelstile zur Auswahl. Ein Stil ist nichts Eigenes, sondern ein Satz von Werten der Gestaltung (captions).
 * Wer ihn wählt, kann danach jeden Wert einzeln weiter verändern.
 */

type CaptionStyle = Pick<Design['captions'], 'highlight' | 'animation' | 'uppercase' | 'fontWeight' | 'outlineWidth' | 'shadow'>;

export interface CaptionPreset {
  id: string;
  label: string;
  description: string;
  captions: CaptionStyle;
}

export const CAPTION_PRESETS: CaptionPreset[] = [
  {
    id: 'wort-farbe',
    label: 'Wort in Farbe',
    description: 'Das gesprochene Wort leuchtet in der Akzentfarbe.',
    captions: {highlight: 'color', animation: 'pop', uppercase: false, fontWeight: 800, outlineWidth: 5, shadow: true},
  },
  {
    id: 'wort-kasten',
    label: 'Wort im Kasten',
    description: 'Das gesprochene Wort steht auf einer Akzentfläche.',
    captions: {highlight: 'box', animation: 'pop', uppercase: false, fontWeight: 800, outlineWidth: 4, shadow: true},
  },
  {
    id: 'ruhig',
    label: 'Ruhig',
    description: 'Ohne Hervorhebung, weich eingeblendet.',
    captions: {highlight: 'none', animation: 'fade', uppercase: false, fontWeight: 600, outlineWidth: 4, shadow: true},
  },
  {
    id: 'versalien',
    label: 'Großbuchstaben',
    description: 'Fett und in Großbuchstaben, mit farbigem Wort.',
    captions: {highlight: 'color', animation: 'pop', uppercase: true, fontWeight: 900, outlineWidth: 6, shadow: false},
  },
];

/** Trägt die Werte eines Stils als Abweichungen des Projekts ein. Andere Abweichungen bleiben stehen. */
export function applyCaptionPreset(overrides: Record<string, unknown>, base: Design, presetId: string): Record<string, unknown> {
  const preset = CAPTION_PRESETS.find((candidate) => candidate.id === presetId);
  if (!preset) {
    throw new Error(`Diesen Untertitelstil gibt es nicht: ${presetId}`);
  }
  return Object.entries(preset.captions).reduce(
    (result, [key, value]) => withDesignOverride(result, base, ['captions', key], value),
    overrides,
  );
}

/** Der Stil, dem die Gestaltung gerade entspricht, oder null bei einer eigenen Mischung. */
export function activeCaptionPreset(design: Design): string | null {
  const match = CAPTION_PRESETS.find((preset) =>
    Object.entries(preset.captions).every(([key, value]) => design.captions[key as keyof CaptionStyle] === value),
  );
  return match?.id ?? null;
}
