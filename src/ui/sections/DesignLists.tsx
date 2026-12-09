import {useEffect, useRef, type PointerEvent} from 'react';
import type {ProjectBundle} from '../../shared/api';
import type {Edit, Framing, LowerThird, TextOverlay, Zoom} from '../../shared/edit';
import {OUTPUT_FORMAT} from '../../shared/format';
import {CROP_WARNING_FRACTION, croppedFraction, focusForCenter, visibleRect} from '../../shared/framing';
import {Banner, Button, Field, Slider, TextInput, TimeInput} from '../controls';
import {newLowerThird, newTextOverlay, newZoom, patchItem, removeItem} from '../editing';
import {clock, percent} from '../format';
import {useMonitor, usePlayheadValue} from '../playhead';
import type {Studio} from '../useStudio';
import {OverlayIdeas} from './OverlayIdeas';

/** Die Teile der Gestaltung, die zu einzelnen Stellen des Videos gehören: Bildausschnitt mit Zooms, Bauchbinden, Texteinblendungen. */

interface PanelProps {
  bundle: ProjectBundle;
  edit: Edit;
  studio: Studio;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;
/** So hoch wird das Quellbild höchstens gezeigt. Die Breite folgt aus dem Seitenverhältnis. */
const PAD_HEIGHT_PX = 420;
const scaleText = (value: number) => `${value.toFixed(2).replace('.', ',')}-fach`;

/** Das ganze Quellbild mit dem Rahmen, der im fertigen Video zu sehen ist. Ziehen verschiebt den Rahmen. */
function FramingPad({bundle, framing, onChange}: {bundle: ProjectBundle; framing: Pick<Framing, 'scale' | 'focusX' | 'focusY'>; onChange: (focus: {focusX: number; focusY: number}) => void}) {
  const video = bundle.working.video!;
  const source = {width: video.displayWidth, height: video.displayHeight};
  const rect = visibleRect(source, OUTPUT_FORMAT, framing);
  const element = useRef<HTMLVideoElement>(null);
  // Das Bild der Arbeitskopie an der Stelle der Vorschau, in halben Sekunden, damit es beim Abspielen nicht ständig neu lädt.
  const halfSeconds = usePlayheadValue((sourceSec) => Math.round(sourceSec * 2));
  useEffect(() => {
    if (element.current !== null) element.current.currentTime = halfSeconds / 2;
  }, [halfSeconds]);

  const moveTo = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const focus = focusForCenter(source, OUTPUT_FORMAT, framing.scale, {x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height});
    onChange({focusX: round3(focus.focusX), focusY: round3(focus.focusY)});
  };
  const nudge = (dx: number, dy: number) => {
    const focus = focusForCenter(source, OUTPUT_FORMAT, framing.scale, {x: framing.focusX + dx, y: framing.focusY + dy});
    onChange({focusX: round3(focus.focusX), focusY: round3(focus.focusY)});
  };

