import fs from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import type {BrandProfile, BrandProfileFiles, BrandSaved, BrandSaveRequest} from '../../shared/brand';
import {isInside} from '../paths';
import {runTool, type ToolCall} from './python';

/**
 * Erscheinungsbilder anderer Organisationen. Die Seite zum Einstellen und ihre Regeln gehören zum Repository des Erscheinungsbilds,
 * das neben dem Ordner der Erklärfilme liegt; die Profile liegen bei den Erklärfilmen. Geprüft und geschrieben werden sie dort von
 * ci_editor.py, das Studio reicht nur weiter.
 */

const CI_NAME = 'nozilla-ci';
export const BRAND_PAGE = 'ci/ci-editor.html';
/** Was die Seite aus dem Ordner des Erscheinungsbilds lesen darf. */
const OPEN = /^(?:ci|project|profil)\/|^design-system\.(?:css|js)$/;

/** Der Ordner des Erscheinungsbilds. Dieselbe Regel gilt in den Werkzeugen der Erklärfilme. */
export const brandFolder = (folder: string, env: NodeJS.ProcessEnv = process.env): string => env.NOZILLA_CI || path.join(path.dirname(folder), CI_NAME);

export const hasBrandPage = (dir: string): Promise<boolean> => fs.stat(path.join(dir, BRAND_PAGE)).then((stat) => stat.isFile(), () => false);

/** Eine Datei der Seite, oder null, wenn sie nicht dazugehört oder über eine Verknüpfung aus dem Ordner hinausführt. */
export async function brandFile(dir: string, name: string): Promise<string | null> {
  if (!OPEN.test(name) || name.split(/[/\\]/).includes('..')) return null;
  const [base, file] = await Promise.all([dir, path.join(dir, name)].map((entry) => fs.realpath(entry).catch(() => null)));
  return base !== null && file !== null && isInside(base, file) ? file : null;
}

export type BrandTool = (call: ToolCall) => Promise<string[]>;

/** Unter dieser Kennung liegt schon ein anderer Stand. Ersetzt wird er nur, wenn die Anfrage ihn nennt. */
export class BrandExistsError extends Error {
  constructor(message: string, readonly state: string) {
    super(message);
    this.name = 'BrandExistsError';
  }
}

const profileSchema = z.object({id: z.string(), name: z.string(), stand: z.string()});
const listSchema = z.object({profile: z.array(profileSchema)});
const versionsSchema = z.array(z.object({id: z.string(), zeit: z.string()})).optional();
const filesSchema = z.object({stand: z.string(), dateien: z.record(z.string(), z.string()), frueher: versionsSchema});
const savedSchema = z.object({id: z.string(), stand: z.string(), ordner: z.string(), profile: z.array(profileSchema), frueher: versionsSchema});
const refusalSchema = z.object({fehlt: z.string().optional(), ungueltig: z.string().optional(), vorhanden: z.string().optional()});

async function ask<T>(tool: BrandTool, folder: string, args: string[], schema: z.ZodType<T>, input?: string): Promise<T> {
  const lines = await tool({folder, tool: 'ci_editor.py', args, input});
  let answer: unknown = null;
  try {
    answer = JSON.parse(lines.at(-1) ?? '');
  } catch {
    // Ein älterer Stand des Werkzeugs antwortet anders, das meldet die Prüfung unten.
  }
  const {fehlt, ungueltig, vorhanden} = refusalSchema.safeParse(answer).data ?? {};
  if (fehlt !== undefined) throw new Error(`Für die Profile fehlt noch ein Programm. Bitte einmal in der Eingabeaufforderung ausführen:\n${fehlt}`);
  if (ungueltig !== undefined) throw vorhanden === undefined ? new Error(ungueltig) : new BrandExistsError(ungueltig, vorhanden);
  const parsed = schema.safeParse(answer);
  if (!parsed.success) throw new Error('Das Werkzeug für die Profile antwortet unverständlich. Bitte den Ordner der Erklärfilme auf den neuesten Stand bringen.');
  return parsed.data;
}

export const listBrandProfiles = async (folder: string, tool: BrandTool = runTool): Promise<BrandProfile[]> => (await ask(tool, folder, ['liste'], listSchema)).profile;

/** `version` nennt eine frühere Fassung, null das gespeicherte Profil. */
export const readBrandProfile = (folder: string, id: string, version: string | null, tool: BrandTool = runTool): Promise<BrandProfileFiles> =>
  // „--“: Eine Kennung, die mit einem Strich beginnt, ist keine Angabe für das Werkzeug.
  ask(tool, folder, ['hole', '--', id, ...(version === null ? [] : [version])], filesSchema);

export const saveBrandProfile = (folder: string, request: BrandSaveRequest, tool: BrandTool = runTool): Promise<BrandSaved> =>
  ask(tool, folder, ['speichern'], savedSchema, JSON.stringify(request));
