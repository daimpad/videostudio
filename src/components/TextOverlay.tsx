import type {CSSProperties} from 'react';
import {AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import {fontStack, type Design} from '../shared/design';

const CLAMP = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

interface TextOverlayProps {
  text: string;
  /** Gesamte Einblenddauer. Die Komponente steht in einer Sequence, Bild 0 ist ihr Beginn. */
  durationInFrames: number;
  design: Design;
}

/**
 * Texteinblendung: ein kurzer Text mittig über dem Video, mit Ein- und Ausblendung.
 * Aussehen und Bewegung kommen aus der Gestaltung (textOverlay), der Text und die Zeit aus edit.json.
 */
export const TextOverlay: React.FC<TextOverlayProps> = ({text, durationInFrames, design}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const {textOverlay, captions, colors, safeArea} = design;

  const animated = textOverlay.animation !== 'none';
  const inFrames = textOverlay.inSec * fps;
  const outFrames = textOverlay.outSec * fps;
  const entered = animated && inFrames > 0 ? interpolate(frame, [0, inFrames], [0, 1], CLAMP) : 1;
  const remaining = animated && outFrames > 0 ? interpolate(frame, [durationInFrames - outFrames, durationInFrames], [1, 0], CLAMP) : 1;

  const motion: CSSProperties = {};
  if (textOverlay.animation === 'fade') {
    motion.opacity = Math.min(entered, remaining);
  } else if (textOverlay.animation === 'pop') {
    motion.opacity = Math.min(interpolate(entered, [0, 0.4], [0, 1], CLAMP), remaining);
    motion.scale = String(interpolate(entered, [0, 1], [0.86, 1], {...CLAMP, easing: Easing.out(Easing.back(1.7))}));
  } else if (textOverlay.animation === 'slide') {
    const eased = interpolate(entered, [0, 1], [0, 1], {...CLAMP, easing: Easing.out(Easing.cubic)});
    motion.opacity = Math.min(entered, remaining);
    motion.translate = `0 ${(1 - eased) * 48}px`;
  }

  const surface: CSSProperties =
    textOverlay.background === 'none'
      ? {
          color: colors.text,
          // Ohne Fläche braucht der Text dieselbe Kontur wie die Untertitel, sonst ist er auf hellem Bild nicht lesbar.
          WebkitTextStroke: captions.outlineWidth > 0 ? `${captions.outlineWidth * 2}px ${colors.outline}` : undefined,
          paintOrder: 'stroke fill',
          strokeLinejoin: 'round',
          textShadow: captions.shadow
            ? `0 ${textOverlay.fontSize * 0.06}px ${textOverlay.fontSize * 0.2}px ${colors.outline.slice(0, 7)}99`
            : undefined,
        }
      : {
          backgroundColor: textOverlay.background === 'accent' ? colors.accent : colors.panel,
          color: textOverlay.background === 'accent' ? colors.accentText : colors.panelText,
          padding: `${textOverlay.paddingY}px ${textOverlay.paddingX}px`,
          borderRadius: textOverlay.cornerRadius,
        };

  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left: safeArea.left,
          right: safeArea.right,
          top: textOverlay.positionY * height,
          translate: '0 -50%',
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            maxWidth: Math.min(textOverlay.maxWidth, width - safeArea.left - safeArea.right),
            fontFamily: fontStack(textOverlay.fontFamily),
            fontWeight: textOverlay.fontWeight,
            fontSize: textOverlay.fontSize,
            lineHeight: textOverlay.lineHeight,
            textAlign: 'center',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'break-word',
            ...surface,
            ...motion,
          }}
        >
          {text}
        </div>
      </div>
    </AbsoluteFill>
  );
};
