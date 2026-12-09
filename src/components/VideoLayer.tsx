import {Video} from '@remotion/media';
import {AbsoluteFill, Freeze, Sequence, useCurrentFrame, useRemotionEnvironment, useVideoConfig} from 'remotion';
import {framingAt, videoPlacement, type FramingState, type Size, type ZoomSpec} from '../shared/framing';
import {onMediaErrorWhileRendering} from '../shared/mediaErrors';
import type {TalkingHeadProps} from '../shared/renderProps';

interface VideoLayerProps {
  src: string;
  /** Bildgröße der Arbeitskopie. */
  source: Size;
  framing: FramingState & {zooms: ZoomSpec[]};
  /** Die Abschnitte der Arbeitskopie, die gezeigt werden. Ohne Schnitt ist es einer über die ganze Länge. */
  segments: TalkingHeadProps['segments'];
  /** Lautstärke des Tons als Faktor. Ohne Angabe bleibt er, wie er ist. */
  volume?: number;
  /** Zeitlupe (Montage): Tempo kleiner als 1. Der Ton läuft verlangsamt mit und behält seine Tonhöhe. */
  playbackRate?: number;
  /** Standbild (Montage): Das erste Bild jedes Abschnitts bleibt stehen, ohne Ton. */
  still?: boolean;
}

/**
 * Das Video mit Bildausschnitt und Zoom. Die Rechnung steht in src/shared/framing.ts.
 * Die Arbeitskopie selbst bleibt unverändert: Ausschnitt und Schnitt entstehen erst hier beim Zeichnen.
 * Jeder Abschnitt spielt dieselbe Datei ab einer anderen Stelle, Bild und Ton bleiben dadurch zusammen.
 */
export const VideoLayer: React.FC<VideoLayerProps> = ({src, source, framing, segments, volume, playbackRate, still}) => {
  const frame = useCurrentFrame();
  const {fps, width, height} = useVideoConfig();
  // Beim Rendern bricht ein gescheiterter Abruf des Videos den Lauf ab, statt dass die Bibliothek still auf einem anderen Weg weiterzeichnet.
  // Die Vorschau bleibt, wie sie ist.
  const onError = useRemotionEnvironment().isRendering ? onMediaErrorWhileRendering : undefined;
  const placement = videoPlacement(source, {width, height}, framingAt(frame / fps, framing, framing.zooms));

  return (
    <AbsoluteFill style={{overflow: 'hidden', backgroundColor: '#000'}}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: placement.coverWidth,
          height: placement.coverHeight,
          transformOrigin: '0 0',
          translate: `${placement.left}px ${placement.top}px`,
          scale: String(placement.scale),
        }}
      >
        {segments.map((segment, index) => (
          <Sequence
            key={segment.sourceFromFrame}
            from={segment.fromFrame}
            durationInFrames={segment.durationInFrames}
            name={segments.length === 1 ? 'Video' : `Abschnitt ${index + 1}`}
            // In der Vorschau wird der nächste Abschnitt schon geladen, damit es am Schnitt nicht stockt.
            premountFor={fps}
          >
            {still ? (
              // Gemessen am 8. Dezember 2026: So bleibt genau ein Bild stehen, ohne Flackern und ohne Ton.
              <Freeze frame={0}>
                <Video src={src} trimBefore={segment.sourceFromFrame} muted objectFit="fill" style={{width: '100%', height: '100%'}} onError={onError} />
              </Freeze>
            ) : (
              <Video
                src={src}
                trimBefore={segment.sourceFromFrame}
                objectFit="fill"
                style={{width: '100%', height: '100%'}}
                onError={onError}
                {...(volume === undefined ? {} : {volume})}
                {...(playbackRate === undefined ? {} : {playbackRate, preservePitch: true})}
              />
            )}
          </Sequence>
        ))}
      </div>
    </AbsoluteFill>
  );
};
