import type {CSSProperties} from 'react';
import {AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import {activeWordIndex, pageAtFrame, type CaptionPage} from '../shared/captions';
import {fontStack, type Design} from '../shared/design';

const CLAMP = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

/** Einblenden eines Untertitels: Deckkraft und Größe abhängig von der Zeit seit seinem Beginn. */
function entrance(animation: Design['captions']['animation'], localFrame: number, fps: number): {opacity: number; scale: number} {
  if (animation === 'none') return {opacity: 1, scale: 1};
  if (animation === 'fade') {
    return {opacity: interpolate(localFrame, [0, 0.13 * fps], [0, 1], CLAMP), scale: 1};
  }
  return {
    opacity: interpolate(localFrame, [0, 0.07 * fps], [0.4, 1], CLAMP),
    scale: interpolate(localFrame, [0, 0.2 * fps], [0.86, 1], {...CLAMP, easing: Easing.out(Easing.back(1.7))}),
  };
}

/**
 * Untertitel mit Hervorhebung des gerade gesprochenen Worts, im Schlagzeilen-Stil einer Montage einfarbige Blöcke.
 * Welche Wörter zusammen erscheinen, entscheidet src/shared/captions.ts. Hier wird nur gezeichnet.
 */
export const Captions: React.FC<{pages: CaptionPage[]; design: Design}> = ({pages, design}) => {
  const frame = useCurrentFrame();
  const {fps, height} = useVideoConfig();
  const current = pageAtFrame(pages, frame, fps);
  if (current === null) return null;

  const {page, localFrame} = current;
  const {captions, colors, safeArea} = design;
  const fontSize = captions.fontSize * page.scale;
  const active = activeWordIndex(page, frame / fps);
  const {opacity, scale} = entrance(captions.animation, localFrame, fps);

  const lineStyle: CSSProperties = {
    whiteSpace: 'pre',
    fontFamily: fontStack(captions.fontFamily),
    fontWeight: captions.fontWeight,
    fontSize,
    lineHeight: captions.lineHeight,
    // Ein Untertitel im Schlagzeilen-Stil bringt seine Farbe mit.
    color: page.color ?? colors.text,
    // Die Kontur liegt hinter der Füllung, sichtbar ist deshalb die halbe Strichbreite.
    WebkitTextStroke: captions.outlineWidth > 0 ? `${captions.outlineWidth * 2 * page.scale}px ${colors.outline}` : undefined,
    paintOrder: 'stroke fill',
    strokeLinejoin: 'round',
    // Schatten in der Konturfarbe mit 60 % Deckkraft. slice entfernt eine eventuell angegebene Deckkraft der Farbe.
    textShadow: captions.shadow ? `0 ${fontSize * 0.06}px ${fontSize * 0.2}px ${colors.outline.slice(0, 7)}99` : undefined,
  };

  const boxPadding = fontSize * 0.16;
  // Mit eigener Farbe ist der ganze Block einfarbig: Das gesprochene Wort wird dann nicht hervorgehoben.
  const activeStyle: CSSProperties =
    page.color !== undefined
      ? {}
      : captions.highlight === 'color'
      ? {color: colors.accent}
      : captions.highlight === 'box'
        ? {
            color: colors.accentText,
            backgroundColor: colors.accent,
            borderRadius: fontSize * 0.14,
            padding: `0 ${boxPadding}px`,
            margin: `0 ${-boxPadding}px`,
            WebkitTextStroke: '0',
            textShadow: 'none',
          }
        : {};

  let position = 0;
  return (
    <AbsoluteFill>
      <div
        style={{
          position: 'absolute',
          left: safeArea.left,
          right: safeArea.right,
          top: captions.positionY * height,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          translate: '0 -50%',
          scale: String(scale),
          opacity,
        }}
      >
        {page.lines.map((line, lineIndex) => (
          <div key={lineIndex} style={lineStyle}>
            {line.map((word, wordIndex) => {
              const isActive = position++ === active;
              return (
                <span key={wordIndex}>
                  <span style={isActive ? activeStyle : undefined}>{word.text}</span>
                  {wordIndex < line.length - 1 ? ' ' : ''}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </AbsoluteFill>
  );
};
