import {EXPLAINER_FORMAT} from '../../shared/format';
import type {ExplainerDesign} from '../../shared/explainerDesign';
import {
  axisTicks,
  type Point,
  polygonPath,
  polylineLength,
  polylinePath,
  radarPoints,
  radarSpokes,
  type RoleShape,
  rolePath,
  rolePerimeter,
  stairPoints,
  stationPositions,
} from '../../shared/explainerGeometry';
import {drawStroke} from '../../shared/explainerMotion';
import {useCameraZoom} from './Kamera';
import {Steigt, useClipId} from './Erscheinen';
import {type Timing, useProgress, useReached} from './zeit';

/**
 * Zeichenfläche über das ganze Bild. Linien behalten ihre Stärke auch unter einer Kamerafahrt mit Zoom
 * (vector-effect: non-scaling-stroke).
 */
const Svg: React.FC<{name: string; children: React.ReactNode; style?: React.CSSProperties}> = ({name, children, style}) => {
  const zoom = useCameraZoom();
  return (
    <svg
      data-baustein={name}
      width={EXPLAINER_FORMAT.width * zoom}
      height={EXPLAINER_FORMAT.height * zoom}
      viewBox={`0 0 ${EXPLAINER_FORMAT.width * zoom} ${EXPLAINER_FORMAT.height * zoom}`}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        overflow: 'visible',
        transformOrigin: '0 0',
        transform: zoom === 1 ? undefined : `scale(${1 / zoom})`,
        ...style,
      }}
    >
      <g transform={zoom === 1 ? undefined : `scale(${zoom})`}>{children}</g>
    </svg>
  );
};

const NON_SCALING = {vectorEffect: 'non-scaling-stroke'} as const;

/**
 * Linie durch die Punkte mit Zeichenbewegung. Gestrichelt heißt „nur angedeutet“; ab solidAtSec wird die Linie hart
 * zur durchgezogenen (etwas ist jetzt verbunden).
 */
export const Linie: React.FC<{
  design: ExplainerDesign;
  points: Point[];
  dashed?: boolean;
  solidAtSec?: number;
  fine?: boolean;
} & Timing> = ({design, points, dashed = false, solidAtSec, fine = false, ...timing}) => {
  const p = useProgress(design, timing);
  const solid = useReached(solidAtSec);
  const {form, colors} = design;
  const isDashed = dashed && !solid;
  const draw = drawStroke(polylineLength(points), p, isDashed ? form.ruleDashed : undefined);
  return (
    <Svg name={isDashed ? 'linie-gestrichelt' : 'linie'}>
      <path
        d={polylinePath(points)}
        fill="none"
        stroke={colors.ink}
        strokeWidth={fine ? form.ruleFine : isDashed ? form.ruleDashed.width : form.rule}
        strokeLinecap="butt"
        strokeLinejoin="miter"
        {...draw}
        style={NON_SCALING}
      />
    </Svg>
  );
};

/**
 * Der grüne Punkt, roter Faden der Serie: immer mit schwarzer Kontur (Grün auf Papier hat nur 1,30 : 1 Kontrast).
 * Er erscheint, indem seine Kontur gezogen wird; die grüne Fläche steht, sobald die Kontur geschlossen ist. Er kann
 * von from nach to gleiten (moveAtSec, moveDurSec); ohne Dauer springt er hart.
 */
export const Punkt: React.FC<{
  design: ExplainerDesign;
  at: Point;
  to?: Point;
  moveAtSec?: number;
  moveDurSec?: number;
  radius?: number;
} & Timing> = ({design, at, to, moveAtSec, moveDurSec, radius = 28, ...timing}) => {
  const appear = useProgress(design, timing);
  const move = useProgress(design, {atSec: moveAtSec ?? Number.POSITIVE_INFINITY, durSec: moveDurSec ?? 0});
  const target = to ?? at;
  const cx = at.x + (target.x - at.x) * move;
  const cy = at.y + (target.y - at.y) * move;
  const {colors, form} = design;
  const ring = drawStroke(2 * Math.PI * radius, appear);
  return (
    <Svg name="punkt">
      <circle
        cx={cx}
        cy={cy}
        r={radius}
        fill={appear >= 1 ? colors.signal : 'none'}
        stroke={colors.ink}
        strokeWidth={form.rule}
        {...ring}
        style={NON_SCALING}
      />
    </Svg>
  );
};

