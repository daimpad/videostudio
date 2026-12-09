import {z} from 'zod';
import {mediaInfoSchema} from './media';
import {SLUG_PATTERN} from './slug';

export const stepStateSchema = z.object({
  status: z.enum(['pending', 'done', 'failed']),
  finishedAt: z.string().optional(),
  durationMs: z.number().nonnegative().optional(),
  error: z.string().optional(),
});

export const projectSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(SLUG_PATTERN),
  name: z.string().min(1),
  createdAt: z.string(),
  /** Das Original. Es wird nur gelesen; der Fingerabdruck belegt, dass es unverändert ist. */
  source: z.object({
    path: z.string(),
    fileName: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    modifiedMs: z.number(),
    sha256: z.string().length(64),
  }),
  sourceInfo: mediaInfoSchema,
  workingInfo: mediaInfoSchema.nullable(),
  warnings: z.array(z.object({code: z.string(), message: z.string()})),
  steps: z.object({
    import: stepStateSchema,
    transcribe: stepStateSchema,
  }),
});

export type StepState = z.infer<typeof stepStateSchema>;
export type Project = z.infer<typeof projectSchema>;