  return (
    <div
      className="ausschnitt"
      style={{aspectRatio: `${source.width} / ${source.height}`, width: `min(100%, ${Math.round((PAD_HEIGHT_PX * source.width) / source.height)}px)`}}
      tabIndex={0}
      role="application"
      aria-label="Bildausschnitt. Ziehen oder Pfeiltasten verschieben den Rahmen."
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        moveTo(event);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) moveTo(event);
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 0.05 : 0.01;
        const moves: Record<string, [number, number]> = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]};
        const move = moves[event.key];
        if (move) {
          event.preventDefault();
          nudge(move[0], move[1]);
        }
      }}
    >
      <video ref={element} src={bundle.videoUrl} muted playsInline preload="auto" />
      <span
        className="ausschnitt-rahmen"
        style={{left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%`}}
      />
    </div>
  );
}

function CropInfo({bundle, scale}: {bundle: ProjectBundle; scale: number}) {
  const video = bundle.working.video!;
  const source = {width: video.displayWidth, height: video.displayHeight};
  const cropped = croppedFraction(source, OUTPUT_FORMAT, scale);
  const rect = visibleRect(source, OUTPUT_FORMAT, {scale, focusX: 0.5, focusY: 0.5});
  const width = Math.round(source.width * rect.width);
  const height = Math.round(source.height * rect.height);
  return (
    <>
      <p className="vorspann">
        Abgeschnitten: <strong>{percent(Math.max(0, cropped))}</strong> des Bildes. Zu sehen sind {width} × {height} Bildpunkte der Arbeitskopie, das fertige Video hat {OUTPUT_FORMAT.width} × {OUTPUT_FORMAT.height}.
      </p>
      {cropped >= CROP_WARNING_FRACTION && (
        <Banner kind="hinweis">Mehr als die Hälfte des Bildes ist abgeschnitten. So stark vergrößert wirkt das Bild weicher als das Original.</Banner>
      )}
    </>
  );
}

function ZoomRow({zoom, bundle, maxSec, onPatch, onRemove}: {zoom: Zoom; bundle: ProjectBundle; maxSec: number; onPatch: (patch: Partial<Zoom>) => void; onRemove: () => void}) {
  const monitor = useMonitor();
  const video = bundle.working.video!;
  const source = {width: video.displayWidth, height: video.displayHeight};
  const refocus = (scale: number, center: {x: number; y: number}) => {
    const focus = focusForCenter(source, OUTPUT_FORMAT, scale, center);
    return {focusX: round3(focus.focusX), focusY: round3(focus.focusY)};
  };
  return (
    <li className="eintrag">
      <div className="eintrag-kopf">
        <strong>Zoom ab {clock(zoom.startSec)}</strong>
        <span className="zeile zeile-eng">
          <button type="button" className="textknopf" onClick={() => monitor.seek(zoom.startSec + (zoom.endSec - zoom.startSec) / 2)}>
            Zeigen
          </button>
          <button type="button" className="textknopf textknopf-rot" onClick={onRemove}>
            Entfernen
          </button>
        </span>
      </div>
      <div className="raster">
        <Field label="Von">
          <TimeInput label="Beginn des Zooms" value={zoom.startSec} max={Math.max(0, zoom.endSec - 0.1)} onCommit={(startSec) => onPatch({startSec})} />
        </Field>
        <Field label="Bis">
          <TimeInput label="Ende des Zooms" value={zoom.endSec} min={zoom.startSec + 0.1} max={maxSec} onCommit={(endSec) => onPatch({endSec})} />
        </Field>
        <Field label="Vergrößerung" wide>
          <Slider label="Vergrößerung des Zooms" min={1} max={3} step={0.01} value={zoom.scale} format={scaleText} onChange={(scale) => onPatch({scale, ...refocus(scale, {x: zoom.focusX, y: zoom.focusY})})} />
        </Field>
      </div>
      <FramingPad bundle={bundle} framing={zoom} onChange={onPatch} />
    </li>
  );
}

export function FramingPanel({bundle, edit, studio}: PanelProps) {
  const monitor = useMonitor();
  const video = bundle.working.video!;
  const source = {width: video.displayWidth, height: video.displayHeight};
  const {framing} = edit;
  const maxSec = video.durationSec ?? bundle.working.durationSec;
  const setFraming = (patch: Partial<Framing>) => studio.changeEdit((current) => ({...current, framing: {...current.framing, ...patch}}));
  const setScale = (scale: number) => {
    const focus = focusForCenter(source, OUTPUT_FORMAT, scale, {x: framing.focusX, y: framing.focusY});
    setFraming({scale, focusX: round3(focus.focusX), focusY: round3(focus.focusY)});
  };
  const untouched = framing.scale === 1 && framing.focusX === 0.5 && framing.focusY === 0.5;

  return (
    <>
      <p className="vorspann">Das ganze Bild der Arbeitskopie. Der helle Rahmen ist im fertigen Video zu sehen. Ziehen verschiebt ihn, der Regler vergrößert.</p>
      <FramingPad bundle={bundle} framing={framing} onChange={setFraming} />
      <div className="raster">
        <Field label="Vergrößerung" wide>
          <Slider label="Vergrößerung" min={1} max={3} step={0.01} value={framing.scale} format={scaleText} onChange={setScale} />
        </Field>
      </div>
      <CropInfo bundle={bundle} scale={framing.scale} />
      <div className="zeile">
        <Button small disabled={untouched} onClick={() => setFraming({scale: 1, focusX: 0.5, focusY: 0.5})}>
          Auf das ganze Bild zurücksetzen
        </Button>
      </div>

      <h3>Zooms</h3>
      <p className="vorspann">Ein Zoom fährt für eine Weile näher heran und danach zurück auf den Ausschnitt oben. Zeiten gelten für die Arbeitskopie.</p>
      {framing.zooms.length === 0 ? (
        <p className="leer">Noch kein Zoom.</p>
      ) : (
        <ul className="eintraege">
          {framing.zooms.map((zoom) => (
            <ZoomRow
              key={zoom.id}
              zoom={zoom}
              bundle={bundle}
              maxSec={maxSec}
              onPatch={(patch) => setFraming({zooms: patchItem(framing.zooms, zoom.id, patch)})}
              onRemove={() => setFraming({zooms: removeItem(framing.zooms, zoom.id)})}
            />
          ))}
        </ul>
      )}
      <div className="zeile">
        <Button onClick={() => setFraming({zooms: [...framing.zooms, newZoom(monitor.sourceSec(), framing)]})}>Zoom an der Abspielposition hinzufügen</Button>
      </div>
    </>
  );
}

export function LowerThirdList({bundle, edit, studio}: PanelProps) {
  const monitor = useMonitor();
  const maxSec = bundle.working.video?.durationSec ?? bundle.working.durationSec;
  const setList = (lowerThirds: LowerThird[]) => studio.changeEdit((current) => ({...current, lowerThirds}));
  return (
    <>
      {edit.lowerThirds.length === 0 ? (
        <p className="leer">Noch keine Bauchbinde.</p>
      ) : (
        <ul className="eintraege">
          {edit.lowerThirds.map((item) => (
            <li key={item.id} className="eintrag">
              <div className="eintrag-kopf">
                <strong>{item.title}</strong>
                <span className="zeile zeile-eng">
                  <button type="button" className="textknopf" onClick={() => monitor.seek(item.startSec + Math.min(1, item.durationSec / 2))}>
                    Zeigen
                  </button>
                  <button type="button" className="textknopf textknopf-rot" onClick={() => setList(removeItem(edit.lowerThirds, item.id))}>
                    Entfernen
                  </button>
                </span>
              </div>
              <div className="raster">
                <Field label="Name oder Titel" wide>
                  <TextInput label="Titel der Bauchbinde" value={item.title} required maxLength={80} onCommit={(title) => setList(patchItem(edit.lowerThirds, item.id, {title}))} />
                </Field>
                <Field label="Zweite Zeile" wide>
                  <TextInput label="Zweite Zeile der Bauchbinde" value={item.subtitle} maxLength={120} placeholder="zum Beispiel: Funktion oder Ort" onCommit={(subtitle) => setList(patchItem(edit.lowerThirds, item.id, {subtitle}))} />
                </Field>
                <Field label="Beginn">
                  <TimeInput label="Beginn der Bauchbinde" value={item.startSec} max={maxSec} onCommit={(startSec) => setList(patchItem(edit.lowerThirds, item.id, {startSec}))} />
                </Field>
                <Field label="Dauer">
                  <TimeInput label="Dauer der Bauchbinde" value={item.durationSec} min={0.5} max={maxSec} onCommit={(durationSec) => setList(patchItem(edit.lowerThirds, item.id, {durationSec}))} />
                </Field>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="zeile">
        <Button onClick={() => setList([...edit.lowerThirds, newLowerThird(monitor.sourceSec(), edit.lowerThirds)])}>Bauchbinde an der Abspielposition hinzufügen</Button>
      </div>
    </>
  );
}

export function TextOverlayList({bundle, edit, studio}: PanelProps) {
  const monitor = useMonitor();
  const maxSec = bundle.working.video?.durationSec ?? bundle.working.durationSec;
  const setList = (textOverlays: TextOverlay[]) => studio.changeEdit((current) => ({...current, textOverlays}));
  const ideas = bundle.cutPlan !== null && !bundle.cutPlan.outdated ? bundle.cutPlan.plan.analysis.overlays : [];
  return (
    <>
      {edit.textOverlays.length === 0 ? (
        <p className="leer">Noch keine Texteinblendung.</p>
      ) : (
        <ul className="eintraege">
          {edit.textOverlays.map((item) => (
            <li key={item.id} className="eintrag">
              <div className="eintrag-kopf">
                <strong>{item.text}</strong>
                <span className="zeile zeile-eng">
                  <button type="button" className="textknopf" onClick={() => monitor.seek(item.startSec + Math.min(1, item.durationSec / 2))}>
                    Zeigen
                  </button>
                  <button type="button" className="textknopf textknopf-rot" onClick={() => setList(removeItem(edit.textOverlays, item.id))}>
                    Entfernen
                  </button>
                </span>
              </div>
              <div className="raster">
                <Field label="Text" hint="Kurz halten: höchstens 120 Zeichen." wide>
                  <TextInput label="Text der Einblendung" value={item.text} required maxLength={120} onCommit={(text) => setList(patchItem(edit.textOverlays, item.id, {text}))} />
                </Field>
                <Field label="Beginn">
                  <TimeInput label="Beginn der Texteinblendung" value={item.startSec} max={maxSec} onCommit={(startSec) => setList(patchItem(edit.textOverlays, item.id, {startSec}))} />
                </Field>
                <Field label="Dauer">
                  <TimeInput label="Dauer der Texteinblendung" value={item.durationSec} min={0.5} max={maxSec} onCommit={(durationSec) => setList(patchItem(edit.textOverlays, item.id, {durationSec}))} />
                </Field>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="zeile">
        <Button onClick={() => setList([...edit.textOverlays, newTextOverlay(monitor.sourceSec(), edit.textOverlays)])}>Text an der Abspielposition hinzufügen</Button>
      </div>
      <OverlayIdeas ideas={ideas} studio={studio} />
    </>
  );
}
