import {createContext, useContext} from 'react';
import {AbsoluteFill} from 'remotion';
import type {ExplainerDesign} from '../../shared/explainerDesign';
import {cameraTransform, interpolateView, type View} from '../../shared/explainerMotion';
import {EXPLAINER_FORMAT} from '../../shared/format';
import {type Timing, useProgress} from './zeit';

/** Vergrößerung der Kamera, für Zeichenflächen, die ihre Linienstärke behalten (Zeichen.tsx). */
const ZoomContext = createContext(1);

export function useCameraZoom(): number {
  return useContext(ZoomContext);
}

/**
 * Kamera über einer gemeinsamen Bildwelt in den Koordinaten 1920 × 1080. Fährt auf der Hauskurve von from nach to,
 * ohne eigene Dauer in design.motion.cameraSec (1 s).
 * Ohne Fahrt (to fehlt) steht sie still. Keine Bewegungsunschärfe. Eine CSS-Vergrößerung würde auch die Linien
 * dicker machen; Zeichenflächen heben sie deshalb auf und vergrößern ihren Inhalt als SVG-Transformation, die
 * vector-effect: non-scaling-stroke beachtet.
 */
export const Kamera: React.FC<{
  design: ExplainerDesign;
  from?: View;
  to?: View;
  children: React.ReactNode;
} & Timing> = ({design, from = {x: 960, y: 540, zoom: 1}, to, children, ...timing}) => {
  const p = useProgress(design, {atSec: timing.atSec, durSec: timing.durSec ?? design.motion.cameraSec});
  const view = to ? interpolateView(from, to, p) : from;
  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      <div
        data-baustein="kamera"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: EXPLAINER_FORMAT.width,
          height: EXPLAINER_FORMAT.height,
          transformOrigin: '0 0',
          transform: cameraTransform(view, EXPLAINER_FORMAT.width, EXPLAINER_FORMAT.height),
        }}
      >
        <ZoomContext.Provider value={view.zoom}>{children}</ZoomContext.Provider>
      </div>
    </AbsoluteFill>
  );
};
