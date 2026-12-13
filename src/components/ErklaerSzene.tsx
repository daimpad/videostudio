import {AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame} from 'remotion';
import type {ErklaerfilmProps, ErklaerSzene as Szene} from '../shared/erklaerfilm';

/**
 * Eine Szene des Erklärfilms als Szenenentwurf (Animatic): Abschnitt, Inhalt und die Beschreibung von Bild und
 * Bewegung aus dem Szenenplan, im Querformat 1920 × 1080. Einstieg (Kennung E) und Abspann (Kennung A) haben ein
 * eigenes Bild. Die eigentlichen Animationen je Szene ersetzen diesen Entwurf später Szene für Szene.
 * Gestaltung: heller Grund, Fließtext nur auf weißer Fläche, Linien 2 px, harter Schatten ohne Weichzeichnung,
 * genau eine Markierung in der Markierungsfarbe.
 */

export const SCHRIFT = {
  titel: '"Zilla Slab", Georgia, serif',
  text: 'Inter, "Segoe UI", Arial, sans-serif',
  mono: '"Space Mono", "Courier New", monospace',
} as const;

const CLAMP = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

/** Einblenden ab `beginn` über `dauer` Bilder: Deckkraft und ein kurzer Weg nach oben. */
function einblenden(frame: number, beginn: number, dauer = 12): React.CSSProperties {
  const t = interpolate(frame, [beginn, beginn + dauer], [0, 1], {...CLAMP, easing: Easing.out(Easing.cubic)});
  return {opacity: t, transform: `translateY(${(1 - t) * 32}px)`};
}

type Farben = ErklaerfilmProps['farben'];

const Kennzeichen: React.FC<{farben: Farben; text: string}> = ({farben, text}) => (
  <div style={{display: 'flex', alignItems: 'center', gap: 18, fontFamily: SCHRIFT.mono, fontSize: 26, color: farben.linie}}>
    <div style={{width: 18, height: 18, background: farben.markierung, border: `2px solid ${farben.linie}`}} />
    <span>{text}</span>
  </div>
);

const Fussleiste: React.FC<{props: ErklaerfilmProps}> = ({props}) => (
  <div
    style={{
      position: 'absolute',
      left: 120,
      right: 120,
      bottom: 56,
      display: 'flex',
      justifyContent: 'space-between',
      fontFamily: SCHRIFT.mono,
      fontSize: 20,
      color: props.farben.linie,
    }}
  >
    <span>Szenenentwurf</span>
    <span>
      Teil {props.teil} von {props.teileGesamt} · {props.titel}
    </span>
  </div>
);

export const ErklaerTitel: React.FC<{props: ErklaerfilmProps; abspann: boolean}> = ({props, abspann}) => {
  const frame = useCurrentFrame();
  const {farben} = props;
  return (
    <AbsoluteFill style={{background: farben.grund, justifyContent: 'center', alignItems: 'center', color: farben.linie}}>
      <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 36}}>
        {props.logo ? <Img src={staticFile(props.logo)} style={{height: 110, ...einblenden(frame, 0)}} /> : null}
        {props.serie ? (
          <div style={{fontFamily: SCHRIFT.titel, fontWeight: 700, fontSize: 104, lineHeight: 1.05, textAlign: 'center', ...einblenden(frame, 6)}}>
            {props.serie}
          </div>
        ) : null}
        <div style={{fontFamily: SCHRIFT.mono, fontSize: 32, ...einblenden(frame, 14)}}>
          Teil {props.teil} von {props.teileGesamt}
        </div>
        {!abspann && props.titel ? (
          <div style={{fontFamily: SCHRIFT.titel, fontWeight: 600, fontSize: 60, textAlign: 'center', maxWidth: 1500, ...einblenden(frame, 22)}}>
            {props.titel}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

export const ErklaerSzene: React.FC<{props: ErklaerfilmProps; szene: Szene}> = ({props, szene}) => {
  const frame = useCurrentFrame();
  const {farben} = props;
  return (
    <AbsoluteFill style={{background: farben.grund, color: farben.linie}}>
      <div style={{position: 'absolute', left: 120, top: 84, right: 120, display: 'flex', flexDirection: 'column', gap: 26}}>
        <div style={einblenden(frame, 0, 8)}>
          <Kennzeichen farben={farben} text={`${szene.id} · ${szene.abschnitt}`} />
        </div>
        <div style={{fontFamily: SCHRIFT.titel, fontWeight: 600, fontSize: 62, lineHeight: 1.12, maxWidth: 1560, ...einblenden(frame, 4)}}>
          {szene.inhalt}
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          left: 120,
          right: 126,
          top: 400,
          background: farben.flaeche,
          border: `2px solid ${farben.linie}`,
          boxShadow: `6px 6px 0 0 ${farben.linie}`,
          padding: '44px 52px',
          display: 'flex',
          flexDirection: 'column',
          gap: 26,
          ...einblenden(frame, 10, 14),
        }}
      >
        <div style={{fontFamily: SCHRIFT.mono, fontSize: 22}}>Bild</div>
        <div style={{fontFamily: SCHRIFT.text, fontSize: 34, lineHeight: 1.38}}>{szene.bild}</div>
        <div style={{borderTop: `2px dashed ${farben.linie}`}} />
        <div style={{fontFamily: SCHRIFT.mono, fontSize: 22}}>Bewegung</div>
        <div style={{fontFamily: SCHRIFT.text, fontSize: 28, lineHeight: 1.38}}>{szene.animation}</div>
      </div>
      <Fussleiste props={props} />
    </AbsoluteFill>
  );
};
