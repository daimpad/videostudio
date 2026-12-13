import {loadFont} from '@remotion/fonts';
import type React from 'react';
import {AbsoluteFill, Easing, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {captionAt, type ExplainerDesign, type ExplainerProps, type PlacedScene} from '../shared/explainer';

const requested = new Set<string>();

/** Lädt die Schriftdateien der Vorschau aus assets/fonts, jede nur einmal. */
function loadExplainerFonts(files: ExplainerDesign['fontFiles']): void {
  for (const font of files) {
    const key = [font.family, font.file, font.weight, font.unicodeRange ?? ''].join('|');
    if (requested.has(key)) continue;
    requested.add(key);
    loadFont({family: font.family, url: staticFile(`fonts/${font.file}`), weight: font.weight, unicodeRange: font.unicodeRange}).catch(() => {
      // loadFont bricht das Rendern selbst mit einer verständlichen Meldung ab.
    });
  }
}

/** Sekunden als m:ss. */
function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

const MARGIN_X = 120;
const ENTER_FRAMES = 12;

const Label: React.FC<{design: ExplainerDesign; children: React.ReactNode; color?: string}> = ({design, children, color}) => (
  <div
    style={{
      fontFamily: design.fonts.label,
      fontWeight: 700,
      fontSize: 24,
      letterSpacing: '0.12em',
      textTransform: 'uppercase',
      color: color ?? design.colors.muted,
    }}
  >
    {children}
  </div>
);

const SceneCard: React.FC<{scene: PlacedScene; design: ExplainerDesign}> = ({scene, design}) => {
  const frame = useCurrentFrame();
  const enter = interpolate(frame, [0, ENTER_FRAMES], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic)});
  const caption = captionAt(scene, frame);
  const {colors, fonts} = design;
  return (
    <AbsoluteFill>
      <div style={{position: 'absolute', left: MARGIN_X, top: 64, display: 'flex', alignItems: 'center', gap: 16}}>
        <div style={{width: 18, height: 18, background: colors.marker, border: `3px solid ${colors.ink}`}} />
        <Label design={design} color={colors.ink}>
          {`Szene ${scene.id}${scene.section ? ` · ${scene.section}` : ''}`}
        </Label>
      </div>
      <div
        style={{
          position: 'absolute',
          left: MARGIN_X,
          right: MARGIN_X,
          top: 140,
          height: 600,
          background: colors.sheet,
          border: `3px solid ${colors.ink}`,
          boxShadow: `10px 10px 0 ${colors.ink}`,
          padding: '56px 64px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 40,
          opacity: enter,
          transform: `translateY(${(1 - enter) * 40}px)`,
        }}
      >
        <div style={{fontFamily: fonts.display, fontWeight: 700, fontSize: 60, lineHeight: 1.12, color: colors.ink}}>{scene.content}</div>
        <div style={{display: 'flex', gap: 56, marginTop: 'auto'}}>
          {[
            ['Bild', scene.picture],
            ['Animation', scene.animation],
          ].map(([label, value]) => (
            <div key={label} style={{flex: 1, display: 'flex', flexDirection: 'column', gap: 12}}>
              <Label design={design}>{label}</Label>
              <div style={{fontFamily: fonts.text, fontWeight: 400, fontSize: 28, lineHeight: 1.35, color: colors.ink}}>{value || '–'}</div>
            </div>
          ))}
        </div>
      </div>
      {caption ? (
        <div
          style={{
            position: 'absolute',
            left: MARGIN_X + 80,
            right: MARGIN_X + 80,
            top: 790,
            height: 150,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            fontFamily: fonts.text,
            fontWeight: 600,
            fontSize: 40,
            lineHeight: 1.3,
            color: colors.ink,
          }}
        >
          {caption.text}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

/** Fortschritt: dünne Linie über den ganzen Film, Marker für die laufende Szene, Uhr und Titel darüber. */
const Progress: React.FC<{props: ExplainerProps}> = ({props}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const {design, scenes, durationInFrames, title} = props;
  const width = 1920 - 2 * MARGIN_X;
  const scale = width / durationInFrames;
  return (
    <AbsoluteFill>
      <div style={{position: 'absolute', right: MARGIN_X, top: 64}}>
        <Label design={design}>{`${title ? `${title} · ` : ''}${clock(frame / fps)} / ${clock(durationInFrames / fps)}`}</Label>
      </div>
      <div style={{position: 'absolute', left: MARGIN_X, top: 1000, width, height: 4, background: design.colors.ink}} />
      {scenes.map((scene) => (
        <div key={`grenze-${scene.startFrame}`} style={{position: 'absolute', left: MARGIN_X + scene.startFrame * scale - 1, top: 990, width: 2, height: 24, background: design.colors.ink}} />
      ))}
      <div
        style={{
          position: 'absolute',
          left: MARGIN_X + frame * scale - 9,
          top: 993,
          width: 18,
          height: 18,
          background: design.colors.marker,
          border: `3px solid ${design.colors.ink}`,
        }}
      />
    </AbsoluteFill>
  );
};

/** Vorschau eines Erklärfilms: eine Tafel je Szene, Untertitel aus dem Sprechertext, Fortschritt am unteren Rand. */
export const Erklaerfilm: React.FC<ExplainerProps> = (props) => {
  loadExplainerFonts(props.design.fontFiles);
  return (
    <AbsoluteFill style={{background: props.design.colors.background}}>
      {props.scenes.map((scene) => (
        <Sequence key={`${scene.id}-${scene.startFrame}`} from={scene.startFrame} durationInFrames={scene.frames} name={`Szene ${scene.id}`}>
          <SceneCard scene={scene} design={props.design} />
        </Sequence>
      ))}
      <Progress props={props} />
    </AbsoluteFill>
  );
};
