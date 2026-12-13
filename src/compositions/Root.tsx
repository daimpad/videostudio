import {Composition, getInputProps} from 'remotion';
import {EXPLAINER_COMPOSITION_ID, EXPLAINER_FORMAT, explainerPropsSchema} from '../shared/explainer';
import {filmProbePropsSchema} from '../shared/explainerProps';
import {COMPOSITION_ID, EXPLAINER_BLOCKS_COMPOSITION_ID, EXPLAINER_PROBE_COMPOSITION_ID, MONTAGE_COMPOSITION_ID, OUTPUT_FORMAT} from '../shared/format';
import {montagePropsSchema} from '../shared/montageProps';
import {talkingHeadPropsSchema} from '../shared/renderProps';
import {Montage} from './Montage';
import {Erklaerfilm} from './Erklaerfilm';
import {BLOCKS_DURATION_FRAMES, ErklaerfilmBausteine} from './ErklaerfilmBausteine';
import {ErklaerfilmProbe} from './ErklaerfilmProbe';
import {explainerPreviewProps, filmProbePreviewProps, montagePreviewProps, previewProps} from './previewProps';
import {TalkingHead} from './TalkingHead';

/**
 * Welche Komposition die mitgegebenen Angaben meinen. Vorschau und Export geben immer die Angaben genau einer
 * Komposition mit. Die andere wird dann nicht angemeldet: Das Remotion Studio öffnet sonst die erste und zeigt
 * für Angaben der anderen Art einen Fehler. Ohne Angaben (npm run studio) gibt es alle als Gestaltungsvorschau.
 */
function requested(): 'montage' | 'video' | 'erklaerfilm' | 'beide' {
  const input = getInputProps() as Record<string, unknown>;
  if ('scenes' in input || 'probe' in input) return 'erklaerfilm';
  if ('clips' in input) return 'montage';
  if ('segments' in input || 'videoSrc' in input) return 'video';
  return 'beide';
}

export const RemotionRoot: React.FC = () => {
  const which = requested();
  return (
    <>
      {which === 'montage' || which === 'erklaerfilm' ? null : (
        <Composition
          id={COMPOSITION_ID}
          component={TalkingHead}
          schema={talkingHeadPropsSchema}
          defaultProps={previewProps}
          width={OUTPUT_FORMAT.width}
          height={OUTPUT_FORMAT.height}
          fps={OUTPUT_FORMAT.fps}
          durationInFrames={previewProps.durationInFrames}
          // Die Länge richtet sich nach dem Video, das die Angaben nennen.
          calculateMetadata={({props}) => ({durationInFrames: props.durationInFrames})}
        />
      )}
      {which === 'video' || which === 'erklaerfilm' ? null : (
        <Composition
          id={MONTAGE_COMPOSITION_ID}
          component={Montage}
          schema={montagePropsSchema}
          defaultProps={montagePreviewProps}
          width={OUTPUT_FORMAT.width}
          height={OUTPUT_FORMAT.height}
          fps={OUTPUT_FORMAT.fps}
          durationInFrames={montagePreviewProps.durationInFrames}
          calculateMetadata={({props}) => ({durationInFrames: props.durationInFrames})}
        />
      )}
      {which === 'beide' || which === 'erklaerfilm' ? (
        <Composition
          id={EXPLAINER_COMPOSITION_ID}
          component={Erklaerfilm}
          schema={explainerPropsSchema}
          defaultProps={explainerPreviewProps}
          width={EXPLAINER_FORMAT.width}
          height={EXPLAINER_FORMAT.height}
          fps={EXPLAINER_FORMAT.fps}
          durationInFrames={explainerPreviewProps.durationInFrames}
          calculateMetadata={({props}) => ({durationInFrames: props.durationInFrames})}
        />
      ) : null}
      {which === 'beide' || which === 'erklaerfilm' ? (
        <Composition
          id={EXPLAINER_PROBE_COMPOSITION_ID}
          component={ErklaerfilmProbe}
          schema={filmProbePropsSchema}
          defaultProps={filmProbePreviewProps}
          width={EXPLAINER_FORMAT.width}
          height={EXPLAINER_FORMAT.height}
          fps={EXPLAINER_FORMAT.fps}
          durationInFrames={filmProbePreviewProps.durationInFrames}
          calculateMetadata={({props}) => ({durationInFrames: props.durationInFrames})}
        />
      ) : null}
      {which === 'beide' || which === 'erklaerfilm' ? (
        <Composition
          id={EXPLAINER_BLOCKS_COMPOSITION_ID}
          component={ErklaerfilmBausteine}
          schema={filmProbePropsSchema}
          defaultProps={filmProbePreviewProps}
          width={EXPLAINER_FORMAT.width}
          height={EXPLAINER_FORMAT.height}
          fps={EXPLAINER_FORMAT.fps}
          durationInFrames={BLOCKS_DURATION_FRAMES}
        />
      ) : null}
    </>
  );
};