/**
 * Rollenform: Kreis (Fachkraft), Quadrat (Leitung), Dreieck (Personalvertretung). Weiß gefüllt, schwarze Kontur.
 * Die Kontur wird gezogen, die weiße Fläche steht, sobald sie geschlossen ist; die Bezeichnung steigt aus ihrer Zeile.
 */
export const Rolle: React.FC<{
  design: ExplainerDesign;
  shape: RoleShape;
  at: Point;
  half?: number;
  label?: string;
} & Timing> = ({design, shape, at, half = 56, label, ...timing}) => {
  const p = useProgress(design, timing);
  const {colors, form, type} = design;
  const draw = drawStroke(rolePerimeter(shape, half), p);
  const clipId = useClipId('rolle');
  // Zeile der Bezeichnung: Grundlinie, darüber die Schriftgröße, darunter Platz bis zur Zeilenkante.
  const labelSize = 28;
  const baseline = at.y + half + 48;
  const lineTop = baseline - labelSize;
  const lineHeight = Math.round(labelSize * 1.3);
  return (
    <Svg name={`rolle-${shape}`}>
      <path
        d={rolePath(shape, at, half)}
        fill={p >= 1 ? colors.surface : 'none'}
        stroke={colors.ink}
        strokeWidth={form.rule}
        strokeLinejoin="miter"
        {...draw}
        style={NON_SCALING}
      />
      {label ? (
        <>
          <clipPath id={clipId}>
            <rect x={at.x - 400} y={lineTop} width={800} height={lineHeight} />
          </clipPath>
          <g clipPath={`url(#${clipId})`}>
            <text
              x={at.x}
              y={baseline}
              textAnchor="middle"
              fontFamily={type.label}
              fontWeight={type.labelWeight}
              fontSize={labelSize}
              letterSpacing={`${type.labelTracking}em`}
              fill={colors.ink}
              transform={`translate(0 ${Math.round((1 - p) * lineHeight * 100) / 100})`}
            >
              {label.toUpperCase()}
            </text>
          </g>
        </>
      ) : null}
    </Svg>
  );
};

/** Waagerechte Achse mit Teilstrichen (fein, 2 px) und Beschriftung unter den Teilstrichen. */
export const Achse: React.FC<{
  design: ExplainerDesign;
  from: Point;
  length: number;
  ticks: string[];
} & Timing> = ({design, from, length, ticks, ...timing}) => {
  const p = useProgress(design, timing);
  const {colors, form, type} = design;
  const draw = drawStroke(length, p);
  return (
    <Svg name="achse">
      <path d={`M ${from.x} ${from.y} H ${from.x + length}`} stroke={colors.ink} strokeWidth={form.rule} {...draw} style={NON_SCALING} />
      {axisTicks({count: ticks.length, from: from.x, to: from.x + length}).map(({position, index}) => (
        <g key={index} opacity={p > 0 && p >= (position - from.x) / length ? 1 : 0}>
          <path d={`M ${position} ${from.y - 14} V ${from.y + 14}`} stroke={colors.ink} strokeWidth={form.ruleFine} style={NON_SCALING} />
          <text
            x={position}
            y={from.y + 56}
            textAnchor="middle"
            fontFamily={type.label}
            fontWeight={type.labelWeight}
            fontSize={28}
            letterSpacing={`${type.labelTracking}em`}
            fill={colors.ink}
          >
            {ticks[index].toUpperCase()}
          </text>
        </g>
      ))}
    </Svg>
  );
};

/**
 * Pfad der Serie: eine Linie mit Stationen als kurze Querstriche (der Kreis bleibt der Fachkraft vorbehalten).
 * Bereits gegangene Strecke durchgezogen, der Rest gestrichelt.
 */
export const Pfad: React.FC<{
  design: ExplainerDesign;
  from: Point;
  length: number;
  stations: string[];
  reached?: number;
} & Timing> = ({design, from, length, stations, reached = 0, ...timing}) => {
  const p = useProgress(design, timing);
  const {colors, form, type} = design;
  const xs = stationPositions(stations.length, from.x, from.x + length);
  const split = reached > 0 ? xs[Math.min(reached, xs.length) - 1] : from.x;
  const solidLength = split - from.x;
  const dashedLength = from.x + length - split;
  return (
    <Svg name="pfad">
      {solidLength > 0 ? (
        <path
          d={`M ${from.x} ${from.y} H ${split}`}
          stroke={colors.ink}
          strokeWidth={form.rule}
          {...drawStroke(solidLength, p)}
          style={NON_SCALING}
        />
      ) : null}
      <path
        d={`M ${split} ${from.y} H ${from.x + length}`}
        stroke={colors.ink}
        strokeWidth={form.ruleDashed.width}
        {...drawStroke(dashedLength, p, form.ruleDashed)}
        style={NON_SCALING}
      />
      {xs.map((x, i) => (
        <g key={i} opacity={p > 0 && p >= (x - from.x) / length ? 1 : 0}>
          <path d={`M ${x} ${from.y - 22} V ${from.y + 22}`} stroke={colors.ink} strokeWidth={form.rule} style={NON_SCALING} />
          <text
            x={x}
            y={from.y - 44}
            textAnchor="middle"
            fontFamily={type.label}
            fontWeight={type.labelWeight}
            fontSize={28}
            letterSpacing={`${type.labelTracking}em`}
            fill={colors.ink}
          >
            {stations[i].toUpperCase()}
          </text>
        </g>
      ))}
    </Svg>
  );
};

