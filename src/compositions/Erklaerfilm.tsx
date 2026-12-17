import {loadFont} from '@remotion/fonts';
import type React from 'react';
import {useEffect, useState} from 'react';
import {AbsoluteFill, cancelRender, continueRender, delayRender, Easing, interpolate, Sequence, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {captionAt, captionLines, sceneAtFrame, type ExplainerDesign, type ExplainerFilm, type ExplainerProps, type PlacedScene} from '../shared/explainer';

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

// Maße für 1920 x 1080 nach der Gestaltung der Erklärfilme: Sicherheitsrand 96 px oben,
// Freizone für Untertitel im unteren Fünftel (216 px), harter Schatten 12 px. Größen, Abstände und
// Schatten sind gegenüber der Webseite verdoppelt, Striche nicht: Kanten 3 px, Linien 2 px.
const MARGIN_X = 120;
const TOP = 96;
const FREIZONE_TOP = 1080 - 216;
const EDGE = 3;
const RULE = 2;
const SHADOW = 12;
const PROGRESS_Y = 820;
/** Eine Bewegung 0,5 s mit der Hauskurve, ohne Überblendung. */
const ENTER_FRAMES = 15;
const HOUSE_EASING = Easing.bezier(0.2, 0, 0, 1);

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

/** Untertitel in der Freizone: harter Wechsel, keine Bewegung. */
const Caption: React.FC<{scene: PlacedScene; design: ExplainerDesign}> = ({scene, design}) => {
  const frame = useCurrentFrame();
  const caption = captionAt(scene, frame);
  const {colors, fonts} = design;
  if (!caption) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: MARGIN_X,
        right: MARGIN_X,
        top: FREIZONE_TOP,
        height: 1080 - FREIZONE_TOP,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          background: colors.sheet,
          padding: '10px 24px',
          textAlign: 'center',
          fontFamily: fonts.text,
          fontWeight: 400,
          fontSize: 40,
          lineHeight: 1.3,
          color: colors.ink,
        }}
      >
        {captionLines(caption.text, design.captionCharsPerLine).map((line, index) => (
          <div key={index}>{line}</div>
        ))}
      </div>
    </div>
  );
};

const SceneCard: React.FC<{scene: PlacedScene; design: ExplainerDesign}> = ({scene, design}) => {
  const frame = useCurrentFrame();
  const enter = interpolate(frame, [0, ENTER_FRAMES], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: HOUSE_EASING});
  const {colors, fonts} = design;
  return (
    <AbsoluteFill>
      <div style={{position: 'absolute', left: MARGIN_X, top: TOP, display: 'flex', alignItems: 'center', gap: 16}}>
        <div style={{width: 18, height: 18, background: colors.marker, border: `${RULE}px solid ${colors.ink}`}} />
        <Label design={design} color={colors.ink}>
          {`Szene ${scene.id}${scene.section ? ` · ${scene.section}` : ''}`}
        </Label>
      </div>
      <div
        style={{
          position: 'absolute',
          left: MARGIN_X,
          right: MARGIN_X,
          top: 160,
          height: 620,
          background: colors.sheet,
          border: `${EDGE}px solid ${colors.ink}`,
          boxShadow: `${SHADOW}px ${SHADOW}px 0 ${colors.ink}`,
          padding: '56px 64px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 40,
          transform: `translateY(${(1 - enter) * 40}px)`,
        }}
      >
        <div style={{fontFamily: fonts.display, fontWeight: 700, fontSize: 64, lineHeight: 1.12, color: colors.ink}}>{scene.content}</div>
        <div style={{display: 'flex', gap: 56, marginTop: 'auto'}}>
          {[
            ['Bild', scene.picture],
            ['Animation', scene.animation],
          ].map(([label, value]) => (
            <div key={label} style={{flex: 1, display: 'flex', flexDirection: 'column', gap: 12}}>
              <Label design={design}>{label}</Label>
              <div style={{fontFamily: fonts.text, fontWeight: 400, fontSize: 32, lineHeight: 1.4, color: colors.ink}}>{value || '–'}</div>
            </div>
          ))}
        </div>
      </div>
      <Caption scene={scene} design={design} />
    </AbsoluteFill>
  );
};

/** Kantenlänge der Schrittzahl auf der Kapitelkarte. */
const CHAPTER_NUMBER_SIZE = 96;

/**
 * Kapitelkarte: Schrittzahl weiß auf Schwarz und Zwischentitel an der linken Satzkante, mittig in der freien Fläche über
 * den Untertiteln. Die Zahl öffnet sich von oben, danach steigt der Titel aus seiner Zeile, ohne Deckkraft. Dann steht die
 * Karte bis zum harten Schnitt.
 */
