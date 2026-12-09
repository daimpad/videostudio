import fs from 'node:fs/promises';
import path from 'node:path';
import {studioConfigSchema, type StudioConfig} from '../shared/config';
import {formatIssues} from '../shared/validation';

export async function loadStudioConfig(root: string): Promise<StudioConfig> {
  const file = path.join(root, 'config', 'studio.json');
  let content: string;
  try {
    content = await fs.readFile(file, 'utf8');
  } catch {
    throw new Error(`Konfigurationsdatei fehlt oder ist nicht lesbar: ${file}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (error) {
    throw new Error(`config/studio.json ist kein gültiges JSON: ${(error as Error).message}`);
  }
  const result = studioConfigSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`config/studio.json ist ungültig:\n${formatIssues(result.error)}`);
  }
  return result.data;
}
