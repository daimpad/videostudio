import {loadFont} from '@remotion/fonts';
import {Audio} from '@remotion/media';
import {AbsoluteFill, Sequence, staticFile} from 'remotion';
import {ErklaerSzene, ErklaerTitel} from '../components/ErklaerSzene';
import type {ErklaerfilmProps} from '../shared/erklaerfilm';

/** Schriften des Erklärfilms aus assets/fonts. Remotion wartet mit dem Rendern, bis sie geladen sind. */
const SCHRIFTEN = [
  {family: 'Zilla Slab', file: 'ZillaSlab-SemiBold.ttf', weight: '600'},
  {family: 'Zilla Slab', file: 'ZillaSlab-Bold.ttf', weight: '700'},
  {family: 'Space Mono', file: 'SpaceMono-Regular.ttf', weight: '400'},
  {family: 'Inter', file: 'Inter-latin-wght-normal.woff2', weight: '100 900', unicodeRange: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'},
  {family: 'Inter', file: 'Inter-latin-ext-wght-normal.woff2', weight: '100 900', unicodeRange: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'},
] as const;

let geladen = false;
function ladeSchriften(): void {
  if (geladen) return;
  geladen = true;
  for (const schrift of SCHRIFTEN) {
    loadFont({
      family: schrift.family,
      url: staticFile(`fonts/${schrift.file}`),
      weight: schrift.weight,
      unicodeRange: 'unicodeRange' in schrift ? schrift.unicodeRange : undefined,
    }).catch(() => {
      // loadFont bricht das Rendern selbst mit einer verständlichen Meldung ab.
    });
  }
}

/**
 * Erklärfilm im Querformat 16:9: die Szenen eines Clips hintereinander, je Szene ihre Tondatei, sobald es eine gibt.
 * Alle Zeiten kommen fertig aus baueErklaerfilm (src/shared/erklaerfilm.ts), hier wird nur gezeichnet.
 * Untertitel brennt die Komposition nicht ein: Sie entstehen als WebVTT-Datei daneben (src/shared/vtt.ts).
 */
export const Erklaerfilm: React.FC<ErklaerfilmProps> = (props) => {
  ladeSchriften();
  return (
    <AbsoluteFill style={{background: props.farben.grund}}>
      {props.szenen.map((szene) => (
        <Sequence key={szene.id} from={szene.startFrame} durationInFrames={szene.durationInFrames} name={`Szene ${szene.id}`}>
          {szene.id === 'E' || szene.id === 'A' ? <ErklaerTitel props={props} abspann={szene.id === 'A'} /> : <ErklaerSzene props={props} szene={szene} />}
          {szene.tonSrc ? (
            <Sequence from={szene.tonStartFrame} name={`Ton ${szene.id}`}>
              <Audio src={szene.tonSrc} />
            </Sequence>
          ) : null}
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
