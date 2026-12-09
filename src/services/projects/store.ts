import fs from 'node:fs/promises';
import path from 'node:path';
import {projectSchema, type Project} from '../../shared/project';
import {slugify} from '../../shared/slug';
import {formatIssues} from '../../shared/validation';
import {writeJsonAtomic} from '../files';
import {projectPaths} from '../paths';

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/** Kennung für ein neues Projekt. Ist der Name schon vergeben, wird durchnummeriert statt überschrieben. */
export async function uniqueSlug(root: string, name: string): Promise<string> {
  const base = slugify(name);
  for (let attempt = 1; ; attempt++) {
    const candidate = attempt === 1 ? base : `${base}-${attempt}`;
    if (!(await exists(projectPaths(root, candidate).dir))) return candidate;
  }
}

export async function saveProject(root: string, project: Project): Promise<void> {
  const valid = projectSchema.parse(project);
  await writeJsonAtomic(projectPaths(root, valid.id).projectFile, valid);
}

export async function loadProject(root: string, slug: string): Promise<Project> {
  const file = projectPaths(root, slug).projectFile;
  let content: string;
  try {
    content = await fs.readFile(file, 'utf8');
  } catch {
    throw new Error(`Projekt nicht gefunden: ${slug}`);
  }
  const result = projectSchema.safeParse(JSON.parse(content));
  if (!result.success) {
    throw new Error(`project.json von "${slug}" ist ungültig:\n${formatIssues(result.error)}`);
  }
  return result.data;
}

/** Alle Projekte mit lesbarer project.json, neueste zuerst. */
export async function listProjects(root: string): Promise<Project[]> {
  const projectsDir = path.join(root, 'projects');
  let entries: string[];
  try {
    entries = await fs.readdir(projectsDir);
  } catch {
    return [];
  }
  const projects: Project[] = [];
  for (const entry of entries) {
    try {
      projects.push(await loadProject(root, entry));
    } catch {
      // Ordner ohne gültige project.json (z. B. .gitkeep) gehören nicht zur Liste.
    }
  }
  return projects.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
