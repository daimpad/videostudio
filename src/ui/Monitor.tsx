import {Player, type PlayerRef} from '@remotion/player';
import {useEffect, useMemo, useRef, useState} from 'react';
import {TalkingHead} from '../compositions/TalkingHead';
import type {ProjectBundle} from '../shared/api';
import type {CutMode, CutProposal} from '../shared/cutplan';
import type {Edit} from '../shared/edit';
import {OUTPUT_FORMAT} from '../shared/format';
import {sourceSecAtFrame} from '../shared/timeline';
import {Banner, Segmented} from './controls';
import {clock, duration} from './format';
import {createPlayhead, frameOfSourceSec, usePlayheadValue, type MonitorControl} from './playhead';
import {buildPreview, defaultPreviewMode, modeAfterApprovalChange, previewModes, type Preview} from './preview';
import type {SaveState} from './useStudio';

/**
 * Die Vorschau: dieselbe Komposition, die auch exportiert wird, im Player von Remotion.
 * Sie rechnet aus dem Arbeitsstand der Gestaltung, deshalb wirkt jede Änderung sofort.
 */

export interface MonitorState {
  control: MonitorControl;
  preview: Preview | null;
  /** Warum sich die Vorschau gerade nicht berechnen lässt. Zu sehen bleibt dann der letzte gültige Stand. */
  error: string | null;
  mode: CutMode;
  setMode(mode: CutMode): void;
  attach(player: PlayerRef | null): void;
}

export function useMonitorState(bundle: ProjectBundle | null, edit: Edit | null): MonitorState {
  const playhead = useMemo(createPlayhead, []);
  const [player, setPlayer] = useState<PlayerRef | null>(null);
  const [mode, setMode] = useState<CutMode>('ohne');
  const lastGood = useRef<Preview | null>(null);

  const slug = bundle?.project.id ?? null;
  const cutPlan = bundle?.cutPlan ?? null;
  const approved = cutPlan !== null && !cutPlan.outdated && cutPlan.plan.approval.status === 'freigegeben';

  // Ein anderes Projekt beginnt vorn und in seiner eigenen Ansicht.
  useEffect(() => {
    lastGood.current = null;
    playhead.set(0);
    setMode(defaultPreviewMode(cutPlan));
    // Nur beim Wechsel des Projekts, nicht bei jeder Änderung am Schnittplan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // Mit der Freigabe zeigt die Vorschau den freigegebenen Schnitt. Fällt sie weg, zeigt sie wieder die geplanten Schnitte.
  const wasApproved = useRef({slug, approved});
  useEffect(() => {
    const before = wasApproved.current;
    wasApproved.current = {slug, approved};
    // Ein anderes Projekt ist kein Wechsel der Freigabe. Seine Ansicht setzt der Effekt oben.
    if (before.slug !== slug || before.approved === approved) return;
    setMode((current) => modeAfterApprovalChange(current, cutPlan));
  }, [slug, approved, cutPlan]);

  const computed = useMemo((): {preview: Preview | null; error: string | null} => {
    if (bundle === null || edit === null) return {preview: null, error: null};
    try {
      return {preview: buildPreview(bundle, edit, mode, OUTPUT_FORMAT.fps), error: null};
    } catch (error) {
      return {preview: null, error: error instanceof Error ? error.message : String(error)};
    }
  }, [bundle, edit, mode]);
  if (computed.preview !== null) lastGood.current = computed.preview;
  const preview = computed.preview ?? lastGood.current;
  const timeline = preview?.timeline ?? null;

  useEffect(() => {
    if (player === null) return;
    const onFrame = (event: {detail: {frame: number}}) => playhead.set(event.detail.frame);
    player.addEventListener('frameupdate', onFrame);
    playhead.set(player.getCurrentFrame());
    return () => player.removeEventListener('frameupdate', onFrame);
  }, [player, playhead]);

  // Ändert sich der Schnitt, bleibt die Vorschau an derselben Stelle der Arbeitskopie stehen.
  const shown = useRef(timeline);
  const segmentsKey = timeline === null ? '' : JSON.stringify(timeline.segments);
  useEffect(() => {
    const before = shown.current;
    shown.current = timeline;
    if (player === null || timeline === null || before === null || before === timeline) return;
    if (JSON.stringify(before.segments) === segmentsKey) return;
    player.seekTo(frameOfSourceSec(timeline, sourceSecAtFrame(before, playhead.frame())));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segmentsKey, player]);

  const control = useMemo(
    (): MonitorControl => ({
      playhead,
      timeline,
      seek(sourceSec, options) {
        if (player === null || timeline === null) return;
        player.seekTo(frameOfSourceSec(timeline, sourceSec));
        if (options?.play) player.play();
      },
      sourceSec: () => (timeline === null ? 0 : sourceSecAtFrame(timeline, playhead.frame())),
    }),
    // Die Zeitleiste entsteht bei jeder Berechnung neu. Maßgeblich ist, ob sich ihre Abschnitte geändert haben.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playhead, player, segmentsKey],
  );

  return {control, preview, error: computed.error, mode, setMode, attach: setPlayer};
}

const DECISION_CLASS: Record<CutProposal['decision'], string> = {vorgeschlagen: 'offen', entfernt: 'entfernt', behalten: 'behalten'};

/** Die Arbeitskopie als Leiste: wo die Vorschläge liegen und wo die Vorschau gerade steht. Ein Klick springt dorthin. */
function CutStrip({bundle, control}: {bundle: ProjectBundle; control: MonitorControl}) {
  const totalSec = control.timeline === null ? 0 : control.timeline.sourceDurationInFrames / control.timeline.fps;
  const position = usePlayheadValue((sourceSec) => (totalSec === 0 ? 0 : Math.round((sourceSec / totalSec) * 1000) / 10));
  const proposals = bundle.cutPlan === null || bundle.cutPlan.outdated ? [] : bundle.cutPlan.plan.proposals;
  if (totalSec === 0) return null;
  const share = (sec: number) => `${Math.min(100, Math.max(0, (sec / totalSec) * 100))}%`;
  return (
    <div
      className="leiste"
      role="slider"
      tabIndex={0}
      aria-label="Position in der Arbeitskopie"
      aria-valuemin={0}
      aria-valuemax={Math.round(totalSec)}
      aria-valuenow={Math.round((position / 100) * totalSec)}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        control.seek(((event.clientX - box.left) / box.width) * totalSec);
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') control.seek(Math.max(0, control.sourceSec() - 1));
        if (event.key === 'ArrowRight') control.seek(Math.min(totalSec, control.sourceSec() + 1));
      }}
    >
      {proposals.map((proposal) => (
        <span
          key={proposal.id}
          className={`leiste-schnitt leiste-${DECISION_CLASS[proposal.decision]}`}
          style={{left: share(proposal.startSec), width: share(proposal.endSec - proposal.startSec)}}
          title={`${proposal.id}: ${clock(proposal.startSec)} bis ${clock(proposal.endSec)}, ${proposal.decision}`}
        />
      ))}
      <span className="leiste-kopf" style={{left: `${position}%`}} />
    </div>
  );
}

