import type {ExplainerDesign} from '../../shared/explainerDesign';
import {openClip} from '../../shared/explainerMotion';
import {Steigt} from './Erscheinen';
import {type Timing, useProgress} from './zeit';

type Box = {x: number; y: number; width: number; height?: number};

/** Weißes Blatt mit harter Kante und hartem Schatten. Fließtext steht nur auf einem Blatt. Öffnet sich von oben nach unten. */
export const Blatt: React.FC<{design: ExplainerDesign; box: Box; children?: React.ReactNode} & Timing> = ({
  design,
  box,
  children,
  ...timing
}) => {
  const p = useProgress(design, timing);
  const {colors, form} = design;
  return (
    <div
      data-baustein="blatt"
      style={{
        position: 'absolute',
        left: box.x,
        top: box.y,
        width: box.width,
        height: box.height,
        boxSizing: 'border-box',
        padding: '40px 48px',
        backgroundColor: colors.surface,
        border: `${form.rule}px solid ${colors.ink}`,
        borderRadius: form.radius,
        boxShadow: `${form.shadowOffset}px ${form.shadowOffset}px 0 0 ${colors.ink}`,
        clipPath: openClip(p, form.shadowOffset),
      }}
    >
      {children}
    </div>
  );
};

/** Label in Space Mono, Großbuchstaben, gesperrt. Mindestgröße für 1080p: 28 px. Steigt aus seiner Zeile. */
export const Label: React.FC<{design: ExplainerDesign; x: number; y: number; size?: number; children: string} & Timing> = ({
  design,
  x,
  y,
  size = 28,
  children,
  ...timing
}) => {
  const p = useProgress(design, timing);
  const {type, colors} = design;
  return (
    <Steigt
      name="label"
      progress={p}
      style={{position: 'absolute', left: x, top: y}}
      innerStyle={{
        fontFamily: type.label,
        fontWeight: type.labelWeight,
        fontSize: size,
        letterSpacing: `${type.labelTracking}em`,
        textTransform: 'uppercase',
        whiteSpace: 'nowrap',
        color: colors.ink,
      }}
    >
      {children}
    </Steigt>
  );
};

/** Kapitelzahl: schwarzes Feld mit weißer Ziffer. Öffnet sich von oben nach unten. */
export const Kapitelzahl: React.FC<{design: ExplainerDesign; x: number; y: number; size?: number; children: string} & Timing> = ({
  design,
  x,
  y,
  size = 72,
  children,
  ...timing
}) => {
  const p = useProgress(design, timing);
  const {type, colors} = design;
  return (
    <div
      data-baustein="kapitelzahl"
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: size,
        height: size,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.ink,
        color: colors.surface,
        fontFamily: type.label,
        fontWeight: type.labelWeight,
        fontSize: Math.round(size * 0.5),
        clipPath: openClip(p),
      }}
    >
      {children}
    </div>
  );
};

/**
 * Grüner Marker hinter einem Stichwort. Er wächst von links nach rechts unter den Text, die Schrift bleibt schwarz.
 * Höchstens ein Marker je Bild (eine grüne Stelle).
 */
export const Marker: React.FC<{
  design: ExplainerDesign;
  x: number;
  y: number;
  size?: number;
  font?: 'display' | 'body';
  children: string;
} & Timing> = ({design, x, y, size = 56, font = 'display', children, ...timing}) => {
  const p = useProgress(design, timing);
  const {type, colors} = design;
  return (
    <div
      data-baustein="marker"
      style={{
        position: 'absolute',
        left: x,
        top: y,
        fontFamily: font === 'display' ? type.display : type.body,
        fontWeight: font === 'display' ? type.displayWeight : type.bodyWeight,
        fontSize: size,
        lineHeight: 1.2,
        whiteSpace: 'nowrap',
        color: colors.ink,
        padding: '0 0.15em',
      }}
    >
      {/* Einfarbige Fläche hinter dem Text, kein Verlauf. */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: '42%',
          height: '55%',
          width: `${Math.round(p * 10000) / 100}%`,
          backgroundColor: colors.signal,
        }}
      />
      <span style={{position: 'relative'}}>{children}</span>
    </div>
  );
};
