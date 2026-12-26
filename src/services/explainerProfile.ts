import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {explainerProfileSchema, profileFiles, type ExplainerProfile, type ExplainerProfileMark} from '../shared/explainerProfile';

export interface LoadedExplainerProfile {
  file: string;
  profile: ExplainerProfile;
  /** Kennung und Stand, wie sie in den Szenendateien stehen. */
  mark: ExplainerProfileMark;
  /** Vollständiger Pfad einer Datei, die das Profil nennt. */
  resolve: (name: string) => string;
}

/** Liest ein CI-Profil und prüft, dass seine Dateien da sind. Gelesen werden sie, wo sie liegen, nie kopiert. */
export async function loadExplainerProfile(profileFile: string): Promise<LoadedExplainerProfile> {
  const file = path.resolve(profileFile);
  const raw = await fs.readFile(file).catch(() => null);
  if (raw === null) throw new Error(`Das CI-Profil gibt es nicht unter ${file}.`);
  let data: unknown;
  try {
    data = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new Error(`Das CI-Profil ${file} ist kein gültiges JSON.`);
  }
  const parsed = explainerProfileSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(`Das CI-Profil ${file} ist unvollständig oder falsch:\n${parsed.error.issues.map((issue) => `  ${issue.path.join('.') || 'Profil'}: ${issue.message}`).join('\n')}`);
  }
  const resolve = (name: string) => path.resolve(path.dirname(file), name);
  // Derselbe Stand wie in dem Werkzeug, das die Szenendateien zeichnet: Prüfsumme über das Profil und seine Dateien.
  const state = createHash('sha256').update(raw);
  for (const name of profileFiles(parsed.data)) {
    const content = await fs.readFile(resolve(name)).catch(() => null);
    if (content === null) throw new Error(`Das CI-Profil nennt die Datei ${name}, es gibt sie nicht unter ${resolve(name)}.`);
    state.update(content);
  }
  return {file, profile: parsed.data, mark: {id: parsed.data.id, state: state.digest('hex').slice(0, 16)}, resolve};
}
