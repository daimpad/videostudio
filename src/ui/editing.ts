import type {CutAnalysis} from '../shared/cutplan';
import {defaultEdit, type Edit, type Framing, type LowerThird, type TextOverlay, type Zoom} from '../shared/edit';
import {nextId, round2} from './format';

/** Neue Einträge für edit.json und kleine Helfer zum Bearbeiten der Listen darin. Alles ohne Seiteneffekte. */

/** Längster Text einer Texteinblendung (siehe textOverlaySchema). */
const OVERLAY_MAX_CHARS = 120;
/** Größte Vergrößerung, die edit.json zulässt (siehe zoomSchema). */
const MAX_SCALE = 4;

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * Ändert eine Korrektur die Zahl der Wörter eines Satzes? Dann passt ein vorhandener Schnittplan nicht mehr zum Transkript.
 * Gezählt wird wie im Transkript: Ein Wort ist, was zwischen Leerzeichen steht.
 */
export function changesWordCount(original: string, draft: string): boolean {
  const next = wordCount(draft);
  return next > 0 && next !== wordCount(original);
}

export function newTextOverlay(atSec: number, existing: {id: string}[]): TextOverlay {
  return {id: nextId('text', existing), text: 'Neuer Text', startSec: round2(atSec), durationSec: 3};
}

export function newLowerThird(atSec: number, existing: {id: string}[]): LowerThird {
  return {id: nextId('bauchbinde', existing), title: 'Name', subtitle: '', startSec: round2(atSec), durationSec: 5};
}

/** Ein Zoom von drei Sekunden, der vom Grundausschnitt aus ein Stück näher herangeht. */
export function newZoom(atSec: number, framing: Framing): Zoom {
  const startSec = round2(atSec);
  return {
    id: nextId('zoom', framing.zooms),
    startSec,
    endSec: round2(startSec + 3),
    scale: Math.min(MAX_SCALE, round2(framing.scale * 1.3)),
    focusX: framing.focusX,
    focusY: framing.focusY,
  };
}

/** Macht aus einer Idee der Claude-Analyse eine Texteinblendung. Sie lässt sich danach wie jede andere bearbeiten. */
export function overlayFromIdea(idea: CutAnalysis['overlays'][number], existing: {id: string}[]): TextOverlay {
  return {
    id: nextId('text', existing),
    text: idea.text.trim().slice(0, OVERLAY_MAX_CHARS),
    startSec: round2(idea.startSec),
    durationSec: round2(idea.durationSec),
  };
}

export const patchItem = <T extends {id: string}>(list: T[], id: string, patch: Partial<T>): T[] =>
  list.map((item) => (item.id === id ? {...item, ...patch} : item));

export const removeItem = <T extends {id: string}>(list: T[], id: string): T[] => list.filter((item) => item.id !== id);

/** Steht das Projekt noch auf den Vorgaben, also ohne eigene Gestaltung? */
export function isDefaultEdit(edit: Edit): boolean {
  const base = defaultEdit();
  return (
    Object.keys(edit.designOverrides).length === 0 &&
    edit.framing.scale === base.framing.scale &&
    edit.framing.focusX === base.framing.focusX &&
    edit.framing.focusY === base.framing.focusY &&
    edit.framing.zooms.length === 0 &&
    edit.captions.enabled === base.captions.enabled &&
    edit.lowerThirds.length === 0 &&
    edit.textOverlays.length === 0 &&
    edit.logo.enabled === base.logo.enabled
  );
}
