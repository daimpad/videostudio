import fs from 'node:fs/promises';
import path from 'node:path';
import {exportReportSchema, type ExportReport} from '../../shared/exportReport';
import {qcReportSchema, type QcReport} from '../../shared/qc';
import {projectPaths} from '../paths';

/**
 * Die gerenderten Videos eines Projekts: fertige Exporte in output/<projekt>/, Entwürfe und Schnittvorschauen
 * im Projektordner. Gelistet wird nur, was der Export selbst so benannt hat, damit nie eine andere Datei herausgegeben wird.
 */

export type OutputKind = 'final' | 'entwurf' | 'schnittvorschau';

export interface OutputEntry {
  kind: OutputKind;
  fileName: string;
  /** Voller Pfad der Datei. */
  file: string;
  sizeBytes: number;
  modifiedAt: string;
  /** Der Exportbericht aus analysis/<projekt>/, falls er vorhanden und lesbar ist. */
  report: ExportReport | null;
  /** Der Bericht der Qualitätsprüfung, falls das Video geprüft wurde. Entwürfe werden nicht geprüft. */
  qc: QcReport | null;
}

async function readReport(file: string): Promise<ExportReport | null> {
  try {
    const result = exportReportSchema.safeParse(JSON.parse(await fs.readFile(file, 'utf8')));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

async function readQc(file: string): Promise<QcReport | null> {
  try {
    const result = qcReportSchema.safeParse(JSON.parse(await fs.readFile(file, 'utf8')));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

async function collect(kind: OutputKind, dir: string, prefix: string, analysisDir: string): Promise<OutputEntry[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  // Projektkennungen bestehen nur aus Kleinbuchstaben, Ziffern und Bindestrichen, die Vorsilbe braucht deshalb keine Maskierung.
  const pattern = new RegExp(`^${prefix}-v(\\d+)\\.mp4$`);
  const entries: OutputEntry[] = [];
  for (const fileName of names) {
    if (!pattern.test(fileName)) continue;
    const file = path.join(dir, fileName);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat || !stat.isFile()) continue;
    entries.push({
      kind,
      fileName,
      file,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      report: await readReport(path.join(analysisDir, fileName.replace(/\.mp4$/, '.export.json'))),
      qc: kind === 'final' ? await readQc(path.join(analysisDir, fileName.replace(/\.mp4$/, '.qc.json'))) : null,
    });
  }
  return entries;
}

/** Alle gerenderten Videos eines Projekts, neueste zuerst. */
export async function listOutputs(root: string, slug: string): Promise<OutputEntry[]> {
  const paths = projectPaths(root, slug);
  const entries = [
    ...(await collect('final', paths.outputDir, slug, paths.analysisDir)),
    ...(await collect('entwurf', paths.rendersDir, `${slug}-entwurf`, paths.analysisDir)),
    ...(await collect('schnittvorschau', paths.rendersDir, `${slug}-schnittvorschau`, paths.analysisDir)),
  ];
  return entries.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || b.fileName.localeCompare(a.fileName));
}
