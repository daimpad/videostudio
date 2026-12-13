import fs from 'node:fs/promises';
import path from 'node:path';
import {explainerDesignSchema, type ExplainerDesign} from '../shared/explainerDesign';
import {formatIssues} from '../shared/validation';

/** Liest die Gestaltung der Erklärfilme aus config/design-erklaerfilm.json. */
export async function loadExplainerDesign(root: string): Promise<ExplainerDesign> {
  const file = path.join(root, 'config', 'design-erklaerfilm.json');
  let content: string;
  try {
    content = await fs.readFile(file, 'utf8');
  } catch {
    throw new Error(`config/design-erklaerfilm.json fehlt oder ist nicht lesbar: ${file}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (error) {
    throw new Error(`config/design-erklaerfilm.json ist kein gültiges JSON: ${(error as Error).message}`);
  }
  const result = explainerDesignSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`config/design-erklaerfilm.json ist ungültig:\n${formatIssues(result.error)}`);
  }
  return result.data;
}
