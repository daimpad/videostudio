import {loadFont} from '@remotion/fonts';
import {Video} from '@remotion/media';
import type React from 'react';
import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {AbsoluteFill, cancelRender, continueRender, delayRender, Easing, Img, interpolate, Sequence, staticFile, useCurrentFrame, useRemotionEnvironment, useVideoConfig} from 'remotion';
import {
  captionAt,
  captionLines,
  CHAPTER_TITLE_FRAME,
  frameCardMovements,
  frameCardMoveStart,
  overlayMarkerStart,
  sceneAtFrame,
  SIGN_SIZES,
  type ExplainerDesign,
  type ExplainerFilm,
  type ExplainerOverlay,
  type ExplainerProps,
  type ExplainerShapeGroup,
  type PlacedScene,
} from '../shared/explainer';
import {crispPolyline, partialPolyline, polylineLength} from '../shared/explainerGeometry';
import {rasterFrame} from '../shared/explainerEffect';
import {onMediaErrorWhileRendering} from '../shared/mediaErrors';
import {drawStroke, openClip, riseTransform} from '../shared/explainerMotion';
import {prefixSvgIds, TRANSITION, transitionState, type TransitionState} from '../shared/explainerTransition';

const requested = new Set<string>();

/** Lädt die Schriftdateien der Vorschau aus assets/fonts oder, bei einem CI-Profil, von ihrer Adresse, jede nur einmal. */
function loadExplainerFonts(files: ExplainerDesign['fontFiles']): void {
  for (const font of files) {
    const url = font.url ?? staticFile(`fonts/${font.file}`);
    const key = [font.family, url, font.weight, font.unicodeRange ?? ''].join('|');
    if (requested.has(key)) continue;
    requested.add(key);
    loadFont({family: font.family, url, weight: font.weight, unicodeRange: font.unicodeRange}).catch(() => {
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
// Schatten (design.card) sind gegenüber der Webseite verdoppelt, Striche nicht: Kanten 3 px, Linien 2 px.
const MARGIN_X = 120;
const TOP = 96;
const FREIZONE_TOP = 1080 - 216;
const EDGE = 3;
const RULE = 2;
const PROGRESS_Y = 820;
/** Eine Bewegung 0,5 s mit der Hauskurve, ohne Überblendung. */
const ENTER_FRAMES = 15;
const HOUSE_EASING = Easing.bezier(0.2, 0, 0, 1);

const Label: React.FC<{design: ExplainerDesign; children: React.ReactNode; color?: string}> = ({design, children, color}) => (
  <div
    style={{
      fontFamily: design.fonts.label,
      fontWeight: 700,
      fontSize: 28,
      letterSpacing: `${design.labelSpacingEm}em`,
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
  const {colors, fonts, card: surface} = design;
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
          boxShadow: `${surface.shadow}px ${surface.shadow}px 0 ${colors.ink}`,
          borderRadius: surface.radius,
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
 * den Untertiteln. Die Zahl öffnet sich von oben, nach einer Pause wie auf den Rahmenkarten steigt der Titel aus seiner
 * Zeile, ohne Deckkraft. Dann steht die Karte bis zum harten Schnitt.
 */
const ChapterCard: React.FC<{card: NonNullable<PlacedScene['chapterCard']>; design: ExplainerDesign}> = ({card, design}) => {
  const frame = useCurrentFrame();
  const step = (from: number) => interpolate(frame, [from, from + ENTER_FRAMES], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: HOUSE_EASING});
  const number = step(0);
  const title = step(CHAPTER_TITLE_FRAME);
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

/** Teile einer Zeile: Text und, zwischen zwei Sternchen, das Wort mit dem Marker. */
function markedParts(line: string): {text: string; marked: boolean}[] {
  return line.split(/(\*[^*]+\*)/).filter(Boolean).map((part) => (part.startsWith('*') && part.endsWith('*') ? {text: part.slice(1, -1), marked: true} : {text: part, marked: false}));
}

/** Eine Zeile mit Marker: Der Marker wächst von links unter dem Wort, er ist die eine grüne Stelle der Karte. */
const MarkedLine: React.FC<{line: string; marker: number; color: string}> = ({line, marker, color}) => (
  <>
    {markedParts(line).map((part, index) =>
      part.marked ? (
        <span key={index} style={{position: 'relative', display: 'inline-block'}}>
          <span style={{position: 'absolute', left: -6, right: -6, top: '16%', bottom: '6%', background: color, transformOrigin: 'left center', transform: `scaleX(${marker})`}} />
          <span style={{position: 'relative'}}>{part.text}</span>
        </span>
      ) : (
        // Der Marker ragt 6 px über das Wort hinaus: Der Text danach liegt vor ihm, sonst verdeckt er ein Satzzeichen.
        <span key={index} style={{position: 'relative'}}>{part.text}</span>
      ),
    )}
  </>
);

/** Eine Zeile steigt aus ihrem Zeilenkasten, ohne Deckkraft. */
const RisingLine: React.FC<{progress: number; children: React.ReactNode}> = ({progress, children}) => (
  <div style={{overflow: 'hidden', paddingRight: 12}}>
    <div style={{transform: riseTransform(progress)}}>{children}</div>
  </div>
);

/** Kantenlänge eines Zahlquadrats der Zusammenfassung: etwas höher als eine Zeile Text (52 px, Zeilenabstand 1,4). */
const SUMMARY_NUMBER_SIZE = 80;
/** Breite der Wortmarke im Abspann. */
const WORDMARK_WIDTH = 560;
/** Schriftgröße der Zeilen des Abspanns, wenn er ohne Wortmarke vor einem Outro steht: Sie tragen die Karte allein. */
const CLOSING_LINE_SIZE = 40;

/**
 * Rahmenkarte: Titel, Leitfrage, Zusammenfassung oder Abspann. Jede Zeile kommt mit einer eigenen Bewegung, eins nach dem
 * anderen mit kurzer Pause, zuletzt wächst der Marker. Alles steht mittig in der freien Fläche über den Untertiteln.
 * Eine gesprochene Karte nennt den Beginn jeder Bewegung selbst (`cardFrames`): Jede Zeile steigt mit ihrem Stichwort.
 */
const FrameCard: React.FC<{scene: PlacedScene; card: NonNullable<PlacedScene['frameCard']>; design: ExplainerDesign}> = ({scene, card, design}) => {
  const frame = useCurrentFrame();
  const startOf = (index: number) => scene.cardFrames?.[index] ?? frameCardMoveStart(index);
  const move = (index: number) => interpolate(frame, [startOf(index), startOf(index) + ENTER_FRAMES], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: HOUSE_EASING});
  const {colors, fonts, card: surface} = design;
  const middle = (TOP + FREIZONE_TOP) / 2;
  const centered: React.CSSProperties = {position: 'absolute', left: MARGIN_X, right: MARGIN_X, top: middle, transform: 'translateY(-50%)', display: 'flex', flexDirection: 'column'};
  const label: React.CSSProperties = {fontFamily: fonts.label, fontWeight: 700, fontSize: 28, lineHeight: 1.5, letterSpacing: `${design.labelSpacingEm}em`, textTransform: 'uppercase', color: colors.ink};
  const marker = (index: number) => <MarkedLine key={index} line={card.lines[index]} marker={move(frameCardMovements(card) - 1)} color={colors.marker} />;

  if (card.kind === 'titel') {
    const [designation, ...title] = card.lines;
    return (
      <div style={{...centered, gap: 28}}>
        <RisingLine progress={move(0)}>
          <div style={label}>{designation}</div>
        </RisingLine>
        <div>
          {title.map((_, index) => (
            <RisingLine key={index} progress={move(1 + index)}>
              <div style={{fontFamily: fonts.display, fontWeight: 700, fontSize: 128, lineHeight: 1.08, color: colors.ink}}>{marker(1 + index)}</div>
            </RisingLine>
          ))}
        </div>
      </div>
    );
  }
  if (card.kind === 'leitfrage') {
    return (
      <div style={centered}>
        {card.lines.map((_, index) => (
          <RisingLine key={index} progress={move(index)}>
            <div style={{fontFamily: fonts.display, fontWeight: 700, fontSize: 96, lineHeight: 1.12, color: colors.ink}}>{marker(index)}</div>
          </RisingLine>
        ))}
      </div>
    );
  }
  if (card.kind === 'zusammenfassung') {
    // Das Blatt ist so breit wie seine Punkte, Schrift nach VIDEO.md, Abschnitt 5: Text 32 px, Zahlen wie Bezeichnungen.
    return (
      <div
        style={{
          position: 'absolute',
          left: MARGIN_X,
          top: middle,
          maxWidth: 1920 - 2 * MARGIN_X,
          transform: 'translateY(-50%)',
          boxSizing: 'border-box',
          padding: '48px 64px 48px 48px',
          display: 'flex',
          flexDirection: 'column',
          gap: 40,
          background: colors.sheet,
          border: `${EDGE}px solid ${colors.ink}`,
          boxShadow: `${surface.shadow}px ${surface.shadow}px 0 ${colors.ink}`,
          borderRadius: surface.radius,
          clipPath: openClip(move(0), surface.shadow),
        }}
      >
        {card.lines.map((_, index) => (
          <RisingLine key={index} progress={move(1 + index)}>
            <div style={{display: 'flex', alignItems: 'center', gap: 32}}>
              <div
                style={{
                  width: SUMMARY_NUMBER_SIZE,
                  height: SUMMARY_NUMBER_SIZE,
                  flex: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: colors.ink,
                  color: colors.sheet,
                  fontFamily: fonts.label,
                  fontWeight: 700,
                  fontSize: 40,
                }}
              >
                {index + 1}
              </div>
              <div style={{fontFamily: fonts.text, fontWeight: 400, fontSize: 52, lineHeight: 1.4, color: colors.ink, whiteSpace: 'nowrap'}}>{marker(index)}</div>
            </div>
          </RisingLine>
        ))}
      </div>
    );
  }
  if (card.image === undefined) {
    // Abspann vor einem Outro: nur die Zeilen, Wortmarke und Claim kommen im Outro.
    return (
      <div style={{...centered, alignItems: 'center', gap: 20}}>
        {card.lines.map((line, index) => (
          <RisingLine key={index} progress={move(index)}>
            <div style={{...label, fontSize: CLOSING_LINE_SIZE, whiteSpace: 'nowrap'}}>{line}</div>
          </RisingLine>
        ))}
      </div>
    );
  }
  // Abspann: Die Wortmarke öffnet sich von oben, darunter steigen der Claim und die Zeilen.
  return (
    <div style={{...centered, alignItems: 'center', gap: 36}}>
      {scene.frameImageSrc ? <Img src={scene.frameImageSrc} style={{width: WORDMARK_WIDTH, display: 'block', clipPath: openClip(move(0))}} /> : null}
      {design.claim ? (
        <RisingLine progress={move(1)}>
          <div style={{fontFamily: fonts.display, fontWeight: 700, fontSize: 64, lineHeight: 1.2, color: colors.ink}}>{design.claim}</div>
        </RisingLine>
      ) : null}
      {card.lines.length > 0 ? (
        <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, marginTop: 12}}>
          {card.lines.map((line, index) => (
            <RisingLine key={index} progress={move((design.claim ? 2 : 1) + index)}>
              <div style={label}>{line}</div>
            </RisingLine>
          ))}
        </div>
      ) : null}
    </div>
  );
};

/** Eine geladene Szenendatei: die Bilder und die Einblendungen darüber. */
interface LoadedFilm {
  frames: string[];
  overlays: ExplainerOverlay[];
}

/** Kantenlänge der Schrittzahl eines Schritts, wie auf der Kapitelkarte. */
const STEP_NUMBER_SIZE = 96;
/** Kantenlänge der Schrittzahl vor einer Zeile: so hoch wie die Zeile (Zilla Slab 64 px). */
const LINE_NUMBER_SIZE = 64;
/** Größte Breite einer Karte: Stichworte, keine Absätze. */
const OVERLAY_CARD_MAX_WIDTH = 760;
/**
 * Maße von Tabelle und Balkenbild in Bildpunkten, wie in project/kamera/regeln.json des CI (einblendungen): build-kamera
 * rechnet daraus Spaltenbreiten, Balkenlängen und den Platz im Bild, hier wird nur gezeichnet.
 */
const TABLE = {head: 72, row: 80, pad: 24, gapInset: 8, sign: 40} as const;
const BARS = {padTop: 32, padSide: 40, padBottom: 36, label: 42, labelGap: 4, height: 48, gap: 40, valueGap: 24} as const;
/** Gestapelter Balken (regeln.json, stapelbalken): Balken, Einzug der Leitlinie, Zeilen der Treppe darunter; gestrichelt wie form.ruleDashed. */
const STACK = {padTop: 32, padSide: 40, height: 48, inset: 12, below: 16, row: 42, rowWithValue: 48, rowGap: 8, valueGap: 16, dashed: '10 8'} as const;
// Eine Kante von 3 px um eine ganze Koordinate läge auf halben Bildpunkten: Zwischentöne, an denen der Kodierer
// nachbessert, wenn der Abschnitt längst steht. Um einen halben Bildpunkt versetzt liegt sie auf ganzen.
const CRISP = (EDGE % 2) / 2;
/** Liniendiagramm (regeln.json, liniendiagramm): Teilstrich, Abstände der Bezeichnungen, Quadrat am markierten Punkt. */
const CHART = {tick: 12, axisGap: 16, label: 42, unitGap: 16, endGap: 16, point: 14} as const;

/** Satz eines Stichworts in seinem Kasten auf einem Blatt aus Formen. */
const SHAPE_ALIGN = {links: 'flex-start', mitte: 'center', rechts: 'flex-end'} as const;
/** Platz neben einem Kasten, aus dem ein Stichwort steigt: Der Marker ragt seitlich über sein Wort hinaus. */
const SHAPE_RISE_SIDE = 24;

const OVERLAY_ANCHOR: Record<ExplainerOverlay['anchor'], string | undefined> = {
  'oben-links': undefined,
  'oben-mitte': 'translateX(-50%)',
  'unten-mitte': 'translate(-50%, -100%)',
};

/** Schrittzahl weiß auf Schwarz, öffnet sich von oben. */
const NumberSquare: React.FC<{number: number; size: number; progress: number; design: ExplainerDesign}> = ({number, size, progress, design}) => (
  <div
    style={{
      width: size,
      height: size,
      flex: 'none',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: design.colors.ink,
      color: design.colors.sheet,
      fontFamily: design.fonts.label,
      fontWeight: 700,
      fontSize: size / 2,
      clipPath: openClip(progress),
    }}
  >
    {number}
  </div>
);

/**
 * Einblendung über einer gezeichneten Szene (VIDEO.md des CI, Abschnitt 6, Einblendungen). Ab ihrem Bild erscheint sie
 * in einer Bewegung auf der Hauskurve: Bezeichnung und Zeile steigen aus ihrer Zeile, Karte, Tabelle, Balkenbild und
 * Schrittzahl öffnen sich von oben, die Linie wird gezogen. In Tabelle und Balkenbild steigt jedes Feld ab seinem Bild
 * in seiner Zelle, jeder Balken wächst ab seinem Bild von links, sein Wert steht hart, wenn der Balken steht. Ein Marker
 * wächst danach in einer eigenen Bewegung. Nie über Deckkraft.
 */
const Overlay: React.FC<{overlay: ExplainerOverlay; frame: number; design: ExplainerDesign}> = ({overlay, frame, design}) => {
  if (frame < overlay.frame) return null;
  const move = (from: number) => interpolate(frame, [from, from + ENTER_FRAMES], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: HOUSE_EASING});
  const {colors, fonts, card: surface} = design;
  // Sie geht, wie sie kam: Die Bewegung läuft auf der Hauskurve zurück.
  const leave = overlay.leaveFrame === undefined ? 0 : move(overlay.leaveFrame);
  if (leave >= 1) return null;
  const enter = move(overlay.frame) * (1 - leave);
  const markerStart = overlayMarkerStart(overlay);
  const marker = markerStart === null ? 0 : move(markerStart);
  const line = (text: string) => <MarkedLine line={text} marker={marker} color={colors.marker} />;
  const place: React.CSSProperties = {position: 'absolute', left: overlay.x, top: overlay.y, transform: OVERLAY_ANCHOR[overlay.anchor]};
  const label: React.CSSProperties = {fontFamily: fonts.label, fontWeight: 700, fontSize: 28, lineHeight: 1.5, letterSpacing: `${design.labelSpacingEm}em`, textTransform: 'uppercase', color: colors.ink, whiteSpace: 'nowrap'};
  switch (overlay.kind) {
    case 'linie': {
      const [toX, toY] = overlay.to ?? [overlay.x, overlay.y];
      return (
        <svg style={{position: 'absolute', left: 0, top: 0}} width={1920} height={1080}>
          <line x1={overlay.x} y1={overlay.y} x2={overlay.x + (toX - overlay.x) * enter} y2={overlay.y + (toY - overlay.y) * enter} stroke={colors.ink} strokeWidth={RULE} strokeDasharray={overlay.dashed ? '8 8' : undefined} />
        </svg>
      );
    }
    case 'karte':
      return (
        <div style={{...place, clipPath: openClip(enter, surface.shadow)}}>
          <div
            style={{
              background: colors.sheet,
              border: `${EDGE}px solid ${colors.ink}`,
              boxShadow: `${surface.shadow}px ${surface.shadow}px 0 ${colors.ink}`,
              borderRadius: surface.radius,
              padding: '28px 36px 32px',
              maxWidth: OVERLAY_CARD_MAX_WIDTH,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            {overlay.label ? <div style={label}>{line(overlay.label)}</div> : null}
            <div style={{fontFamily: fonts.display, fontWeight: 700, fontSize: 64, lineHeight: 1.1, color: colors.ink}}>{line(overlay.title ?? '')}</div>
            {(overlay.lines ?? []).map((text, index) => (
              <div key={index} style={{fontFamily: fonts.text, fontSize: 40, lineHeight: 1.4, color: colors.ink}}>
                {line(text)}
              </div>
            ))}
          </div>
        </div>
      );
    case 'schritt':
      return (
        <div style={{...place, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16}}>
          <NumberSquare number={overlay.number ?? 0} size={STEP_NUMBER_SIZE} progress={enter} design={design} />
          {overlay.text ? (
            <RisingLine progress={enter}>
              <div style={label}>{line(overlay.text)}</div>
            </RisingLine>
          ) : null}
        </div>
      );
    case 'zeile':
      return (
        <div style={{...place, display: 'flex', alignItems: 'center', gap: 24}}>
          {overlay.number !== undefined ? <NumberSquare number={overlay.number} size={LINE_NUMBER_SIZE} progress={enter} design={design} /> : null}
          <RisingLine progress={enter}>
            <div style={{fontFamily: fonts.display, fontWeight: 700, fontSize: 64, lineHeight: 1.2, color: colors.ink, whiteSpace: 'nowrap'}}>{line(overlay.text ?? '')}</div>
          </RisingLine>
        </div>
      );
    case 'zeichen': {
      // Das Zeichen öffnet sich von oben wie ein Blatt. Das SVG kommt geprüft aus der Szenendatei (nur Formen in
      // Tinte, signIssues).
      const size = overlay.size ?? SIGN_SIZES[1];
      return (
        <div style={{...place, width: size, height: size, clipPath: openClip(enter)}}>
          <div style={{width: size, height: size, lineHeight: 0, fill: colors.ink}} dangerouslySetInnerHTML={{__html: (overlay.svg ?? '').replace(/"#000000"/g, `"${colors.ink}"`)}} />
        </div>
      );
    }
    case 'bezeichnung':
      return (
        <div style={place}>
          <RisingLine progress={enter}>
            <div style={{...label, fontSize: 32, background: colors.sheet, border: `${RULE}px solid ${colors.ink}`, padding: '6px 14px'}}>{line(overlay.text ?? '')}</div>
          </RisingLine>
        </div>
      );
    case 'formen': {
      // Blatt aus Formen (scripts/formen.py des CI): Blätter öffnen sich von oben, mit ihrem Schatten. Jede Gruppe kommt ab
      // ihrem Bild, wie die Szenendatei es nennt: Sie steht mit dem Blatt, steigt aus ihrem Kasten, ihre Felder wachsen,
      // ihre Linien werden gezogen oder sie steht hart. Gruppen liegen in ihrer Reihenfolge übereinander, in einer Gruppe
      // der Text über Linien und Feldern.
      const shapes = overlay.shapes;
      if (!shapes) return null;
      const {width, height} = shapes;
      const whole: React.CSSProperties = {position: 'absolute', left: 0, top: 0, width, height};
      const fills = {weiss: colors.sheet, tinte: colors.ink, gruen: colors.marker} as const;
      const drawGroup = (group: ExplainerShapeGroup, key: number, from: number) => {
        if (group.enter !== 'steht' && frame < from) return null;
        const progress = group.enter === 'steht' || group.enter === 'hart' ? 1 : move(from);
        const marks = group.items.map((item, index) => {
          if (item.shape === 'linie') {
            if (group.enter === 'zieht' && progress <= 0) return null;
            const points = crispPolyline(item.points, item.width);
            const d = (group.enter === 'zieht' ? partialPolyline(points, progress) : points).map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join('');
            return <path key={index} d={d} fill="none" stroke={colors.ink} strokeWidth={item.width} strokeLinecap={item.cap ? 'square' : undefined} strokeDasharray={item.dash?.join(' ')} />;
          }
          if (item.shape === 'feld') {
            // Außenmaße auf ganzen Bildpunkten, die Kante liegt innen; ein Feld wächst von links oder von unten.
            const grows = group.enter === 'waechst';
            const full = {x: Math.round(item.x), y: Math.round(item.y), width: Math.round(item.width), height: Math.round(item.height)};
            const w = grows && group.from !== 'unten' ? full.width * progress : full.width;
            const h = grows && group.from === 'unten' ? full.height * progress : full.height;
            const y = full.y + full.height - h;
            if (w <= 0 || h <= 0) return null;
            if (w <= item.edge || h <= item.edge) return <rect key={index} x={full.x} y={y} width={w} height={h} fill={colors.ink} />;
            return (
              <rect
                key={index}
                x={full.x + item.edge / 2}
                y={y + item.edge / 2}
                width={w - item.edge}
                height={h - item.edge}
                fill={item.fill ? fills[item.fill] : 'none'}
                stroke={item.edge ? colors.ink : undefined}
                strokeWidth={item.edge || undefined}
                strokeDasharray={item.edge ? item.dash?.join(' ') : undefined}
              />
            );
          }
          return null;
        });
        const texts = group.items.map((item, index) =>
          item.shape === 'text' ? (
            <div
              key={index}
              style={{
                position: 'absolute',
                left: item.x,
                top: item.y,
                width: item.width,
                height: item.height,
                display: 'flex',
                alignItems: 'center',
                justifyContent: SHAPE_ALIGN[item.align],
                whiteSpace: 'nowrap',
                color: item.color === 'weiss' ? colors.sheet : colors.ink,
                ...(item.font === 'bezeichnung'
                  ? {fontFamily: fonts.label, fontWeight: 700, fontSize: item.size, lineHeight: 1, letterSpacing: `${design.labelSpacingEm}em`, textTransform: 'uppercase' as const}
                  : item.font === 'titel'
                    ? {fontFamily: fonts.display, fontWeight: 700, fontSize: item.size, lineHeight: 1}
                    : {fontFamily: fonts.text, fontSize: item.size, lineHeight: 1.4}),
              }}
            >
              <div>{line(item.text)}</div>
            </div>
          ) : null,
        );
        const layer = (
          <>
            <svg width={width} height={height} style={{position: 'absolute', left: 0, top: 0, overflow: 'visible'}}>
              {marks}
            </svg>
            {texts}
          </>
        );
        if (group.enter === 'steigt' && group.box) {
          const [, top, , boxHeight] = group.box;
          return (
            <div key={key} style={{...whole, clipPath: `inset(${top}px -${SHAPE_RISE_SIDE}px ${height - top - boxHeight}px -${SHAPE_RISE_SIDE}px)`}}>
              <div style={{...whole, transform: `translateY(${(1 - progress) * boxHeight}px)`}}>{layer}</div>
            </div>
          );
        }
        return (
          <div key={key} style={whole}>
            {layer}
          </div>
        );
      };
      return (
        <div style={{...place, width, height}}>
          {shapes.sheets.map((sheet, s) => {
            if (frame < sheet.frame) return null;
            // Ein Blatt ohne Fläche (Begriffs- und Zahlkarte) öffnet sich nicht: Jede Gruppe kommt in ihrer eigenen Bewegung.
            // Beim Gehen schließt es sich wie jedes Blatt.
            const open = sheet.plain ? 1 - leave : s === 0 ? enter : move(sheet.frame) * (1 - leave);
            const clip = `inset(${sheet.y}px ${width - sheet.x - sheet.width - surface.shadow}px ${height - sheet.y - open * (sheet.height + surface.shadow)}px ${sheet.x}px)`;
            return (
              <div key={s} style={{...whole, clipPath: clip}}>
                {sheet.plain ? null : (
                  <div style={{position: 'absolute', boxSizing: 'border-box', left: sheet.x, top: sheet.y, width: sheet.width, height: sheet.height, background: colors.sheet, border: `${EDGE}px solid ${colors.ink}`, boxShadow: `${surface.shadow}px ${surface.shadow}px 0 ${colors.ink}`, borderRadius: surface.radius}} />
                )}
                {shapes.groups.map((group, g) => (group.sheet === s ? drawGroup(group, g, group.frame ?? sheet.frame) : null))}
              </div>
            );
          })}
        </div>
      );
    }
    case 'tabelle': {
      const table = overlay.table;
      if (!table) return null;
      // Ein Teil, der mit dem Blatt kommt, steigt nicht: Das Blatt deckt ihn beim Öffnen auf.
      const rise = (from: number) => (from <= overlay.frame ? 1 : move(from));
      const cell = (from: number, height: number, width: number, centered: boolean, content: React.ReactNode) => (
        <div style={{width, height, overflow: 'hidden', flex: 'none', position: 'relative'}}>
          {frame >= from ? (
            <div style={{position: 'absolute', inset: 0, transform: riseTransform(rise(from)), display: 'flex', alignItems: 'center', justifyContent: centered ? 'center' : 'flex-start', padding: `0 ${TABLE.pad}px`}}>
              {content}
            </div>
          ) : null}
        </div>
      );
      const isGap = (row: number, column: number) => table.gaps.some(([r, c]) => r === row && c === column);
      return (
        <div style={{...place, clipPath: openClip(enter, surface.shadow)}}>
          <div style={{background: colors.sheet, border: `${EDGE}px solid ${colors.ink}`, boxShadow: `${surface.shadow}px ${surface.shadow}px 0 ${colors.ink}`, borderRadius: surface.radius, width: 'max-content'}}>
            <div style={{display: 'flex', borderBottom: `${EDGE}px solid ${colors.ink}`}}>
              {table.head.map((text, column) => (
                <div key={column}>{cell(table.headFrames[column], TABLE.head, table.widths[column], false, <div style={label}>{line(text)}</div>)}</div>
              ))}
            </div>
            {table.rows.map((row, r) => (
              <div key={r} style={{display: 'flex', borderTop: r > 0 ? `${RULE}px solid ${colors.ink}` : undefined}}>
                {row.map((text, c) => {
                  const from = table.cellFrames[r][c];
                  const width = table.widths[c];
                  const content =
                    text === '✓' ? (
                      <svg width={TABLE.sign} height={TABLE.sign} viewBox="0 0 40 40" style={{display: 'block'}}>
                        <path d="M7 21 L16 30 L33 10" fill="none" stroke={colors.ink} strokeWidth={EDGE} strokeLinecap="square" />
                      </svg>
                    ) : (
                      <div style={{fontFamily: fonts.text, fontSize: 32, lineHeight: 1.4, color: colors.ink, whiteSpace: 'nowrap'}}>{line(text)}</div>
                    );
                  return (
                    <div key={c} style={{position: 'relative'}}>
                      {cell(from, TABLE.row, width, text === '✓' || text === '–', content)}
                      {isGap(r, c) && frame >= from ? (
                        <div style={{position: 'absolute', inset: 0, overflow: 'hidden'}}>
                          <svg width={width} height={TABLE.row} style={{position: 'absolute', left: 0, top: 0, transform: riseTransform(rise(from))}}>
                            <rect x={TABLE.gapInset} y={TABLE.gapInset} width={width - 2 * TABLE.gapInset} height={TABLE.row - 2 * TABLE.gapInset} fill="none" stroke={colors.ink} strokeWidth={RULE} strokeDasharray="8 8" />
                          </svg>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      );
    }
    case 'balken': {
      const bars = overlay.bars ?? [];
      return (
        <div style={{...place, clipPath: openClip(enter, surface.shadow)}}>
          <div
            style={{
              background: colors.sheet,
              border: `${EDGE}px solid ${colors.ink}`,
              boxShadow: `${surface.shadow}px ${surface.shadow}px 0 ${colors.ink}`,
              borderRadius: surface.radius,
              padding: `${BARS.padTop}px ${BARS.padSide}px ${BARS.padBottom}px`,
              display: 'flex',
              flexDirection: 'column',
              gap: BARS.gap,
              width: 'max-content',
            }}
          >
            {bars.map((bar, index) => {
              const stands = frame >= bar.frame + ENTER_FRAMES;
              return (
                <div key={index}>
                  <div style={{...label, height: BARS.label}}>{bar.label}</div>
                  <div style={{display: 'flex', alignItems: 'center', gap: BARS.valueGap, marginTop: BARS.labelGap, height: BARS.height}}>
                    {/* Der Platz des ganzen Balkens steht fest, damit das Blatt beim Wachsen seine Breite behält. */}
                    <div style={{width: bar.length, height: BARS.height, flex: 'none'}}>
                      {frame >= bar.frame ? (
                        <div style={{width: Math.round(bar.length * move(bar.frame)), height: BARS.height, background: colors.sheet, border: `${EDGE}px solid ${colors.ink}`, boxSizing: 'border-box'}} />
                      ) : null}
                    </div>
                    <div style={{fontFamily: fonts.text, fontSize: 32, lineHeight: 1.4, color: colors.ink, whiteSpace: 'nowrap', visibility: stands ? 'visible' : 'hidden'}}>
                      <MarkedLine line={overlay.markedBar === index ? `*${bar.value}*` : bar.value} marker={marker} color={colors.marker} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      );
    }
    case 'stapelbalken': {
      const stack = overlay.stack;
      if (!stack) return null;
      // Stand zum Bild: Mit jedem Wechsel gleiten die Abschnitte auf der Hauskurve zum nächsten Stand, der Maßstab bleibt.
      const state = stack.changeFrames.filter((at) => frame >= at).length;
      const glide = state > 0 ? move(stack.changeFrames[state - 1]) : 1;
      const between = (values: readonly number[]) => (state > 0 ? values[state - 1] + (values[state] - values[state - 1]) * glide : values[0]);
      const hasValues = stack.sections.some((section) => section.values?.some((value) => value !== null));
      const rowHeight = hasValues ? STACK.rowWithValue : STACK.row;
      const barTop = EDGE + STACK.padTop;
      const barBottom = barTop + STACK.height;
      let next = EDGE + STACK.padSide;
      const sections = stack.sections.map((section, index) => {
        const grow = frame >= section.frame ? move(section.frame) : 0;
        const width = between(section.widths) * grow;
        const left = next;
        next += width;
        // Herausgenommen: Die Bezeichnung geht hart mit dem Beginn des Wechsels, der Abschnitt gleitet auf 0.
        const gone = section.widths[state] === 0;
        const row = gone ? 0 : between(section.rows.map((r) => r ?? 0));
        const top = barBottom + STACK.below + row * (rowHeight + STACK.rowGap);
        const changing = state > 0 && glide < 1 && section.values?.[state] !== section.values?.[state - 1];
        const value = section.values?.[state] ?? null;
        return {section, index, grow, width, left, gone, top, value: changing ? null : value};
      });
      const markedText = (text: string, index: number) => (overlay.markedSection === index ? `*${text}*` : text);
      return (
        <div style={{...place, clipPath: openClip(enter, surface.shadow)}}>
          <div style={{position: 'relative', width: stack.width, height: stack.height, boxSizing: 'border-box', background: colors.sheet, border: `${EDGE}px solid ${colors.ink}`, boxShadow: `${surface.shadow}px ${surface.shadow}px 0 ${colors.ink}`, borderRadius: surface.radius}}>
            <div style={{position: 'absolute', left: -EDGE, top: -EDGE, width: stack.width, height: stack.height}}>
              <svg width={stack.width} height={stack.height} style={{position: 'absolute', left: 0, top: 0}}>
                {sections.map(({section, index, width, left}) =>
                  width > 0.5 ? (
                    <rect
                      key={index}
                      x={left + CRISP}
                      y={barTop + CRISP}
                      width={width}
                      height={STACK.height}
                      fill={colors.sheet}
                      stroke={colors.ink}
                      strokeWidth={EDGE}
                      strokeDasharray={section.dashed ? STACK.dashed : undefined}
                    />
                  ) : null,
                )}
                {sections.map(({index, grow, left, gone, top}) =>
                  grow > 0 && !gone ? <line key={index} x1={left + STACK.inset} y1={barBottom} x2={left + STACK.inset} y2={barBottom + (top + rowHeight / 2 - barBottom) * grow} stroke={colors.ink} strokeWidth={RULE} /> : null,
                )}
              </svg>
              {sections.map(({section, index, grow, left, gone, top, value}) =>
                grow > 0 && !gone ? (
                  <div key={index} style={{position: 'absolute', left: left + 2 * STACK.inset, top, height: rowHeight, overflow: 'hidden', paddingRight: 12}}>
                    <div style={{height: rowHeight, display: 'flex', alignItems: 'center', gap: STACK.valueGap, transform: riseTransform(grow)}}>
                      <div style={label}>{value === null && !hasValues ? line(markedText(section.label, index)) : section.label}</div>
                      {hasValues ? (
                        <div style={{fontFamily: fonts.text, fontSize: 32, lineHeight: 1.4, color: colors.ink, whiteSpace: 'nowrap', visibility: value !== null && frame >= section.frame + ENTER_FRAMES ? 'visible' : 'hidden'}}>
                          {line(markedText(value ?? section.values?.[0] ?? '', index))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null,
              )}
            </div>
          </div>
        </div>
      );
    }
    case 'liniendiagramm': {
      const chart = overlay.chart;
      if (!chart) return null;
      const [fieldX, fieldY, fieldWidth, fieldHeight] = chart.field;
      const axisY = fieldY + fieldHeight;
      const marked = overlay.markedPoint;
      const markedAt = marked ? chart.lines[marked.line]?.points[marked.point] : undefined;
      return (
        <div style={{...place, clipPath: openClip(enter, surface.shadow)}}>
          <div style={{position: 'relative', width: chart.width, height: chart.height, boxSizing: 'border-box', background: colors.sheet, border: `${EDGE}px solid ${colors.ink}`, boxShadow: `${surface.shadow}px ${surface.shadow}px 0 ${colors.ink}`, borderRadius: surface.radius}}>
            <div style={{position: 'absolute', left: -EDGE, top: -EDGE, width: chart.width, height: chart.height}}>
              <svg width={chart.width} height={chart.height} style={{position: 'absolute', left: 0, top: 0}}>
                {/* Achsen links und unten stehen mit dem Blatt, dazu die Teilstriche der Zeitpunkte, die zählen. */}
                <path d={`M${fieldX} ${fieldY} V${axisY} H${fieldX + fieldWidth}`} fill="none" stroke={colors.ink} strokeWidth={RULE} strokeLinecap="square" />
                {chart.axis.map((tick, index) => (
                  <line key={index} x1={tick.x} y1={axisY} x2={tick.x} y2={axisY + CHART.tick} stroke={colors.ink} strokeWidth={RULE} />
                ))}
                {chart.lines.map((chartLine, index) => {
                  // Jede Linie wird gezogen, Schritt für Schritt von ihrem Stand bis zum Punkt des Schritts.
                  const points = chartLine.points.map(([x, y]) => ({x, y}));
                  const lengths = points.map((_, i) => polylineLength(points.slice(0, i + 1)));
                  let drawn = 0;
                  let reached = 0;
                  for (const step of chartLine.steps) {
                    if (frame < step.frame) break;
                    drawn = lengths[reached] + (lengths[step.to] - lengths[reached]) * move(step.frame);
                    reached = step.to;
                  }
                  if (drawn <= 0) return null;
                  const total = lengths[lengths.length - 1];
                  return (
                    <path
                      key={index}
                      d={`M${chartLine.points.map(([x, y]) => `${x} ${y}`).join(' L')}`}
                      fill="none"
                      stroke={colors.ink}
                      strokeWidth={EDGE}
                      strokeLinejoin="miter"
                      strokeMiterlimit={10}
                      {...drawStroke(total, drawn / total)}
                    />
                  );
                })}
                {marked && markedAt && frame >= marked.frame ? <rect x={markedAt[0] - CHART.point / 2} y={markedAt[1] - CHART.point / 2} width={CHART.point} height={CHART.point} fill={colors.ink} /> : null}
              </svg>
              {chart.unit ? <div style={{...label, position: 'absolute', left: fieldX, top: fieldY - CHART.unitGap - CHART.label, height: CHART.label}}>{chart.unit}</div> : null}
              {chart.axis.map((tick, index) => (
                <div key={index} style={{...label, position: 'absolute', left: tick.left, top: axisY + CHART.axisGap, height: CHART.label}}>
                  {tick.label}
                </div>
              ))}
              {chart.lines.map((chartLine, index) => {
                // Die Bezeichnung am Ende steigt mit dem Schritt, der die Linie ans Ende zieht.
                const last = chartLine.steps[chartLine.steps.length - 1];
                const [endX] = chartLine.points[chartLine.points.length - 1];
                return frame >= last.frame ? (
                  <div key={index} style={{position: 'absolute', left: endX + CHART.endGap, top: chartLine.labelY - CHART.label / 2, height: CHART.label, overflow: 'hidden', paddingRight: 12}}>
                    <div style={{...label, transform: riseTransform(move(last.frame))}}>{chartLine.label}</div>
                  </div>
                ) : null;
              })}
              {/* Nur der Wert, der zählt, steht als Zahl über seinem Punkt: hart, sobald die Linie ihn erreicht hat. */}
              {marked && frame >= marked.frame ? (
                <div style={{position: 'absolute', left: marked.x, top: marked.y, transform: 'translateX(-50%)', fontFamily: fonts.text, fontSize: 32, lineHeight: 1.4, color: colors.ink, whiteSpace: 'nowrap'}}>{line(`*${marked.value}*`)}</div>
              ) : null}
            </div>
          </div>
        </div>
      );
    }
  }
};

/** Bilder der Szenendateien, je Adresse einmal geladen. */
const loadedFilms = new Map<string, LoadedFilm>();
const pendingFilms = new Map<string, Promise<LoadedFilm>>();

export function loadFilm(src: string): Promise<LoadedFilm> {
  let pending = pendingFilms.get(src);
  if (!pending) {
    pending = fetch(src)
      .then((response) => {
        if (!response.ok) throw new Error(`Die Szenendatei ließ sich nicht laden (HTTP ${response.status}).`);
        return response.json() as Promise<{frames: string[]; overlays?: ExplainerOverlay[]}>;
      })
      .then((data) => {
        const film = {frames: data.frames, overlays: data.overlays ?? []};
        loadedFilms.set(src, film);
        return film;
      });
    pendingFilms.set(src, pending);
  }
  return pending;
}

/** Gibt die Bilder einer Szenendatei frei, die nicht mehr gezeigt wird. Eine ganze Szene braucht viele Megabyte. */
export function forgetFilm(src: string): void {
  loadedFilms.delete(src);
  pendingFilms.delete(src);
}

/** Gezeichnete Szene: zeigt Bild für Bild das SVG aus der Szenendatei, darüber den Untertitel. */
const SceneFilm: React.FC<{scene: PlacedScene; film: ExplainerFilm; design: ExplainerDesign}> = ({scene, film, design}) => {
  const frame = useCurrentFrame();
  const [loaded, setLoaded] = useState<LoadedFilm | null>(() => loadedFilms.get(film.src) ?? null);
  const [handle] = useState(() => (loadedFilms.has(film.src) ? null : delayRender(`Szene ${scene.id} laden`)));
  useEffect(() => {
    if (handle === null) return;
    loadFilm(film.src).then(
      (result) => {
        setLoaded(result);
        continueRender(handle);
      },
      (error: unknown) => cancelRender(error),
    );
  }, [film.src, handle]);
  if (!loaded) return null;
  const {frames} = loaded;
  const svg = frames[Math.min(Math.max(frame, 0), frames.length - 1)];
  const raster = rasterFrame(svg);
  const area: React.CSSProperties = {position: 'absolute', left: 0, top: 0, width: 1920, height: 1080};
  return (
    <AbsoluteFill>
      {raster ? <Img src={raster} style={area} /> : <div style={area} dangerouslySetInnerHTML={{__html: svg}} />}
      {loaded.overlays.map((overlay) => (
        // An der Kennung findet der Editor die Einblendung, die der Nutzer gerade zieht.
        <div key={overlay.id} data-overlay={overlay.id}>
          <Overlay overlay={overlay} frame={frame} design={design} />
        </div>
      ))}
      <Caption scene={scene} design={design} />
    </AbsoluteFill>
  );
};

/** Lädt mehrere Szenendateien und hält das Rendern an, bis alle da sind. */
function useFilms(srcs: readonly string[], label: string): LoadedFilm[] | null {
  const ready = () => (srcs.every((src) => loadedFilms.has(src)) ? srcs.map((src) => loadedFilms.get(src)!) : null);
  const [loaded, setLoaded] = useState<LoadedFilm[] | null>(ready);
  const [handle] = useState(() => (ready() ? null : delayRender(label)));
  const key = srcs.join('|');
  useEffect(() => {
    if (handle === null) return;
    Promise.all(srcs.map(loadFilm)).then(
      (result) => {
        setLoaded(result);
        continueRender(handle);
      },
      (error: unknown) => cancelRender(error),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, handle]);
  return loaded;
}

const WIDTH = 1920;
const HEIGHT = 1080;

/**
 * Hält das Rendern in jedem Bild an, bis die Rasterbilder unter `root` entschlüsselt sind. Ein Effekt auf der Zeichenfläche
 * liefert sein Bild als <image>; im SVG eines Übergangs lädt der Browser es nebenher, und das Bild davor wäre leer.
 */
function useDecodedImages(root: React.RefObject<HTMLDivElement | null>, frame: number, active: boolean): void {
  useLayoutEffect(() => {
    if (!active || !root.current) return;
    const images = [...root.current.querySelectorAll('image')] as (SVGImageElement & {decode(): Promise<void>})[];
    if (images.length === 0) return;
    const handle = delayRender('Bild eines Effekts entschlüsseln');
    let shown = true;
    Promise.all(images.map((image) => image.decode())).then(
      () => continueRender(handle),
      // In der Vorschau ist das Bild beim Springen schon wieder fort, bevor es entschlüsselt ist.
      (error: unknown) => (shown ? cancelRender(error) : continueRender(handle)),
    );
    return () => {
      shown = false;
      continueRender(handle);
    };
  }, [root, frame, active]);
}

/** Inhalt eines Bilds einer Szene als SVG-Fragment, mit eigenen Kennungen, damit zwei Szenen nebeneinander stehen können. */
function sceneSvg(frames: readonly string[], which: 'A' | 'B'): string {
  const svg = which === 'A' ? frames[frames.length - 1] : frames[0];
  return prefixSvgIds(svg, `u${which}-`);
}

/**
 * Übergang mit Zweck (VIDEO.md des CI, Abschnitt 6): zeigt das letzte Bild der Szene davor und das erste der nächsten
 * nach transitionState. Kamerabewegungen fahren über eine Welt aus beiden Bildern; Striche behalten ihre Stärke
 * (non-scaling-stroke), das Raster wächst wie in jeder Fahrt. Blenden, Vorhang und Wischen decken mit Schwarz ab.
 * Ohne Deckkraft, ohne Untertitel.
 *
 * Einblendungen, die am Ende der Szene davor noch stehen, gehören zu ihrem Bild: Sie bleiben im Übergang stehen, werden
 * mit dem Bild abgedeckt, fahren in einer Kamerabewegung mit und gehen mit dem Blatt einer Rückblende. Ohne das
 * verschwänden sie im ersten Bild des Übergangs hart. Die neue Szene bringt ihre Einblendungen erst selbst.
 */
const TransitionPiece: React.FC<{piece: NonNullable<PlacedScene['transitionPiece']>; design: ExplainerDesign}> = ({piece, design}) => {
  const frame = useCurrentFrame();
  const films = useFilms([piece.from.src, piece.to.src], `Übergang ${piece.kind} laden`);
  const root = useRef<HTMLDivElement>(null);
  useDecodedImages(root, frame, films !== null && piece.whole === true);
  if (!films) return null;
  const svg = {A: sceneSvg(films[0].frames, 'A'), B: sceneSvg(films[1].frames, 'B')};
  const state: TransitionState = transitionState(piece, frame, HOUSE_EASING);
  const ink = design.colors.ink;
  const layer: React.CSSProperties = {position: 'absolute', left: 0, top: 0};
  // Stand der Einblendungen im letzten Bild der Szene davor; was schon gegangen ist, zeichnet Overlay nicht mehr.
  const lastFrame = films[0].frames.length - 1;
  const standing = films[0].overlays.map((overlay) => <Overlay key={overlay.id} overlay={overlay} frame={lastFrame} design={design} />);
  if (state.mode === 'welt') {
    const [viewX, viewY, viewWidth] = state.view;
    const perPixel = viewWidth / WIDTH;
    const old = state.sheets.find((sheet) => sheet.scene === 'A');
    // Das Bild eines Effekts bleibt ganz: Es darf unten hinausreichen, und seine Striche tragen eigene Maßstäbe (effectIssues
    // lässt hier nur das Schieben zu, das nichts vergrößert).
    const height = piece.whole ? HEIGHT : TRANSITION.free;
    return (
      <AbsoluteFill ref={root} style={{background: design.colors.background}}>
        <style>{'.uebergang *{vector-effect:non-scaling-stroke}'}</style>
        <svg className={piece.whole ? undefined : 'uebergang'} style={layer} width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
          <defs>
            <clipPath id="uebergang-frei">
              <rect width={WIDTH} height={height} />
            </clipPath>
          </defs>
          <g clipPath="url(#uebergang-frei)">
            <svg width={WIDTH} height={HEIGHT} viewBox={state.view.join(' ')}>
              {state.sheets.map((sheet) => (
                <g key={sheet.scene}>
                  {state.framed ? (
                    <rect x={sheet.x + TRANSITION.shadow * perPixel} y={sheet.y + TRANSITION.shadow * perPixel} width={WIDTH} height={HEIGHT} fill={ink} />
                  ) : null}
                  <svg x={sheet.x} y={sheet.y} width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} overflow="hidden" dangerouslySetInnerHTML={{__html: svg[sheet.scene]}} />
                  {state.framed ? <rect x={sheet.x} y={sheet.y} width={WIDTH} height={HEIGHT} fill="none" stroke={ink} strokeWidth={TRANSITION.edge} /> : null}
                </g>
              ))}
              {state.black.map(([x, y, w, h]) => (
                <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} fill={ink} />
              ))}
            </svg>
          </g>
        </svg>
        {old && standing.length > 0 ? (
          // Die Einblendungen liegen auf dem Bild der alten Szene und fahren mit ihm, abgeschnitten wie die Bühne.
          <div style={{...layer, width: WIDTH, height, overflow: 'hidden'}}>
            <div
              style={{
                ...layer,
                width: WIDTH,
                height: HEIGHT,
                overflow: 'hidden',
                transformOrigin: '0 0',
                transform: `translate(${(old.x - viewX) / perPixel}px, ${(old.y - viewY) / perPixel}px) scale(${1 / perPixel})`,
              }}
            >
              {standing}
            </div>
          </div>
        ) : null}
      </AbsoluteFill>
    );
  }
  const {wipe, curtain, iris, leaf} = state;
  const hole = iris
    ? iris.round
      ? <circle cx={iris.cx} cy={iris.cy} r={iris.r} fill="#000000" />
      : <rect x={iris.cx - iris.r} y={iris.cy - iris.r} width={2 * iris.r} height={2 * iris.r} fill="#000000" />
    : null;
  return (
    <AbsoluteFill ref={root} style={{background: design.colors.background}}>
      <svg style={layer} width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        <g dangerouslySetInnerHTML={{__html: svg[state.base]}} />
      </svg>
      {state.base === 'A' && standing.length > 0 ? <div style={{...layer, width: WIDTH, height: HEIGHT, overflow: 'hidden'}}>{standing}</div> : null}
      <svg style={layer} width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} shapeRendering="crispEdges">
        <defs>
          <clipPath id="uebergang-wisch">
            <rect width={wipe ? Math.round(wipe.reveal) : 0} height={HEIGHT} />
          </clipPath>
          <mask id="uebergang-blende">
            <rect width={WIDTH} height={HEIGHT} fill="#ffffff" />
            {hole}
          </mask>
        </defs>
        {wipe ? (
          // Papier unter der neuen Szene, damit Einblendungen der alten nicht durchscheinen
          <g clipPath="url(#uebergang-wisch)">
            <rect width={WIDTH} height={HEIGHT} fill={design.colors.background} />
            <g shapeRendering="auto" dangerouslySetInnerHTML={{__html: svg.B}} />
          </g>
        ) : null}
        {wipe ? <rect x={Math.round(wipe.band[0])} y={0} width={wipe.band[2]} height={HEIGHT} fill={ink} /> : null}
        {curtain !== undefined && curtain > 0 ? (
          <>
            <rect x={0} y={0} width={Math.round(curtain)} height={HEIGHT} fill={ink} />
            <rect x={WIDTH - Math.round(curtain)} y={0} width={Math.round(curtain)} height={HEIGHT} fill={ink} />
          </>
        ) : null}
        {iris ? <rect width={WIDTH} height={HEIGHT} fill={ink} mask="url(#uebergang-blende)" /> : null}
        {leaf ? (
          // Rückblende: Das Frühere liegt als Blatt über dem Bild, mit Kante und hartem Schatten an seiner rechten Seite,
          // auf ganzen Bildpunkten. Papier unter der Szene, damit nichts vom Bild darunter durchscheint.
          <g transform={`translate(${Math.round(leaf.x)} 0)`}>
            <rect width={WIDTH} height={HEIGHT} fill={design.colors.background} />
            <svg width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} overflow="hidden" shapeRendering="auto" dangerouslySetInnerHTML={{__html: svg[leaf.scene]}} />
            <rect x={WIDTH} y={0} width={TRANSITION.edge + TRANSITION.leafShadow} height={HEIGHT} fill={ink} />
          </g>
        ) : null}
      </svg>
      {leaf && leaf.scene === 'A' && standing.length > 0 ? (
        // Ende der Rückblende: Was auf dem Früheren steht, geht mit dem Blatt.
        <div style={{...layer, left: Math.round(leaf.x), width: WIDTH, height: HEIGHT, overflow: 'hidden'}}>{standing}</div>
      ) : null}
    </AbsoluteFill>
  );
};

/** Einspieler (Intro, Outro): der fertige Film über das ganze Bild. Seinen Ton mischt FFmpeg wie jeden Klang. */
const ClipFilm: React.FC<{src: string}> = ({src}) => {
  const onError = useRemotionEnvironment().isRendering ? onMediaErrorWhileRendering : undefined;
  return (
    <AbsoluteFill>
      <Video src={src} muted objectFit="fill" style={{width: '100%', height: '100%'}} onError={onError} />
    </AbsoluteFill>
  );
};

/**
 * Fortschritt: Linie über den ganzen Film oberhalb der Freizone, Marker für die laufende Szene, Uhr und Titel oben rechts.
 * Nur über Tafeln: In einer gezeichneten Szene, auf einer Kapitel- und einer Rahmenkarte gehört das Bild ihr allein.
 */
const Progress: React.FC<{props: ExplainerProps}> = ({props}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const {design, scenes, durationInFrames, title} = props;
  const current = sceneAtFrame(props, frame);
  if (current.film || current.chapterCard || current.frameCard || current.clip || current.transitionPiece) return null;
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

/**
 * Vorschau eines Erklärfilms: eine Tafel, die gezeichnete Szene, eine Kapitel- oder Rahmenkarte, Untertitel aus dem Sprechertext,
 * Fortschritt am unteren Rand.
 */
export const Erklaerfilm: React.FC<ExplainerProps> = (props) => {
  loadExplainerFonts(props.design.fontFiles);
  // Ohne Untertitel im Bild (Web-Fassung) zeichnet keine Szene ihre Untertitel, sie stehen nur in der SRT-Datei.
  // Untertitel stehen nie im Bild (VIDEO.md des CI, Abschnitt 2), nur auf ausdrücklichen Wunsch in einer Prüffassung.
  const scenes = props.captionsInPicture === true ? props.scenes : props.scenes.map((scene) => ({...scene, captions: []}));
  return (
    <AbsoluteFill style={{background: props.design.colors.background}}>
      {scenes.map((scene) => (
        <Sequence key={`${scene.id}-${scene.startFrame}`} from={scene.startFrame} durationInFrames={scene.frames} name={`Szene ${scene.id}`}>
          {scene.clipSrc !== undefined ? (
            <ClipFilm src={scene.clipSrc} />
          ) : scene.frameCard ? (
            <AbsoluteFill>
              <FrameCard scene={scene} card={scene.frameCard} design={props.design} />
              {/* Nur eine gesprochene Karte hat Untertitel, wie jede Szene mit Stimme. */}
              <Caption scene={scene} design={props.design} />
            </AbsoluteFill>
          ) : scene.chapterCard ? (
            <ChapterCard card={scene.chapterCard} design={props.design} />
          ) : scene.transitionPiece ? (
            <TransitionPiece piece={scene.transitionPiece} design={props.design} />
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
