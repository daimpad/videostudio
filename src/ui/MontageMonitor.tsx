import {Player, type PlayerRef} from '@remotion/player';
import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {Montage as MontageComposition} from '../compositions/Montage';
import type {MontageBundle, MontageSourceBundle} from '../shared/api';
import {OUTPUT_FORMAT} from '../shared/format';
import type {Montage} from '../shared/montage';
import type {MontageClipReport} from '../shared/montageCheck';
import {MONTAGE_REVIEW_LABEL, type MontageProps} from '../shared/montageProps';
import {Banner} from './controls';
import {clock, counted, duration} from './format';
import {buildMontagePreview, type MontagePreview} from './montagePreview';
import {montageSaveText} from './montageSteps';
import {createPlayhead, type Playhead} from './playhead';
import type {SaveState} from './useStudio';

/**
 * Die Vorschau einer Montage: dieselbe Komposition, die auch gerendert wird, im Player von Remotion.
 * Sie rechnet aus dem Arbeitsstand der Schnittliste, deshalb wirkt jede Änderung sofort, auch bevor sie gespeichert ist.
 * Musik, Geräusche und Lautstärken spielt die Komposition in der Vorschau selbst. Im fertigen Video mischt sie FFmpeg
 * und gleicht danach die Lautheit an: Wie laut das Ganze am Ende ist, zeigt erst der Export.
 */

const FPS = OUTPUT_FORMAT.fps;

/** Was die Bereiche von der Vorschau brauchen: an eine Stelle des fertigen Videos springen. */
export interface MontageControl {
  playhead: Playhead;
  /** Springt an den Anfang eines Ausschnitts. */
  seekClip(clipId: string, options?: {play?: boolean}): void;
  /** Springt an eine Stelle des fertigen Videos, in Sekunden. */
  seekSec(outputSec: number, options?: {play?: boolean}): void;
}

export interface MontageMonitorState {
  control: MontageControl;
  /** Prüfung und Angaben zum Arbeitsstand. null ohne Montage oder wenn sich der Stand nicht rechnen lässt. */
  preview: MontagePreview | null;
  /** Was der Player zeigt: der letzte Stand, der sich zeigen ließ. */
  shown: MontageProps | null;
  /** Warum sich der Arbeitsstand gerade nicht rechnen lässt. */
  error: string | null;
  attach(player: PlayerRef | null): void;
}

export function useMontageMonitorState(bundle: MontageBundle | null, draft: Montage | null, extraSources: readonly MontageSourceBundle[]): MontageMonitorState {
  const playhead = useMemo(createPlayhead, []);
  const [player, setPlayer] = useState<PlayerRef | null>(null);
  const slug = bundle?.montage.id ?? null;

  const computed = useMemo((): {preview: MontagePreview | null; error: string | null} => {
    if (bundle === null || draft === null) return {preview: null, error: null};
    try {
      return {preview: buildMontagePreview(bundle, draft, extraSources, FPS), error: null};
    } catch (error) {
      return {preview: null, error: error instanceof Error ? error.message : String(error)};
    }
  }, [bundle, draft, extraSources]);

  // Lässt sich der Arbeitsstand nicht zeigen, bleibt der letzte gültige Stand dieser Montage stehen.
  const lastGood = useRef<{slug: string; props: MontageProps} | null>(null);
  const props = computed.preview?.props ?? null;
  if (slug !== null && props !== null) lastGood.current = {slug, props};
  const emptied = computed.preview !== null && computed.preview.check.clips.length === 0;
  const shown = props ?? (emptied || lastGood.current?.slug !== slug ? null : lastGood.current.props);

  // Eine andere Montage beginnt vorn.
  useEffect(() => {
    playhead.set(0);
  }, [slug, playhead]);

  useEffect(() => {
    if (player === null) return;
    const onFrame = (event: {detail: {frame: number}}) => playhead.set(event.detail.frame);
    player.addEventListener('frameupdate', onFrame);
    playhead.set(player.getCurrentFrame());
    return () => player.removeEventListener('frameupdate', onFrame);
  }, [player, playhead]);

  // Wird die Montage kürzer, steht die Vorschau nicht hinter ihrem Ende.
  const frames = shown?.durationInFrames ?? 0;
  useEffect(() => {
    if (player === null || frames === 0) return;
    if (player.getCurrentFrame() >= frames) player.seekTo(frames - 1);
  }, [player, frames]);

  const clips = useRef<MontageClipReport[]>([]);
  clips.current = computed.preview?.check.clips ?? [];

  const control = useMemo((): MontageControl => {
    const go = (frame: number, play: boolean | undefined) => {
      if (player === null) return;
      player.seekTo(Math.max(0, frame));
      if (play) player.play();
    };
    return {
      playhead,
      seekSec: (outputSec, options) => go(Math.round(outputSec * FPS), options?.play),
      seekClip(clipId, options) {
        const clip = clips.current.find((entry) => entry.id === clipId);
        if (clip !== undefined && clip.fromFrame !== null) go(clip.fromFrame, options?.play);
      },
    };
  }, [playhead, player]);

  return {control, preview: computed.preview, shown, error: computed.error, attach: setPlayer};
}

