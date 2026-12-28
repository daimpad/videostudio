/**
 * Die Adressen der Bibliothek: `#bibliothek`, `#bibliothek/<folge>/<szene>`, `#anmerkungen` und `#erscheinungsbild`. Projekte und Montagen beginnen
 * mit `#/`, deshalb kann ein Projekt namens „bibliothek“ nicht mit ihr verwechselt werden.
 */
export type LibraryRoute = {view: 'bibliothek'} | {view: 'folge'; episode: string; scene: string | null} | {view: 'anmerkungen'} | {view: 'erscheinungsbild'};

/** null: Die Adresse gehört zu den Videos und Montagen. */
export function parseLibraryRoute(hash: string): LibraryRoute | null {
  const [area, ...rest] = hash.replace(/^#/, '').split('/');
  if (area === 'anmerkungen') return {view: 'anmerkungen'};
  if (area === 'erscheinungsbild') return {view: 'erscheinungsbild'};
  if (area !== 'bibliothek') return null;
  try {
    const [episode = '', scene = ''] = rest.map(decodeURIComponent);
    return episode === '' ? {view: 'bibliothek'} : {view: 'folge', episode, scene: scene === '' ? null : scene};
  } catch {
    // Eine von Hand verstümmelte Adresse führt zur Übersicht.
    return {view: 'bibliothek'};
  }
}

export const LIBRARY_HASH = '#bibliothek';
export const NOTES_HASH = '#anmerkungen';
export const BRAND_HASH = '#erscheinungsbild';
export const episodeHash = (episode: string, scene?: string): string =>
  [LIBRARY_HASH, encodeURIComponent(episode), ...(scene === undefined ? [] : [encodeURIComponent(scene)])].join('/');
