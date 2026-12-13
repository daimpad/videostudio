import {AbsoluteFill} from 'remotion';
import {loadDesignFonts} from '../components/fonts';
import {captionZoneTop} from '../shared/explainerDesign';
import {EXPLAINER_FORMAT} from '../shared/format';
import type {ExplainerProps} from '../shared/explainerProps';

/**
 * Animierter Erklärfilm im Querformat. Stufe 8a zeichnet nur die Gestaltungsprobe: Papiergrund, ein weißes Blatt
 * mit harter Kante und hartem Schatten, Titel, Label, Fließtext und genau eine grüne Stelle. Die Bausteine der
 * Szenen folgen in Stufe 8b.
 */
export const Erklaerfilm: React.FC<ExplainerProps> = ({design, probe}) => {
  loadDesignFonts(design.fonts);
  const {colors, type, form} = design;
  const zoneTop = captionZoneTop(design, EXPLAINER_FORMAT.height);
  return (
    <AbsoluteFill style={{backgroundColor: colors.paper}}>
      <div
        style={{
          position: 'absolute',
          left: 160,
          top: 120,
          fontFamily: type.label,
          fontWeight: type.labelWeight,
          fontSize: 22,
          letterSpacing: `${type.labelTracking}em`,
          textTransform: 'uppercase',
          color: colors.ink,
        }}
      >
        {probe.label}
      </div>
      <div
        data-testid="blatt"
        style={{
          position: 'absolute',
          left: 160,
          top: 190,
          width: 1100,
          padding: '56px 64px',
          backgroundColor: colors.surface,
          border: `${form.rule}px solid ${colors.ink}`,
          borderRadius: form.radius,
          boxShadow: `${form.shadowOffset}px ${form.shadowOffset}px 0 0 ${colors.ink}`,
        }}
      >
        <div
          style={{
            fontFamily: type.display,
            fontWeight: type.displayWeight,
            fontSize: 72,
            lineHeight: 1.1,
            color: colors.ink,
          }}
        >
          {probe.title}
        </div>
        <div
          style={{
            marginTop: 28,
            fontFamily: type.body,
            fontWeight: type.bodyWeight,
            fontSize: 34,
            lineHeight: 1.45,
            color: colors.ink,
          }}
        >
          {probe.body}
        </div>
      </div>
      <div
        data-testid="punkt"
        style={{
          position: 'absolute',
          left: 1500,
          top: 420,
          width: 120,
          height: 120,
          borderRadius: '50%',
          backgroundColor: colors.signal,
          border: `${form.rule}px solid ${colors.ink}`,
        }}
      />
      <div
        data-testid="untertitelzone"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: zoneTop,
          borderTop: `${form.ruleDashed.width}px dashed ${colors.ink}`,
        }}
      />
    </AbsoluteFill>
  );
};
