import {AbsoluteFill, Sequence, useVideoConfig} from 'remotion';
import {Captions} from '../components/Captions';
import {loadDesignFonts} from '../components/fonts';
import {LogoOverlay} from '../components/LogoOverlay';
import {LowerThird} from '../components/LowerThird';
import {ReviewOverlay} from '../components/ReviewOverlay';
import {TextOverlay} from '../components/TextOverlay';
import {VideoLayer} from '../components/VideoLayer';
import type {TalkingHeadProps} from '../shared/renderProps';

/** Hintergrund der Gestaltungsvorschau, wenn kein Video geladen ist. */
const PreviewBackdrop: React.FC = () => (
  <AbsoluteFill
    style={{
      background: 'linear-gradient(160deg, #3b4a5a 0%, #6b7f8e 45%, #2a333d 100%)',
      color: '#ffffff',
      fontFamily: '"Segoe UI", Arial, sans-serif',
      justifyContent: 'center',
      alignItems: 'center',
    }}
  >
    <div style={{fontSize: 34, opacity: 0.55, translate: '0 -260px'}}>Gestaltungsvorschau ohne Video</div>
  </AbsoluteFill>
);

/**
 * Hochkant-Video mit Untertiteln, Bauchbinden, Texteinblendungen und Logo.
 * Alle Angaben kommen fertig aufbereitet aus buildRenderProps, hier wird nur geschichtet:
 * Video, Logo, Bauchbinden, Texteinblendungen, Untertitel und in der Schnittvorschau deren Kennzeichnung.
 */
export const TalkingHead: React.FC<TalkingHeadProps> = ({
  videoSrc,
  source,
  segments,
  review,
  design,
  framing,
  captionPages,
  lowerThirds,
  textOverlays,
  logoFile,
}) => {
  const {fps} = useVideoConfig();
  loadDesignFonts(design.fonts);

  return (
    <AbsoluteFill style={{backgroundColor: '#000'}}>
      {videoSrc === null ? <PreviewBackdrop /> : <VideoLayer src={videoSrc} source={source} framing={framing} segments={segments} />}
      {logoFile === null ? null : <LogoOverlay file={logoFile} design={design} />}
      {lowerThirds.map((lowerThird) => {
        const from = Math.round(lowerThird.startSec * fps);
        const durationInFrames = Math.max(1, Math.round((lowerThird.startSec + lowerThird.durationSec) * fps) - from);
        return (
          <Sequence key={lowerThird.id} from={from} durationInFrames={durationInFrames} name={`Bauchbinde: ${lowerThird.title}`} layout="none">
            <LowerThird title={lowerThird.title} subtitle={lowerThird.subtitle} durationInFrames={durationInFrames} design={design} />
          </Sequence>
        );
      })}
      {(textOverlays ?? []).map((overlay) => {
        const from = Math.round(overlay.startSec * fps);
        const durationInFrames = Math.max(1, Math.round((overlay.startSec + overlay.durationSec) * fps) - from);
        return (
          <Sequence key={overlay.id} from={from} durationInFrames={durationInFrames} name={`Texteinblendung: ${overlay.text}`} layout="none">
            <TextOverlay text={overlay.text} durationInFrames={durationInFrames} design={design} />
          </Sequence>
        );
      })}
      <Captions pages={captionPages} design={design} />
      {review === null ? null : <ReviewOverlay review={review} />}
    </AbsoluteFill>
  );
};
