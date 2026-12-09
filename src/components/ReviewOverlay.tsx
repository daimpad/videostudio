import {AbsoluteFill, useCurrentFrame, useVideoConfig} from 'remotion';
import type {TalkingHeadProps} from '../shared/renderProps';

interface ReviewOverlayProps {
  review: NonNullable<TalkingHeadProps['review']>;
}

/** So lange bleibt die Marke nach einem Schnitt stehen. */
const MARKER_SEC = 0.8;
const FONT = '"Segoe UI", Arial, sans-serif';
const WARNING_COLOR = '#D7263D';

/**
 * Kennzeichnung der Schnittvorschau: ein durchgehender Schriftzug und an jedem Schnitt eine Marke
 * mit den Nummern der Vorschläge. So wird ein nicht freigegebener Schnitt nie für das fertige Video gehalten,
 * und beim Durchsehen ist klar, welcher Vorschlag gerade gewirkt hat.
 * Die Pixelwerte beziehen sich auf 1080 x 1920.
 */
export const ReviewOverlay: React.FC<ReviewOverlayProps> = ({review}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const markerFrames = Math.round(MARKER_SEC * fps);
  // Folgen zwei Schnitte dicht aufeinander, zählt der jüngere.
  const active = [...review.cuts].reverse().find((cut) => frame >= cut.atFrame && frame < cut.atFrame + markerFrames);

  return (
    <AbsoluteFill style={{fontFamily: FONT, color: '#FFFFFF', pointerEvents: 'none'}}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          height: 84,
          backgroundColor: WARNING_COLOR,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 38,
          fontWeight: 700,
          letterSpacing: 1,
        }}
      >
        {review.label}
      </div>
      {active === undefined ? null : (
        <div
          style={{
            position: 'absolute',
            left: 40,
            top: 124,
            padding: '14px 26px',
            borderRadius: 12,
            backgroundColor: 'rgba(0, 0, 0, 0.78)',
            border: `4px solid ${WARNING_COLOR}`,
            fontSize: 40,
            fontWeight: 700,
          }}
        >
          {`✂ ${active.ids.join(' + ')} · −${(active.removedFrames / fps).toFixed(1).replace('.', ',')} s`}
        </div>
      )}
    </AbsoluteFill>
  );
};