/** Ein aus der Abspielposition abgeleiteter Wert. Neu gezeichnet wird nur, wenn er sich ändert, nicht bei jedem Bild. */
export function useFrameValue<T extends string | number | boolean | null>(playhead: Playhead, select: (frame: number) => T): T {
  const read = () => select(playhead.frame());
  return useSyncExternalStore(playhead.subscribe, read, read);
}

/** Das fertige Video als Leiste: wo welcher Ausschnitt liegt und wo die Vorschau gerade steht. Ein Klick springt dorthin. */
function ClipStrip({clips, frames, control}: {clips: MontageClipReport[]; frames: number; control: MontageControl}) {
  const position = useFrameValue(control.playhead, (frame) => (frames === 0 ? 0 : Math.round((frame / frames) * 1000) / 10));
  if (frames === 0) return null;
  const totalSec = frames / FPS;
  const share = (count: number) => `${Math.min(100, Math.max(0, (count / frames) * 100))}%`;
  const step = (seconds: number) => control.seekSec(Math.min(totalSec, Math.max(0, control.playhead.frame() / FPS + seconds)));
  return (
    <div
      className="leiste"
      role="slider"
      tabIndex={0}
      aria-label="Position im fertigen Video"
      aria-valuemin={0}
      aria-valuemax={Math.round(totalSec)}
      aria-valuenow={Math.round((position / 100) * totalSec)}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        control.seekSec(((event.clientX - box.left) / box.width) * totalSec);
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') step(-1);
        if (event.key === 'ArrowRight') step(1);
      }}
    >
      {clips.map((clip, index) =>
        clip.fromFrame === null || clip.durationInFrames === null ? null : (
          <span
            key={clip.id}
            className={`leiste-abschnitt${index % 2 === 1 ? ' leiste-abschnitt-zweiter' : ''}${clip.findings.some((finding) => finding.level === 'fehler') ? ' leiste-abschnitt-fehler' : ''}`}
            style={{left: share(clip.fromFrame), width: share(clip.durationInFrames)}}
            title={`${index + 1}: ${clip.project}, ${duration(clip.durationInFrames / FPS)}`}
          />
        ),
      )}
      <span className="leiste-kopf" style={{left: `${position}%`}} />
    </div>
  );
}

function Position({control, frames}: {control: MontageControl; frames: number}) {
  const tenths = useFrameValue(control.playhead, (frame) => Math.round((frame / FPS) * 10));
  return (
    <span className="zeit">
      {clock(tenths / 10)} von {clock(frames / FPS)}
    </span>
  );
}

