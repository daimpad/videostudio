import {createContext, useContext, useSyncExternalStore} from 'react';
import type {Timeline} from '../shared/timeline';
import {mapTimeClamped, sourceSecAtFrame} from '../shared/timeline';

/**
 * Die Stelle, an der die Vorschau gerade steht. Der Player meldet sie bei jedem Bild.
 * Sie liegt bewusst außerhalb des React-Zustands: Sonst würde die ganze Oberfläche 30-mal pro Sekunde neu gezeichnet.
 * Wer sie braucht, abonniert genau den Wert, den er anzeigt.
 */
export interface Playhead {
  subscribe(listener: () => void): () => void;
  frame(): number;
  set(frame: number): void;
}

export function createPlayhead(): Playhead {
  let current = 0;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    frame: () => current,
    set(frame) {
      if (frame === current) return;
      current = frame;
      for (const listener of listeners) listener();
    },
  };
}

/** Das Bild des fertigen Videos, an dem eine Zeit der Arbeitskopie zu sehen ist. Entfernte Zeiten landen an ihrer Schnittstelle. */
export const frameOfSourceSec = (timeline: Timeline, sourceSec: number) =>
  Math.min(timeline.durationInFrames - 1, Math.max(0, Math.round(mapTimeClamped(timeline, sourceSec) * timeline.fps)));

/** Was die Bereiche von der Vorschau brauchen: die Abspielposition lesen und setzen, jeweils in der Zeit der Arbeitskopie. */
export interface MonitorControl {
  playhead: Playhead;
  /** Die Zeitleiste, die die Vorschau gerade zeigt. null, solange kein Projekt geladen ist. */
  timeline: Timeline | null;
  /** Springt zu einer Zeit der Arbeitskopie. Liegt sie in einem Schnitt, landet die Vorschau an der Schnittstelle. */
  seek(sourceSec: number, options?: {play?: boolean}): void;
  /** Die Zeit der Arbeitskopie, die gerade zu sehen ist. */
  sourceSec(): number;
}

export const MonitorContext = createContext<MonitorControl | null>(null);

export function useMonitor(): MonitorControl {
  const monitor = useContext(MonitorContext);
  if (monitor === null) throw new Error('Die Vorschau ist hier nicht verfügbar.');
  return monitor;
}

/**
 * Ein aus der Abspielposition abgeleiteter Wert. Die Komponente wird nur neu gezeichnet, wenn sich dieser Wert ändert,
 * zum Beispiel wenn der nächste Satz beginnt, nicht bei jedem Bild.
 */
export function usePlayheadValue<T extends string | number | boolean | null>(select: (sourceSec: number, frame: number) => T): T {
  const {playhead, timeline} = useMonitor();
  const read = () => {
    const frame = playhead.frame();
    return select(timeline === null ? 0 : sourceSecAtFrame(timeline, frame), frame);
  };
  return useSyncExternalStore(playhead.subscribe, read, read);
}
