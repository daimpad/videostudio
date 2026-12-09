import {AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import type {Design} from '../shared/design';

/** Logo aus assets/logos in einer Ecke des sicheren Bereichs, über die ganze Länge des Videos. */
export const LogoOverlay: React.FC<{file: string; design: Design}> = ({file, design}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const {logo, safeArea} = design;

  const inFrames = logo.inSec * fps;
  const fadeIn =
    logo.animation === 'fade' && inFrames > 0
      ? interpolate(frame, [0, inFrames], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
      : 1;
  const onRight = logo.position.endsWith('right');
  const onTop = logo.position.startsWith('top');

  return (
    <AbsoluteFill>
      <Img
        src={staticFile(`logos/${file}`)}
        style={{
          position: 'absolute',
          [onRight ? 'right' : 'left']: onRight ? safeArea.right : safeArea.left,
          [onTop ? 'top' : 'bottom']: onTop ? safeArea.top : safeArea.bottom,
          width: logo.width,
          height: 'auto',
          opacity: logo.opacity * fadeIn,
        }}
      />
    </AbsoluteFill>
  );
};
