import {Player} from '@remotion/player';
import {useEffect} from 'react';
import {Html5Audio} from 'remotion';
import {Erklaerfilm, forgetFilm} from '../../compositions/Erklaerfilm';
import {EXPLAINER_FORMAT, type ExplainerProps} from '../../shared/explainer';
import type {ScenePlayResult} from '../../shared/libraryEdit';

/** Eine Szene bewegt und mit Stimme und Klängen, abgespielt mit der Komposition des Films. */

const WithSound = ({sound, ...props}: ExplainerProps & {sound: string | null}) => (
  <>
    <Erklaerfilm {...props} />
    {sound !== null && <Html5Audio src={sound} />}
  </>
);

export function ScenePlayer({play}: {play: ScenePlayResult}) {
  const {props, sound} = play;
  const film = props.scenes[0].film?.src;
  useEffect(() => () => (film === undefined ? undefined : forgetFilm(film)), [film]);
  return (
    <div className="probe probe-spiel">
      <Player
        component={WithSound}
        inputProps={{...props, sound}}
        durationInFrames={props.durationInFrames}
        compositionWidth={EXPLAINER_FORMAT.width}
        compositionHeight={EXPLAINER_FORMAT.height}
        fps={EXPLAINER_FORMAT.fps}
        controls
        autoPlay
        alwaysShowControls
        acknowledgeRemotionLicense
        style={{width: '100%', height: '100%'}}
        errorFallback={({error}) => <div className="tafel">Die Szene lässt sich nicht abspielen: {error.message}</div>}
      />
    </div>
  );
}
