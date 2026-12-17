import {AbsoluteFill} from 'remotion';
import {Blatt, Kapitelzahl, Label, Marker} from '../components/erklaerfilm/Flaechen';
import {Kamera} from '../components/erklaerfilm/Kamera';
import {Achse, Linie, Pfad, Punkt, Radar, Rolle, Treppe, Zeile} from '../components/erklaerfilm/Zeichen';
import {loadDesignFonts} from '../components/fonts';
import {captionZoneTop} from '../shared/explainerDesign';
import type {FilmProbeProps} from '../shared/explainerProps';
import {EXPLAINER_FORMAT} from '../shared/format';

/** Länge der Bausteinseite: 4,8 s Aufbau, dann eine Kamerafahrt von 1 s auf das Radar und ein Standbild. Jeder Auftritt dauert 500 ms. */
export const BLOCKS_DURATION_FRAMES = 6.5 * EXPLAINER_FORMAT.fps;

/** Lage der Bausteine, damit Render-Tests an denselben Stellen messen. */
export const BLOCKS_LAYOUT = {
  punkt: {from: {x: 1440, y: 240}, to: {x: 1580, y: 240}},
  radar: {center: {x: 1660, y: 620}, radius: 200},
  rollen: {kreis: {x: 960, y: 330}, quadrat: {x: 1150, y: 330}, dreieck: {x: 1340, y: 330}},
  linie: [{x: 900, y: 470}, {x: 1340, y: 470}],
  blatt: {x: 180, y: 110, width: 620, height: 330},
} as const;

/**
 * Bausteinseite des Erklärfilms (Stufe 8b): alle Bausteine auf einer Seite, nacheinander auftretend, zum Ansehen im
 * Remotion Studio und für die Render-Tests. Als Katalog zeigt sie Marker und Punkt zugleich und lässt Auftritte
 * überlappen; in einer Szene gibt es nur eine grüne Stelle, und die nächste Bewegung beginnt, wenn die vorige steht.
 */
export const ErklaerfilmBausteine: React.FC<FilmProbeProps> = ({design}) => {
  loadDesignFonts(design.fonts);
  const zoneTop = captionZoneTop(design, EXPLAINER_FORMAT.height);
  const L = BLOCKS_LAYOUT;
  return (
    <AbsoluteFill style={{backgroundColor: design.colors.paper}}>
      <Kamera
        design={design}
        to={{x: L.radar.center.x, y: L.radar.center.y, zoom: 1.6}}
        atSec={4.8}
      >
        <Label design={design} x={80} y={40}>
          Bausteine
        </Label>
        <Kapitelzahl design={design} x={80} y={110} atSec={0.1}>
          1
        </Kapitelzahl>
        <Blatt design={design} box={L.blatt} atSec={0.2}>
          <Zeile design={design} n={1} atSec={0.5}>
            Beschreiben
          </Zeile>
          <Zeile design={design} n={2} atSec={0.7}>
            Prüfen
          </Zeile>
          <Zeile design={design} n={3} atSec={0.9}>
            Ordnen
          </Zeile>
        </Blatt>
        <Marker design={design} x={880} y={110} atSec={1}>
          Stichwort
        </Marker>
        <Rolle design={design} shape="kreis" at={L.rollen.kreis} half={50} label="Fachkraft" atSec={1.2} />
        <Rolle design={design} shape="quadrat" at={L.rollen.quadrat} half={50} label="Leitung" atSec={1.4} />
        <Rolle design={design} shape="dreieck" at={L.rollen.dreieck} half={50} label="Vertretung" atSec={1.6} />
        <Linie design={design} points={[...L.linie]} dashed solidAtSec={3.6} atSec={1.8} />
        <Punkt design={design} at={L.punkt.from} to={L.punkt.to} atSec={2} moveAtSec={2.6} moveDurSec={0.5} />
        <Achse design={design} from={{x: 180, y: 560}} length={560} ticks={['1', '2', '3', '4']} atSec={2.2} />
        <Treppe design={design} box={{x: 900, y: 540, width: 380, height: 160}} atSec={2.4} />
        <Radar
          design={design}
          center={L.radar.center}
          radius={L.radar.radius}
          values={[3, 2, 2, 3, 1, 2, 2, 1]}
          before={[1, 1, 1, 2, 1, 1, 1, 1]}
          atSec={2.8}
         
        />
        <Pfad
          design={design}
          from={{x: 180, y: 830}}
          length={1100}
          stations={['Anfang', 'Zweite Station', 'Dritte', 'Ziel']}
          reached={2}
          atSec={3}
        />
      </Kamera>
      <div
        data-testid="untertitelzone"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: zoneTop,
          borderTop: `${design.form.ruleFine}px dashed ${design.colors.ink}`,
        }}
      />
    </AbsoluteFill>
  );
};
