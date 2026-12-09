import fs from 'node:fs/promises';
import {transcriptSchema, type Transcript} from '../../shared/transcript';
import {formatIssues} from '../../shared/validation';
import {projectPaths} from '../paths';

/** Das Transkript eines Projekts, oder null, wenn noch nicht transkribiert wurde. */
export async function loadTranscript(root: string, slug: string): Promise<Transcript | null> {
  let content: string;
  try {
    content = await fs.readFile(projectPaths(root, slug).transcriptJson, 'utf8');
  } catch {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch (error) {
    throw new Error(`transcript.json von "${slug}" ist kein gültiges JSON: ${(error as Error).message}`);
  }
  const result = transcriptSchema.safeParse(json);
  if (!result.success) {
    throw new Error(`transcript.json von "${slug}" ist ungültig:\n${formatIssues(result.error)}`);
  }
  return result.data;
}