/** Treppe von links unten nach rechts oben, mit Zeichenbewegung. */
export const Treppe: React.FC<{
  design: ExplainerDesign;
  box: {x: number; y: number; width: number; height: number};
  steps?: number;
} & Timing> = ({design, box, steps = 4, ...timing}) => {
  const p = useProgress(design, timing);
  const points = stairPoints({steps, ...box});
  return (
    <Svg name="treppe">
      <path
        d={polylinePath(points)}
        fill="none"
        stroke={design.colors.ink}
        strokeWidth={design.form.rule}
        strokeLinejoin="miter"
        {...drawStroke(polylineLength(points), p)}
        style={NON_SCALING}
      />
    </Svg>
  );
};

/**
 * Radar mit Stufenringen (fein), Achsen (fein) und einem oder zwei Wertezügen. Ein Vergleichsstand (before) steht
 * gestrichelt, der aktuelle Stand durchgezogen. Die Werte wachsen beim Auftritt aus der Mitte.
 */
export const Radar: React.FC<{
  design: ExplainerDesign;
  center: Point;
  radius: number;
  values: number[];
  before?: number[];
  max?: number;
} & Timing> = ({design, center, radius, values, before, max = 4, ...timing}) => {
  const p = useProgress(design, timing);
  const {colors, form} = design;
  const spokes = radarSpokes(values.length, center, radius);
  const rings = Array.from({length: max}, (_, i) => radarSpokes(values.length, center, (radius * (i + 1)) / max));
  const grown = (list: number[]) => radarPoints(list.map((v) => v * p), max, center, radius);
  return (
    <Svg name="radar">
      {rings.map((ring, i) => (
        <path key={`r${i}`} d={polygonPath(ring)} fill="none" stroke={colors.ink} strokeWidth={form.ruleFine} style={NON_SCALING} />
      ))}
      {spokes.map((end, i) => (
        <path
          key={`s${i}`}
          d={`M ${center.x} ${center.y} L ${end.x} ${end.y}`}
          stroke={colors.ink}
          strokeWidth={form.ruleFine}
          style={NON_SCALING}
        />
      ))}
      {before ? (
        <path
          d={polygonPath(grown(before))}
          fill="none"
          stroke={colors.ink}
          strokeWidth={form.ruleDashed.width}
          strokeDasharray={`${form.ruleDashed.dash} ${form.ruleDashed.gap}`}
          style={NON_SCALING}
        />
      ) : null}
      <path
        d={polygonPath(grown(values))}
        fill="none"
        stroke={colors.ink}
        strokeWidth={form.rule}
        strokeLinejoin="miter"
        style={NON_SCALING}
      />
    </Svg>
  );
};

/** Nummerierte Zeile auf einem Blatt: Kapitelzahl-Stil in klein, dann Text. Steigt aus ihrer Zeile. */
export const Zeile: React.FC<{design: ExplainerDesign; n: number; children: string} & Timing> = ({
  design,
  n,
  children,
  ...timing
}) => {
  const p = useProgress(design, timing);
  const {colors, type} = design;
  return (
    <Steigt name="zeile" progress={p} style={{marginTop: 16}} innerStyle={{display: 'flex', alignItems: 'center', gap: 20}}>
      <div
        style={{
          width: 44,
          height: 44,
          flex: '0 0 44px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.ink,
          color: colors.surface,
          fontFamily: type.label,
          fontWeight: type.labelWeight,
          fontSize: 28,
        }}
      >
        {n}
      </div>
      <div style={{fontFamily: type.body, fontWeight: type.bodyWeight, fontSize: 40, color: colors.ink}}>{children}</div>
    </Steigt>
  );
};
