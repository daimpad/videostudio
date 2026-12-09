import {loadFont} from '@remotion/fonts';
import {staticFile} from 'remotion';
import type {Design} from '../shared/design';

const requested = new Set<string>();

/**
 * Lädt die Schriftdateien der Gestaltung aus assets/fonts.
 * Remotion wartet mit dem Rendern, bis sie da sind, sonst erschienen die ersten Bilder in einer Ersatzschrift.
 * Mehrfache Aufrufe sind unschädlich: Jede Datei wird nur einmal angefordert.
 */
export function loadDesignFonts(fonts: Design['fonts']): void {
  for (const font of fonts) {
    const key = [font.family, font.file, font.weight, font.style].join('|');
    if (requested.has(key)) continue;
    requested.add(key);
    loadFont({
      family: font.family,
      url: staticFile(`fonts/${font.file}`),
      weight: font.weight,
      style: font.style,
      unicodeRange: font.unicodeRange,
    }).catch(() => {
      // loadFont bricht das Rendern selbst mit einer verständlichen Meldung ab.
    });
  }
}
