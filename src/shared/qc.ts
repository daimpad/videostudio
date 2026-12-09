import {z} from 'zod';

/**
 * Bericht der Qualitätsprüfung zu einem fertigen Video, gespeichert unter analysis/<projekt>/<name>.qc.json.
 * Geprüft wird die fertige Datei selbst, nicht die Einstellungen, mit denen sie entstanden ist.
 */

/** "uebersprungen": Die Prüfung war nicht möglich oder nicht nötig, der Grund steht in `summary`. */
export const QC_STATUSES = ['ok', 'warnung', 'fehler', 'uebersprungen'] as const;
export type QcStatus = (typeof QC_STATUSES)[number];

export const QC_CHECK_IDS = ['format', 'ton', 'bildfehler', 'untertitel', 'bildausschnitt', 'einblendungen', 'ablauf'] as const;
export type QcCheckId = (typeof QC_CHECK_IDS)[number];

/** Überschriften der Prüfungen, so wie sie in Bericht und Oberfläche stehen. */
export const QC_LABELS: Record<QcCheckId, string> = {
  format: 'Dateiformat',
  ton: 'Ton',
  bildfehler: 'Schwarzbild und Standbild',
  untertitel: 'Untertitel',
  bildausschnitt: 'Bildausschnitt',
  einblendungen: 'Einblendungen',
  ablauf: 'Ablauf des Exports',
};

export const qcCheckSchema = z.object({
  id: z.enum(QC_CHECK_IDS),
  label: z.string(),
  status: z.enum(QC_STATUSES),
  /** Das Ergebnis in einem Satz. */
  summary: z.string(),
  /** Die einzelnen Befunde, je einer pro Eintrag. Leer, wenn es nichts zu melden gibt. */
  findings: z.array(z.string()),
  /** Messwerte zum Nachvollziehen. */
  values: z.record(z.string(), z.unknown()),
});

export const qcReportSchema = z.object({
  version: z.literal(1),
  project: z.string(),
  /** Dateiname des geprüften Videos. */
  exportFile: z.string(),
  exportVersion: z.number().int().positive(),
  createdAt: z.string(),
  durationMs: z.number().nonnegative(),
  /** Der schwerste Befund aller Prüfungen. */
  status: z.enum(['ok', 'warnung', 'fehler']),
  checks: z.array(qcCheckSchema),
});

/**
 * Bericht der Dateiprüfung: dieselben Prüfpunkte für ein Video, das nicht aus dem Studio stammt (zum Beispiel eine
 * Montage aus FFmpeg). Gespeichert als <name>.dateipruefung.json unter analysis/. Was nur ein Export des Studios
 * belegen kann, steht darin als übersprungen.
 */
export const fileQcReportSchema = z.strictObject({
  version: z.literal(1),
  /** Die geprüfte Datei mit ganzem Pfad. */
  file: z.string(),
  fileName: z.string(),
  createdAt: z.string(),
  durationMs: z.number().nonnegative(),
  /** Der schwerste Befund aller Prüfungen. */
  status: z.enum(['ok', 'warnung', 'fehler']),
  checks: z.array(qcCheckSchema),
});

export type QcCheck = z.infer<typeof qcCheckSchema>;
export type QcReport = z.infer<typeof qcReportSchema>;
export type FileQcReport = z.infer<typeof fileQcReportSchema>;

export function overallStatus(checks: readonly Pick<QcCheck, 'status'>[]): QcReport['status'] {
  if (checks.some((check) => check.status === 'fehler')) return 'fehler';
  if (checks.some((check) => check.status === 'warnung')) return 'warnung';
  return 'ok';
}

/** Das Gesamtergebnis in einem Satz, zum Beispiel "1 Fehler (Ton), 5 Prüfungen bestanden." */
export function qcHeadline(report: Pick<QcReport, 'checks'>): string {
  const labels = (status: QcStatus) => report.checks.filter((check) => check.status === status).map((check) => check.label);
  const failed = labels('fehler');
  const warned = labels('warnung');
  const skipped = labels('uebersprungen');
  const passed = labels('ok').length;
  if (failed.length === 0 && warned.length === 0 && skipped.length === 0) {
    return `Alle ${passed} Prüfungen bestanden.`;
  }
  const parts: string[] = [];
  if (failed.length > 0) parts.push(`${failed.length} Fehler (${failed.join(', ')})`);
  if (warned.length > 0) parts.push(`${warned.length} ${warned.length === 1 ? 'Hinweis' : 'Hinweise'} (${warned.join(', ')})`);
  if (passed > 0) parts.push(`${passed} ${passed === 1 ? 'Prüfung' : 'Prüfungen'} bestanden`);
  if (skipped.length > 0) parts.push(`${skipped.length} übersprungen (${skipped.join(', ')})`);
  return `${parts.join(', ')}.`;
}

const STATUS_MARKS: Record<QcStatus, string> = {ok: '[ok]', fehler: '[FEHLER]', warnung: '[Hinweis]', uebersprungen: '[--]'};

/** Der Bericht als Text für die Kommandozeile: eine Zeile je Prüfung, die Befunde eingerückt darunter. */
export function qcLines(report: Pick<QcReport, 'exportFile' | 'checks'>): string[] {
  const lines = [`Qualitätsprüfung von ${report.exportFile}: ${qcHeadline(report)}`];
  for (const check of report.checks) {
    lines.push(`  ${STATUS_MARKS[check.status].padEnd(9)} ${check.label}: ${check.summary}`);
    for (const finding of check.findings) lines.push(`              - ${finding}`);
  }
  return lines;
}
