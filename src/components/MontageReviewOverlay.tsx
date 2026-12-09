import {AbsoluteFill, useCurrentFrame} from 'remotion';
import type {MontageProps} from '../shared/montageProps';

interface MontageReviewOverlayProps {
  review: NonNullable<MontageProps['review']>;
  clips: MontageProps['clips'];
}

const FONT = '"Segoe UI", Arial, sans-serif';
const WARNING_COLOR = '#D7263D';

/**
 * Kennzeichnung eines Entwurfs, dessen Schnittliste nicht freigegeben ist: ein durchgehender Schriftzug und darunter,
 * welcher Ausschnitt gerade läuft. So wird ein nicht freigegebener Zusammenschnitt nie für das fertige Video gehalten,
 * und beim Durchsehen lässt sich jede Stelle mit ihrer Kennung benennen.
 * Die Pixelwerte beziehen sich auf 1080 x 1920.
 */
export const MontageReviewOverlay: React.FC<MontageReviewOverlayProps> = ({review, clips}) => {
  const frame = useCurrentFrame();
  const position = clips.findIndex((clip) => frame >= clip.fromFrame && frame < clip.fromFrame + clip.durationInFrames);
  const current = position === -1 ? null : clips[position];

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
      {current === null ? null : (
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
          {`Ausschnitt ${position + 1} von ${clips.length} · ${current.id}`}
        </div>
      )}
    </AbsoluteFill>
  );
};