function Position({control}: {control: MonitorControl}) {
  const tenths = usePlayheadValue((sourceSec) => Math.round(sourceSec * 10));
  const totalSec = control.timeline === null ? 0 : control.timeline.sourceDurationInFrames / control.timeline.fps;
  return (
    <span className="zeit">
      {clock(tenths / 10)} von {clock(totalSec)}
    </span>
  );
}

const SAVE_TEXT: Record<SaveState['status'], string> = {
  gespeichert: 'Gestaltung gespeichert',
  offen: 'Änderung wird gleich gespeichert',
  speichert: 'Speichert',
  fehler: 'Nicht gespeichert',
};

export function Monitor({bundle, state, saveState}: {bundle: ProjectBundle; state: MonitorState; saveState: SaveState}) {
  const {preview, control, mode, setMode} = state;
  const modes = previewModes(bundle.cutPlan);
  const outputSec = preview === null ? 0 : preview.timeline.durationInFrames / preview.timeline.fps;
  const sourceSec = preview === null ? 0 : preview.timeline.sourceDurationInFrames / preview.timeline.fps;

  return (
    <aside className="monitor" aria-label="Vorschau">
      <div className="monitor-bild">
        {preview !== null && (
          <Player
            ref={state.attach}
            component={TalkingHead}
            inputProps={preview.props}
            durationInFrames={preview.props.durationInFrames}
            compositionWidth={OUTPUT_FORMAT.width}
            compositionHeight={OUTPUT_FORMAT.height}
            fps={OUTPUT_FORMAT.fps}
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
        <Segmented
          label="Ansicht der Vorschau"
          value={preview?.mode ?? mode}
          onChange={setMode}
          options={modes.map((option) => ({value: option.mode, label: option.label, disabled: !option.enabled, title: option.hint}))}
        />
        <CutStrip bundle={bundle} control={control} />
        <div className="monitor-zeile">
          <Position control={control} />
          <span className="zeit">{outputSec < sourceSec - 0.01 ? `geschnitten ${duration(outputSec)}` : `Länge ${duration(sourceSec)}`}</span>
        </div>
        <p className={`monitor-stand${saveState.status === 'fehler' ? ' monitor-stand-fehler' : ''}`}>
          {SAVE_TEXT[saveState.status]}
          {saveState.status === 'fehler' ? `: ${saveState.error}` : ''}
        </p>
        {state.error !== null && <Banner kind="fehler">Die Vorschau zeigt den letzten gültigen Stand. {state.error}</Banner>}
        {preview?.notice && mode !== preview.mode && <Banner kind="hinweis">{preview.notice}</Banner>}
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
