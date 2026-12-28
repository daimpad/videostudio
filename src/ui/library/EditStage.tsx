import {Player, type PlayerRef} from '@remotion/player';
import {useEffect, useRef, useState, type KeyboardEvent, type PointerEvent} from 'react';
import {Erklaerfilm} from '../../compositions/Erklaerfilm';
import {EXPLAINER_FORMAT} from '../../shared/explainer';
import type {EditOverlay, ScenePreview} from '../../shared/libraryEdit';
import {boxStyle, movable, moveBy} from './editing';
import type {Editor} from './useEditor';

/** Das Bild der Szene, gezeichnet mit der Komposition des Films. Einblendungen lassen sich anfassen und verschieben. */

type Box = [number, number, number, number];
const KEYS: Record<string, [number, number]> = {ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8]};
/** Mehrere Tastendrücke gelten als eine Verschiebung. */
const KEY_PAUSE_MS = 700;
/** Darunter war es ein Klick und kein Ziehen. */
const CLICK_PX = 4;

export function EditStage({editor, preview}: {editor: Editor; preview: ScenePreview}) {
  const stage = useRef<HTMLDivElement>(null);
  const player = useRef<PlayerRef>(null);
  const [moved, setMoved] = useState<{id: string; by: [number, number]} | null>(null);
  const waiting = useRef<{timer: ReturnType<typeof setTimeout>; save: () => void} | null>(null);
  const {scene, cue, setCue, change} = editor;
  const {props, frame} = preview;

  useEffect(() => player.current?.seekTo(frame), [frame, props]);

  /** Wo die Einblendungen in diesem Bild stehen. Bis das nächste gezeichnet ist, zählt jede Verschiebung von hier. */
  const places = useRef(new Map<number, [number, number]>());
  useEffect(() => {
    places.current = new Map(scene?.einblendungen.flatMap(({nr, ort}) => (ort === null ? [] : [[nr, ort] as const])));
    setMoved(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur ein neues Bild setzt die Plätze neu
  }, [preview]);

  useEffect(() => {
    const element = moved === null ? null : stage.current?.querySelector<HTMLElement>(`[data-overlay="${CSS.escape(moved.id)}"]`);
    if (element == null || moved === null) return;
    // Die Teile einer Einblendung stehen absolut im Bild, deshalb füllt ihr Rahmen beim Verschieben das ganze Bild.
    element.style.cssText = `position: absolute; inset: 0; transform: translate(${moved.by[0]}px, ${moved.by[1]}px)`;
    return () => {
      element.style.cssText = '';
    };
  }, [moved]);

  // Wer die Szene wechselt, bevor die Tastendrücke gespeichert sind, verliert sie nicht.
  useEffect(
    () => () => {
      if (waiting.current === null) return;
      clearTimeout(waiting.current.timer);
      waiting.current.save();
    },
    [],
  );

  if (scene === null) return null;

  const targetOf = (overlay: EditOverlay, [dx, dy]: [number, number]): [number, number] => {
    const [x, y] = places.current.get(overlay.nr) ?? overlay.ort!;
    return [Math.round(x) + dx, Math.round(y) + dy];
  };
  const save = (overlay: EditOverlay, target: [number, number]) => {
    if (target[0] === overlay.ort![0] && target[1] === overlay.ort![1]) return;
    void change(`„${overlay.name}“ verschoben`, {orte: {[overlay.nr]: target}}).then((saved) => {
      if (!saved) setMoved(null);
    });
  };

  const grab = (event: PointerEvent<HTMLButtonElement>, overlay: EditOverlay, box: Box) => {
    if (event.button !== 0 || stage.current === null) return;
    const button = event.currentTarget;
    const scale = EXPLAINER_FORMAT.width / stage.current.getBoundingClientRect().width;
    const [startX, startY] = [event.clientX, event.clientY];
    let by: [number, number] = [0, 0];
    let dragged = false;
    button.setPointerCapture(event.pointerId);
    const onMove = (now: globalThis.PointerEvent) => {
      dragged ||= Math.hypot(now.clientX - startX, now.clientY - startY) > CLICK_PX;
      if (!dragged) return;
      by = moveBy(box, (now.clientX - startX) * scale, (now.clientY - startY) * scale);
      setMoved({id: overlay.id, by});
    };
    const end = () => {
      button.removeEventListener('pointermove', onMove);
      button.removeEventListener('pointerup', onUp);
      button.removeEventListener('pointercancel', onCancel);
    };
    const onUp = () => {
      end();
      if (dragged) save(overlay, targetOf(overlay, by));
    };
    const onCancel = () => {
      end();
      setMoved(null);
    };
    button.addEventListener('pointermove', onMove);
    button.addEventListener('pointerup', onUp);
    button.addEventListener('pointercancel', onCancel);
  };

  const nudge = (event: KeyboardEvent, overlay: EditOverlay, box: Box) => {
    const step = KEYS[event.key];
    if (step === undefined) return;
    // Die Pfeile blättern sonst zur nächsten Szene.
    event.preventDefault();
    event.stopPropagation();
    if (waiting.current !== null) clearTimeout(waiting.current.timer);
    const before = moved?.id === overlay.id ? moved.by : [0, 0];
    const by = moveBy(box, before[0] + step[0], before[1] + step[1]);
    setMoved({id: overlay.id, by});
    // Jetzt rechnen, nicht erst beim Speichern: Bis dahin kann ein neues Bild da sein, in dem alles woanders steht.
    const target = targetOf(overlay, by);
    const store = () => {
      waiting.current = null;
      save(overlay, target);
    };
    waiting.current = {timer: setTimeout(store, KEY_PAUSE_MS), save: store};
  };

  return (
    <div className="probe" ref={stage}>
      <Player
        // Eine Szenendatei liest die Komposition nur beim Aufbau.
        key={props.scenes[0].film?.src ?? 'tafel'}
        ref={player}
        component={Erklaerfilm}
        inputProps={props}
        initialFrame={frame}
        durationInFrames={props.durationInFrames}
        compositionWidth={EXPLAINER_FORMAT.width}
        compositionHeight={EXPLAINER_FORMAT.height}
        fps={EXPLAINER_FORMAT.fps}
        acknowledgeRemotionLicense
        style={{width: '100%', height: '100%'}}
        errorFallback={({error}) => <div className="tafel">Die Vorschau kann dieses Bild nicht zeigen: {error.message}</div>}
      />
      {movable(scene, preview.boxes).map(({overlay, box}) => (
        <button
          type="button"
          key={overlay.id}
          className="griff"
          style={boxStyle(box, moved?.id === overlay.id ? moved.by : [0, 0])}
          aria-pressed={cue?.kind === 'einblendung' && cue.nr === overlay.nr}
          aria-label={`${overlay.name} auswählen, mit den Pfeiltasten verschieben`}
          onClick={() => setCue({kind: 'einblendung', nr: overlay.nr, end: 'wort'})}
          onPointerDown={(event) => grab(event, overlay, box)}
          onKeyDown={(event) => nudge(event, overlay, box)}
        />
      ))}
    </div>
  );
}
