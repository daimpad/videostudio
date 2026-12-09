import {STEP_IDS, type StepId} from './steps';

/**
 * Projekt und Schritt stehen in der Adresse (`#/<projekt>/<schritt>`). So macht ein Neuladen an derselben Stelle weiter,
 * und Zurück und Vor des Browsers wechseln zwischen den besuchten Schritten.
 */

export interface Route {
  /** null: die Projektliste. */
  slug: string | null;
  /** null: Die Adresse nennt keinen bekannten Schritt. */
  step: StepId | null;
}

export function parseRoute(hash: string): Route {
  const [rawSlug = '', rawStep = ''] = hash.replace(/^#\/?/, '').split('/');
  if (rawSlug === '') return {slug: null, step: null};
  let slug: string;
  try {
    slug = decodeURIComponent(rawSlug);
  } catch {
    // Eine von Hand verstümmelte Adresse führt zur Projektliste, nicht zu einem Absturz.
    return {slug: null, step: null};
  }
  return {slug, step: (STEP_IDS as readonly string[]).includes(rawStep) ? (rawStep as StepId) : null};
}

export const routeHash = (slug: string | null, step: StepId): string => (slug === null ? '#/' : `#/${encodeURIComponent(slug)}/${step}`);
