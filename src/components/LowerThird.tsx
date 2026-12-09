import type {CSSProperties} from 'react';
import {AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import {fontStack, type Design} from '../shared/design';

const CLAMP = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

interface LowerThirdProps {
  title: string;
  subtitle: string;
  /** Gesamte Einblenddauer. Die Komponente steht in einer Sequence, Bild 0 ist ihr Beginn. */
  durationInFrames: number;
  design: Design;
}

/** Bauchbinde: Name und Funktion auf einer Fläche mit Akzentbalken, mit Ein- und Ausblendung. */
export const LowerThird: React.FC<LowerThirdProps> = ({title, subtitle, durationInFrames, design}) => {
  const frame = useCurrentFrame();
  const {fps, width} = useVideoConfig();
  const {lowerThird, colors, safeArea} = design;

  const animated = lowerThird.animation !== 'none';
  const inFrames = lowerThird.inSec * fps;
  const outFrames = lowerThird.outSec * fps;
  const entered =
    animated && inFrames > 0 ? interpolate(frame, [0, inFrames], [0, 1], {...CLAMP, easing: Easing.out(Easing.cubic)}) : 1;
  const remaining =
    animated && outFrames > 0
      ? interpolate(frame, [durationInFrames - outFrames, durationInFrames], [1, 0], {...CLAMP, easing: Easing.in(Easing.cubic)})
      : 1;
  /** 0 = unsichtbar, 1 = steht vollständig. */
  const visible = Math.min(entered, remaining);

  const onRight = lowerThird.position.endsWith('right');
  const onTop = lowerThird.position.startsWith('top');
  const maxWidth = Math.min(lowerThird.maxWidth, width - safeArea.left - safeArea.right);

  const motion: CSSProperties = {};
  if (lowerThird.animation === 'slide') {
    const distance = (1 - visible) * (maxWidth + Math.max(safeArea.left, safeArea.right));
    motion.translate = `${onRight ? distance : -distance}px 0`;
    motion.opacity = interpolate(visible, [0, 0.35], [0, 1], CLAMP);
  } else if (lowerThird.animation === 'wipe') {
    const hidden = (1 - visible) * 100;
    motion.clipPath = onRight ? `inset(0 0 0 ${hidden}%)` : `inset(0 ${hidden}% 0 0)`;
  } else if (lowerThird.animation === 'fade') {
    motion.opacity = visible;
  }

  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          [onRight ? 'right' : 'left']: onRight ? safeArea.right : safeArea.left,
          [onTop ? 'top' : 'bottom']: onTop ? safeArea.top : safeArea.bottom,
          maxWidth,
          display: 'flex',
          borderRadius: lowerThird.cornerRadius,
          overflow: 'hidden',
          fontFamily: fontStack(lowerThird.fontFamily),
          ...motion,
        }}
      >
        <div style={{flex: 'none', width: lowerThird.barWidth, backgroundColor: colors.accent}} />
        <div
          style={{
            backgroundColor: colors.panel,
            color: colors.panelText,
            padding: `${lowerThird.paddingY}px ${lowerThird.paddingX}px`,
            minWidth: 0,
            overflowWrap: 'break-word',
          }}
        >
          <div style={{fontSize: lowerThird.titleSize, fontWeight: lowerThird.titleWeight, lineHeight: 1.2}}>{title}</div>
          {subtitle.trim() === '' ? null : (
            <div style={{fontSize: lowerThird.subtitleSize, fontWeight: lowerThird.subtitleWeight, lineHeight: 1.3, opacity: 0.85}}>
              {subtitle}
            </div>
          )}
        </div>
      </div>
    </AbsoluteFill>
  );
};
