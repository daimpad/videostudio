import {useCurrentFrame, useVideoConfig} from 'remotion';
import type {ExplainerDesign} from '../../shared/explainerDesign';
import {easedProgress} from '../../shared/explainerMotion';

/** Zeitpunkt und Dauer einer Bewegung in Sekunden. Ohne Dauer gilt die Auftrittsdauer der Gestaltung. */
export type Timing = {atSec?: number; durSec?: number};

/** Weganteil 0 bis 1 einer Bewegung auf der Hauskurve. */
export function useProgress(design: ExplainerDesign, {atSec = 0, durSec}: Timing): number {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  return easedProgress({frame, fps, atSec, durSec: durSec ?? design.motion.inSec, easing: design.motion.easing});
}

/** Ist der Zeitpunkt erreicht? Für harte Zustandswechsel ohne Übergang. */
export function useReached(atSec: number | undefined): boolean {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  return atSec !== undefined && frame >= Math.round(atSec * fps);
}

/** Auftritt: ein kurzes Stück von unten herein, dabei sichtbar werdend. Kein Federn, kein Skalieren aus dem Nichts. */
export function entrance(progress: number, distance = 24): React.CSSProperties {
  return {opacity: progress, transform: `translateY(${Math.round((1 - progress) * distance * 100) / 100}px)`};
}
