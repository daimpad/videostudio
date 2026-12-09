import type {z} from 'zod';

/** Formatiert Prüffehler so, dass das betroffene Feld sofort erkennbar ist. */
export function formatIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `- ${issue.path.join('.') || '(Wurzel)'}: ${issue.message}`).join('\n');
}
