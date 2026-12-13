import {z} from 'zod';
import {explainerDesignSchema} from './explainerDesign';

/**
 * Angaben der Komposition Erklaerfilm. Stufe 8a kennt nur die Gestaltungsprobe; Szenen, Ton und Untertitel
 * kommen in den Stufen 8b bis 8d dazu. Das Feld scenes kennzeichnet die Angaben als Erklärfilm (Root.tsx).
 */
export const explainerPropsSchema = z.strictObject({
  design: explainerDesignSchema,
  durationInFrames: z.number().int().min(1),
  /** Gestaltungsprobe: Titel, Label und Text, die das Kontrollbild zeigt. */
  probe: z.strictObject({
    title: z.string().min(1),
    label: z.string().min(1),
    body: z.string().min(1),
  }),
  scenes: z.array(z.never()).max(0),
});

export type ExplainerProps = z.infer<typeof explainerPropsSchema>;