const ChapterCard: React.FC<{card: NonNullable<PlacedScene['chapterCard']>; design: ExplainerDesign}> = ({card, design}) => {
  const frame = useCurrentFrame();
  const step = (from: number) => interpolate(frame, [from, from + ENTER_FRAMES], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: HOUSE_EASING});
  const number = step(0);
  const title = step(ENTER_FRAMES);
  const {colors, fonts} = design;
  const middle = (TOP + FREIZONE_TOP) / 2;
  return (
    <AbsoluteFill>
      <div style={{position: 'absolute', left: MARGIN_X, top: middle - CHAPTER_NUMBER_SIZE / 2, height: CHAPTER_NUMBER_SIZE, display: 'flex', alignItems: 'center', gap: 40}}>
        <div
          style={{
            width: CHAPTER_NUMBER_SIZE,
            height: CHAPTER_NUMBER_SIZE,
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: colors.ink,
            color: colors.sheet,
            fontFamily: fonts.label,
            fontWeight: 700,
            fontSize: CHAPTER_NUMBER_SIZE / 2,
            clipPath: `inset(0 0 ${Math.round((1 - number) * 10000) / 100}% 0)`,
          }}
        >
          {card.number}
        </div>
        <div style={{overflow: 'hidden', lineHeight: 1.2, paddingRight: 8}}>
          <div style={{fontFamily: fonts.display, fontWeight: 700, fontSize: 64, color: colors.ink, whiteSpace: 'nowrap', transform: `translateY(${Math.round((1 - title) * 10000) / 100}%)`}}>
            {card.title}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

/** Bilder der Szenendateien, je Adresse einmal geladen. */
const loadedFilms = new Map<string, string[]>();
const pendingFilms = new Map<string, Promise<string[]>>();

function loadFilm(src: string): Promise<string[]> {
  let pending = pendingFilms.get(src);
  if (!pending) {
    pending = fetch(src)
      .then((response) => {
        if (!response.ok) throw new Error(`Die Szenendatei ließ sich nicht laden (HTTP ${response.status}).`);
        return response.json() as Promise<{frames: string[]}>;
      })
      .then((data) => {
        loadedFilms.set(src, data.frames);
        return data.frames;
      });
    pendingFilms.set(src, pending);
  }
  return pending;
}

/** Gezeichnete Szene: zeigt Bild für Bild das SVG aus der Szenendatei, darüber den Untertitel. */
const SceneFilm: React.FC<{scene: PlacedScene; film: ExplainerFilm; design: ExplainerDesign}> = ({scene, film, design}) => {
  const frame = useCurrentFrame();
  const [frames, setFrames] = useState<string[] | null>(() => loadedFilms.get(film.src) ?? null);
  const [handle] = useState(() => (loadedFilms.has(film.src) ? null : delayRender(`Szene ${scene.id} laden`)));
  useEffect(() => {
    if (handle === null) return;
    loadFilm(film.src).then(
      (loaded) => {
        setFrames(loaded);
        continueRender(handle);
      },
      (error: unknown) => cancelRender(error),
    );
  }, [film.src, handle]);
  if (!frames) return null;
  const svg = frames[Math.min(Math.max(frame, 0), frames.length - 1)];
  return (
    <AbsoluteFill>
      <div style={{position: 'absolute', left: 0, top: 0, width: 1920, height: 1080}} dangerouslySetInnerHTML={{__html: svg}} />
      <Caption scene={scene} design={design} />
    </AbsoluteFill>
  );
};

/**
 * Fortschritt: Linie über den ganzen Film oberhalb der Freizone, Marker für die laufende Szene, Uhr und Titel oben rechts.
 * Nur über Tafeln: In einer gezeichneten Szene und auf einer Kapitelkarte gehört das Bild ihr allein.
 */
const Progress: React.FC<{props: ExplainerProps}> = ({props}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const {design, scenes, durationInFrames, title} = props;
  const current = sceneAtFrame(props, frame);
  if (current.film || current.chapterCard) return null;
  const width = 1920 - 2 * MARGIN_X;
  const scale = width / durationInFrames;
  return (
    <AbsoluteFill>
      <div style={{position: 'absolute', right: MARGIN_X, top: TOP}}>
        <Label design={design}>{`${title ? `${title} · ` : ''}${clock(frame / fps)} / ${clock(durationInFrames / fps)}`}</Label>
      </div>
      <div style={{position: 'absolute', left: MARGIN_X, top: PROGRESS_Y, width, height: RULE, background: design.colors.ink}} />
      {scenes.map((scene) => (
        <div key={`grenze-${scene.startFrame}`} style={{position: 'absolute', left: MARGIN_X + scene.startFrame * scale - 1, top: PROGRESS_Y + RULE / 2 - 12, width: 2, height: 24, background: design.colors.ink}} />
      ))}
      <div
        style={{
          position: 'absolute',
          left: MARGIN_X + frame * scale - 9,
          top: PROGRESS_Y + RULE / 2 - 9,
          width: 18,
          height: 18,
          background: design.colors.marker,
          border: `${RULE}px solid ${design.colors.ink}`,
        }}
      />
    </AbsoluteFill>
  );
};

/** Vorschau eines Erklärfilms: eine Tafel oder die gezeichnete Szene, Untertitel aus dem Sprechertext, Fortschritt am unteren Rand. */
export const Erklaerfilm: React.FC<ExplainerProps> = (props) => {
  loadExplainerFonts(props.design.fontFiles);
  return (
    <AbsoluteFill style={{background: props.design.colors.background}}>
      {props.scenes.map((scene) => (
        <Sequence key={`${scene.id}-${scene.startFrame}`} from={scene.startFrame} durationInFrames={scene.frames} name={`Szene ${scene.id}`}>
          {scene.chapterCard ? (
            <ChapterCard card={scene.chapterCard} design={props.design} />
          ) : scene.film ? (
            <SceneFilm scene={scene} film={scene.film} design={props.design} />
          ) : (
            <SceneCard scene={scene} design={props.design} />
          )}
        </Sequence>
      ))}
      <Progress props={props} />
    </AbsoluteFill>
  );
};