export function MontageMonitor({bundle, state, saveState, onReload}: {bundle: MontageBundle; state: MontageMonitorState; saveState: SaveState; onReload: () => void}) {
  const {preview, shown, control} = state;
  const frames = shown?.durationInFrames ?? 0;
  const clips = preview?.check.clips ?? [];
  // Ohne Bild: Der Grund steht in der Prüfung, im Bereich Schnittliste beim betroffenen Ausschnitt.
  const reason =
    preview === null
      ? 'Die Vorschau wird berechnet …'
      : clips.length === 0
        ? 'Die Schnittliste ist noch leer. Sobald der erste Ausschnitt gewählt ist, läuft er hier.'
        : 'Die Schnittliste lässt sich so nicht zeigen. Was fehlt, steht links beim betroffenen Ausschnitt.';

  return (
    <aside className="monitor" aria-label="Vorschau">
      <div className="monitor-bild">
        {shown === null ? (
          <div className="monitor-laden">{reason}</div>
        ) : (
          <Player
            // Eine andere Montage bekommt einen neuen Player: Sie beginnt vorn und nicht dort, wo die vorige stand.
            key={bundle.montage.id}
            ref={state.attach}
            component={MontageComposition}
            inputProps={shown}
            durationInFrames={shown.durationInFrames}
            compositionWidth={OUTPUT_FORMAT.width}
            compositionHeight={OUTPUT_FORMAT.height}
            fps={FPS}
            controls
            clickToPlay
            spaceKeyToPlayOrPause
            doubleClickToFullscreen={false}
            showVolumeControls
            acknowledgeRemotionLicense
            style={{width: '100%', height: '100%'}}
            renderLoading={() => <div className="monitor-laden">Die Vorschau wird geladen …</div>}
            errorFallback={({error}) => <div className="monitor-fehler">Die Vorschau kann dieses Bild nicht zeigen: {error.message}</div>}
          />
        )}
      </div>

      <div className="monitor-fuss">
        <ClipStrip clips={clips} frames={frames} control={control} />
        <div className="monitor-zeile">
          <Position control={control} frames={frames} />
          <span className="zeit">{clips.length === 0 ? 'noch kein Ausschnitt' : `${counted(clips.length, 'Ausschnitt', 'Ausschnitte')} · Länge ${duration(frames / FPS)}`}</span>
        </div>
        <p className={`monitor-stand${saveState.status === 'fehler' ? ' monitor-stand-fehler' : ''}`}>{montageSaveText(saveState)}</p>
        {saveState.status === 'fehler' && (
          <Banner kind="fehler">
            Die Änderungen stehen nur hier in der Oberfläche, nicht in der Datei.{' '}
            <button type="button" className="textknopf" onClick={onReload}>
              Änderungen verwerfen und die Datei neu laden
            </button>
          </Banner>
        )}
        {state.error !== null && <Banner kind="fehler">Die Vorschau zeigt den letzten gültigen Stand. {state.error}</Banner>}
        {shown !== null && preview !== null && preview.props === null && (
          <Banner kind="hinweis">Die Vorschau zeigt den letzten Stand, der sich zeigen ließ. Was am jetzigen fehlt, steht links beim betroffenen Ausschnitt.</Banner>
        )}
        {shown !== null && preview !== null && !preview.approved && (
          <Banner kind="ruhig">Solange die Schnittliste nicht freigegeben ist, steht im Bild der Vermerk „{MONTAGE_REVIEW_LABEL}“. So sieht auch ein Entwurf aus.</Banner>
        )}
        {(preview?.warnings ?? []).map((warning) => (
          <Banner key={warning} kind="ruhig">
            {warning}
          </Banner>
        ))}
        {bundle.missingAssets.length > 0 && <Banner kind="hinweis">Diese Dateien nennt die Gestaltung, sie fehlen aber in assets/: {bundle.missingAssets.join(', ')}</Banner>}
      </div>
    </aside>
  );
}
