import {z} from 'zod';
import {explainerDesignSchema} from './explainerDesign';

/**
 * Angaben der Gestaltungsprobe und der Bausteinseite des Erklärfilms (Stufen 8a und 8b): die Gestaltung aus
 * config/design-erklaerfilm.json und ein Probetext. Das Feld probe kennzeichnet die Angaben (Root.tsx).
 */
export const filmProbePropsSchema = z.strictObject({
  design: explainerDesignSchema,
  durationInFrames: z.number().int().min(1),
  /** Gestaltungsprobe: Titel, Label und Text, die das Kontrollbild zeigt. */
  probe: z.strictObject({
    title: z.string().min(1),
    label: z.string().min(1),
    body: z.string().min(1),
  }),
});

export type FilmProbeProps = z.infer<typeof filmProbePropsSchema>;
