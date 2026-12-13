import {Composition, getInputProps} from 'remotion';
import {erklaerfilmPropsSchema} from '../shared/erklaerfilm';
import {COMPOSITION_ID, ERKLAERFILM_COMPOSITION_ID, MONTAGE_COMPOSITION_ID, OUTPUT_FORMAT} from '../shared/format';
import {montagePropsSchema} from '../shared/montageProps';
import {talkingHeadPropsSchema} from '../shared/renderProps';
import {Erklaerfilm} from './Erklaerfilm';
import {Montage} from './Montage';
import {erklaerfilmPreviewProps, montagePreviewProps, previewProps} from './previewProps';
import {TalkingHead} from './TalkingHead';

/**
 * Welche Komposition die mitgegebenen Angaben meinen. Vorschau und Export geben immer die Angaben genau einer
 * Komposition mit. Die anderen werden dann nicht angemeldet: Das Remotion Studio öffnet sonst die erste und zeigt
 * für Angaben der anderen Art einen Fehler. Ohne Angaben (npm run studio) gibt es alle als Gestaltungsvorschau.
 */
function requested(): 'montage' | 'video' | 'erklaerfilm' | 'beide' {
  const input = getInputProps() as Record<string, unknown>;
  if ('szenen' in input) return 'erklaerfilm';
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
      {which === 'erklaerfilm' || which === 'beide' ? (
        <Composition
          id={ERKLAERFILM_COMPOSITION_ID}
          component={Erklaerfilm}
          schema={erklaerfilmPropsSchema}
          defaultProps={erklaerfilmPreviewProps}
          width={erklaerfilmPreviewProps.width}
          height={erklaerfilmPreviewProps.height}
          fps={erklaerfilmPreviewProps.fps}
          durationInFrames={erklaerfilmPreviewProps.durationInFrames}
          // Format und Länge kommen aus den Angaben: 16:9, Länge aus den Szenen.
          calculateMetadata={({props}) => ({durationInFrames: props.durationInFrames, width: props.width, height: props.height, fps: props.fps})}
        />
      ) : null}
    </>
  );
};
