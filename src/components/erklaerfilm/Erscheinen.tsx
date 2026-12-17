import {useId} from 'react';
import {riseTransform} from '../../shared/explainerMotion';

/**
 * Eine Zeile, die aus ihrer Zeile steigt: Der Rahmen schneidet an der Zeilenkante ab, der Inhalt rückt von einer
 * ganzen Zeilenhöhe darunter an seinen Platz. Ohne Deckkraft (Videoregel: keine Überblendung).
 */
export const Steigt: React.FC<{
  progress: number;
  name: string;
  style?: React.CSSProperties;
  innerStyle?: React.CSSProperties;
  children: React.ReactNode;
}> = ({progress, name, style, innerStyle, children}) => (
  <div data-baustein={name} style={{overflow: 'hidden', ...style}}>
    <div style={{...innerStyle, transform: riseTransform(progress)}}>{children}</div>
  </div>
);

/** Kennung für einen SVG-Ausschnitt (clipPath), die in url(#…) ohne Maskieren gilt. */
export function useClipId(prefix: string): string {
  return `${prefix}-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
}
