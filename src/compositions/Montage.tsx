import {Audio} from '@remotion/media';
import {AbsoluteFill, Sequence, useVideoConfig} from 'remotion';
import {Captions} from '../components/Captions';
import {loadDesignFonts} from '../components/fonts';
import {LogoOverlay} from '../components/LogoOverlay';
import {LowerThird} from '../components/LowerThird';
import {MontageClipLayer} from '../components/MontageClipLayer';
import {MontageReviewOverlay} from '../components/MontageReviewOverlay';
import {TextOverlay} from '../components/TextOverlay';
import {trackVolume} from '../shared/montageAudio';
import type {MontageProps} from '../shared/montageProps';

/** Hintergrund eines Ausschnitts, wenn kein Video geladen ist (Gestaltungsvorschau). */
const ClipBackdrop: React.FC<{label: string; shade: number}> = ({label, shade}) => (
  <AbsoluteFill
    style={{
      background: `linear-gradient(160deg, hsl(${shade} 22% 30%) 0%, hsl(${shade} 18% 48%) 45%, hsl(${shade} 20% 20%) 100%)`,
      color: '#ffffff',
      fontFamily: '"Segoe UI", Arial, sans-serif',
      justifyContent: 'center',
      alignItems: 'center',
    }}
  >
    <div style={{fontSize: 34, opacity: 0.55, translate: '0 -260px'}}>{label}</div>
  </AbsoluteFill>
);

/**
 * Zusammenschnitt aus mehreren Clips mit Untertiteln, Bauchbinden, Texteinblendungen und Logo.
 * Alle Angaben kommen fertig aufbereitet aus buildMontageProps, hier wird nur geschichtet. Jeder Ausschnitt spielt
 * die Arbeitskopie seines Clips ab seiner Stelle, mit eigenem Bildausschnitt. Bild und Ton bleiben dadurch zusammen.
 * Zeitlupe, Standbild, Effekte und Bilder eines Ausschnitts zeichnet MontageClipLayer. Sie liegen unter allen Einblendungen:
 * Untertitel, Bauchbinden, Texte und Logo bleiben von Effekten unberührt.
 * Die Einblendungen zeichnen dieselben Komponenten wie bei einem einzelnen Video (TalkingHead).
 * Musik, Geräusche und die Lautstärke eines Ausschnitts spielt die Komposition nur in der Vorschau, dort auf ein Bild genau.
 * Zum Rendern kommen die Angaben ohne sie (withoutSound): Den Ton des fertigen Videos mischt FFmpeg auf den Abtastwert genau.
 */
export const Montage: React.FC<MontageProps> = ({clips, audio = [], review, design, captionPages, lowerThirds, textOverlays, logoFile}) => {
  const {fps} = useVideoConfig();
  loadDesignFonts(design.fonts);

  return (
    <AbsoluteFill style={{backgroundColor: '#000'}}>
      {clips.map((clip, index) => (
        <Sequence
          key={`${clip.id}-${clip.fromFrame}`}
          from={clip.fromFrame}
          durationInFrames={clip.durationInFrames}
          name={`Ausschnitt ${index + 1}: ${clip.id} (${clip.project})`}
          // In der Vorschau wird der nächste Ausschnitt schon geladen, damit es am Schnitt nicht stockt.
          premountFor={fps}
        >
          <MontageClipLayer clip={clip} backdrop={<ClipBackdrop label={`Ausschnitt ${index + 1} ohne Video`} shade={(index * 67 + 205) % 360} />} />
        </Sequence>
      ))}
      {audio.map((track) => {
        const from = Math.round(track.startSec * fps);
        const durationInFrames = Math.max(1, Math.round((track.startSec + track.durationSec) * fps) - from);
        return (
          // Die Tonspur wird vor ihrem Beginn schon geladen, damit ein Geräusch in der Vorschau pünktlich einsetzt.
          <Sequence key={track.id} from={from} durationInFrames={durationInFrames} name={`Tonspur: ${track.id}`} premountFor={fps}>
            <Audio src={track.src} trimBefore={Math.round(track.fromSec * fps)} volume={(frame) => trackVolume(track, frame / fps)} />
          </Sequence>
        );
      })}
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
      {textOverlays.map((overlay) => {
        const from = Math.round(overlay.startSec * fps);
        const durationInFrames = Math.max(1, Math.round((overlay.startSec + overlay.durationSec) * fps) - from);
        return (
          <Sequence key={overlay.id} from={from} durationInFrames={durationInFrames} name={`Texteinblendung: ${overlay.text}`} layout="none">
            <TextOverlay text={overlay.text} durationInFrames={durationInFrames} design={design} />
          </Sequence>
        );
      })}
      <Captions pages={captionPages} design={design} />
      {review === null ? null : <MontageReviewOverlay review={review} clips={clips} />}
    </AbsoluteFill>
  );
};
