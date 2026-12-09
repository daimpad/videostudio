import type {CSSProperties, ReactNode} from 'react';
import {AbsoluteFill, Img, useCurrentFrame, useVideoConfig} from 'remotion';
import {clipLook, cssFilter, imageState, vignetteBackground, type PlacedImage} from '../shared/montageEffects';
import type {MontageProps} from '../shared/montageProps';
import {VideoLayer} from './VideoLayer';

type Clip = MontageProps['clips'][number];

/**
 * Farbversatz: Rot rückt nach links, Blau nach rechts, Grün bleibt. Der Browser rechnet das als SVG-Filter,
 * die drei Farbkanäle werden einzeln verschoben und wieder zusammengesetzt.
 */
const ColorShift: React.FC<{id: string; px: number}> = ({id, px}) => (
  <svg width="0" height="0" style={{position: 'absolute'}}>
    <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="rot" />
      <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="gruen" />
      <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="blau" />
      <feOffset in="rot" dx={-px} dy="0" result="rot-versetzt" />
      <feOffset in="blau" dx={px} dy="0" result="blau-versetzt" />
      <feBlend in="rot-versetzt" in2="gruen" mode="screen" result="rot-gruen" />
      <feBlend in="rot-gruen" in2="blau-versetzt" mode="screen" />
    </filter>
  </svg>
);

/** Ein Bild über dem Video. Es ist immer eingehängt, damit es geladen ist, bevor es erscheint. */
const ClipImage: React.FC<{image: PlacedImage & {src: string}; tSec: number}> = ({image, tSec}) => {
  const {width, height} = useVideoConfig();
  const state = imageState(image, tSec, {width, height});
  const style: CSSProperties = {
    position: 'absolute',
    boxSizing: 'content-box',
    width: image.width,
    height: image.height,
    border: image.borderPx > 0 ? `${image.borderPx}px solid #ffffff` : undefined,
    ...(state === null
      ? {left: 0, top: 0, visibility: 'hidden'}
      : {
          left: state.centerX - image.width / 2 - image.borderPx,
          top: state.centerY - image.height / 2 - image.borderPx,
          scale: String(state.scale),
          opacity: state.opacity,
        }),
  };
  return <Img src={image.src} style={style} />;
};

/**
 * Ein Ausschnitt der Montage mit allem, was an ihm hängt. Von unten nach oben: das Video mit Farbfilter,
 * die Vignette, die Bilder, der Blitz. Zoomfahrt und Zoom-Schlag vergrößern das Video und die Bilder,
 * die den Zoom mitmachen sollen. Die Vignette bleibt dabei am Rahmen wie bei einem Objektiv: Sie dunkelt auch
 * bei starker Vergrößerung die Ecken des fertigen Bildes ab, und zwar nur das Video, nicht die Bilder darüber.
 * Deshalb wird zweimal mit derselben Transformation vergrößert, unter und über der Vignette.
 * Der Farbversatz trifft Video und Bilder zusammen.
 * Was an einem Bild zu sehen ist, rechnet src/shared/montageEffects.ts. Hier wird nur gezeichnet.
 */
export const MontageClipLayer: React.FC<{clip: Clip; backdrop: ReactNode}> = ({clip, backdrop}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  const tSec = frame / fps;
  const look = clipLook(clip.effects ?? [], tSec, {width, height});
  const images = clip.images ?? [];
  const filter = cssFilter(look);
  const shiftId = `farbversatz-${clip.id}-${clip.fromFrame}`;
  const zoomed = look.scale !== 1 || look.translateX !== 0 || look.translateY !== 0;
  const zoom: CSSProperties | undefined = zoomed
    ? {transformOrigin: '0 0', transform: `translate(${look.translateX}px, ${look.translateY}px) scale(${look.scale})`}
    : undefined;
  const zoomedImages = images.filter((image) => image.withZoom);

  return (
    <AbsoluteFill style={{overflow: 'hidden', backgroundColor: '#000'}}>
      {look.shiftPx > 0 ? <ColorShift id={shiftId} px={look.shiftPx} /> : null}
      <AbsoluteFill style={look.shiftPx > 0 ? {filter: `url(#${shiftId})`} : undefined}>
        <AbsoluteFill style={zoom}>
          <AbsoluteFill style={filter === null ? undefined : {filter}}>
            {clip.videoSrc === null ? (
              backdrop
            ) : (
              <VideoLayer
                src={clip.videoSrc}
                source={clip.source}
                framing={{...clip.framing, zooms: []}}
                segments={[{fromFrame: 0, sourceFromFrame: clip.sourceFromFrame, durationInFrames: clip.durationInFrames}]}
                volume={clip.volume}
                playbackRate={clip.speed}
                still={clip.still}
              />
            )}
          </AbsoluteFill>
        </AbsoluteFill>
        {look.vignette > 0 ? <AbsoluteFill style={{background: vignetteBackground(look.vignette)}} /> : null}
        {zoomedImages.length > 0 ? (
          <AbsoluteFill style={zoom}>
            {zoomedImages.map((image) => (
              <ClipImage key={image.id} image={image} tSec={tSec} />
            ))}
          </AbsoluteFill>
        ) : null}
        {images.filter((image) => !image.withZoom).map((image) => (
          <ClipImage key={image.id} image={image} tSec={tSec} />
        ))}
      </AbsoluteFill>
      {look.flash > 0 ? <AbsoluteFill style={{backgroundColor: '#ffffff', opacity: look.flash}} /> : null}
    </AbsoluteFill>
  );
};
