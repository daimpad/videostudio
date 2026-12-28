import {useEffect} from 'react';
import type {MontageBundle} from '../shared/api';
import type {Montage} from '../shared/montage';
import {Banner} from './controls';
import {JobBar} from './JobBar';
import {LIBRARY_HASH} from './library/route';
import {Monitor, useMonitorState, type MonitorState} from './Monitor';
import {MontageMonitor, useMontageMonitorState, type MontageMonitorState} from './MontageMonitor';
import {MONTAGE_STEP_IDS, MONTAGE_STEP_LABELS, montageStepInfos, nextMontageStep, type MontageStepId} from './montageSteps';
import {MonitorContext} from './playhead';
import {CutSection} from './sections/CutSection';
import {DesignSection} from './sections/DesignSection';
import {ExportSection} from './sections/ExportSection';
import {MontageExportSection} from './sections/MontageExportSection';
import {MontageListSection} from './sections/MontageListSection';
import {MontageMaterialSection} from './sections/MontageMaterialSection';
import {TranscriptSection} from './sections/TranscriptSection';
import {VideoSection} from './sections/VideoSection';
import {nextStep, stepInfos, type StepId} from './steps';
import {useStudio, type Studio} from './useStudio';

/**
 * Der Rahmen der Oberfläche: oben die Schritte als zentrale Steuerung, links der Bereich des gewählten Schritts,
 * rechts die Vorschau, unten der laufende Auftrag. Ein einzelnes Video hat fünf Schritte, eine Montage drei.
 */

const GO_TO: Record<StepId, string> = {video: 'Zum Video', transkript: 'Zum Transkript', schnitt: 'Zum Schnitt', gestaltung: 'Zur Gestaltung', export: 'Zum Export'};
const MONTAGE_GO_TO: Record<MontageStepId, string> = {schnittliste: 'Zur Schnittliste', material: 'Zu Ton und Bildern', export: 'Zum Export'};

/** Ein Schritt in der Kopfzeile, gleich ob er zu einem Video oder zu einer Montage gehört. */
interface HeadStep {
  id: string;
  number: number;
  label: string;
  state: string;
  note: string;
  enabled: boolean;
  active: boolean;
  open(): void;
}

interface Head {
  name: string | null;
  /** Was neben dem Namen steht, um zur Übersicht zurückzukommen. */
  leave: string;
  steps: HeadStep[];
  next: {hint: string; go: {label: string; open(): void} | null} | null;
}

function Section({studio, monitor}: {studio: Studio; monitor: MonitorState}) {
  const {bundle, edit, step} = studio;
  if (bundle === null || step === 'video') return <VideoSection studio={studio} />;
  switch (step) {
    case 'transkript':
      return <TranscriptSection studio={studio} bundle={bundle} />;
    case 'schnitt':
      return <CutSection studio={studio} bundle={bundle} monitor={monitor} />;
    case 'gestaltung':
      return edit === null ? null : <DesignSection studio={studio} bundle={bundle} edit={edit} />;
    case 'export':
      return <ExportSection studio={studio} bundle={bundle} />;
  }
}

function MontageSection({studio, bundle, draft, monitor}: {studio: Studio; bundle: MontageBundle; draft: Montage; monitor: MontageMonitorState}) {
  switch (studio.montageStep) {
    case 'schnittliste':
      return <MontageListSection studio={studio} bundle={bundle} draft={draft} monitor={monitor} />;
    case 'material':
      return <MontageMaterialSection studio={studio} bundle={bundle} draft={draft} monitor={monitor} />;
    case 'export':
      return <MontageExportSection studio={studio} bundle={bundle} monitor={monitor} />;
  }
}

/**
 * Der Stand der Montage, wie er zu sehen ist: Ist der Arbeitsstand schon ein anderer als der freigegebene, gilt die
 * Freigabe nicht mehr, auch wenn die Änderung erst in einem Augenblick gespeichert wird.
 */
function shownMontage(bundle: MontageBundle, monitor: MontageMonitorState): MontageBundle {
  if (!bundle.approval.approved || monitor.preview === null || monitor.preview.approved) return bundle;
  return {...bundle, approval: {approved: false, reason: 'geaendert', message: 'Die Schnittliste wurde seit der Freigabe geändert.'}};
}

function montageHead(studio: Studio, bundle: MontageBundle, monitor: MontageMonitorState): Head {
  const check = monitor.preview?.check ?? null;
  const shown = shownMontage(bundle, monitor);
  const infos =
    check === null
      ? MONTAGE_STEP_IDS.map((id, position) => ({id, number: position + 1, label: MONTAGE_STEP_LABELS[id], state: 'leer', note: '', enabled: true}))
      : montageStepInfos(shown, check);
  const next = check === null ? null : nextMontageStep(shown, check);
  return {
    name: bundle.montage.name,
    leave: 'Zur Übersicht',
    steps: infos.map((info) => ({...info, active: info.id === studio.montageStep, open: () => studio.setMontageStep(info.id)})),
    next:
      next === null
        ? null
        : {hint: next.hint, go: next.step === studio.montageStep ? null : {label: MONTAGE_GO_TO[next.step], open: () => studio.setMontageStep(next.step)}},
  };
}

function projectHead(studio: Studio): Head {
  const {bundle} = studio;
  const next = nextStep(bundle);
  return {
    name: bundle?.project.name ?? null,
    leave: 'Projekt wechseln',
    steps: stepInfos(bundle).map((info) => ({...info, active: info.id === studio.step, open: () => studio.setStep(info.id)})),
    next: {hint: next.hint, go: next.step === studio.step ? null : {label: GO_TO[next.step], open: () => studio.setStep(next.step)}},
  };
}

/** `active`: false, solange die Bibliothek zu sehen ist. Der Arbeitsstand bleibt dann erhalten, die Vorschau hält an. */
export function App({active}: {active: boolean}) {
  const studio = useStudio();
  const {bundle, edit, montage, montageDraft} = studio;
  // Beide Vorschauen halten ihren Zustand, gezeigt wird die, zu der etwas geöffnet ist.
  const monitor = useMonitorState(bundle, edit);
  const montageMonitor = useMontageMonitorState(montage, montageDraft, studio.montageSources);
  const inMontage = montage !== null && montageDraft !== null;
  const head = inMontage ? montageHead(studio, montage, montageMonitor) : projectHead(studio);

  useEffect(() => {
    if (active) document.title = head.name === null ? 'VideoStudio' : `${head.name} – VideoStudio`;
  }, [active, head.name]);

  // Ein anderer Schritt beginnt oben.
  useEffect(() => {
    window.scrollTo({top: 0});
  }, [studio.step, studio.montageStep, head.name]);

  if (!active) return null;

  return (
    <MonitorContext.Provider value={monitor.control}>
      <header className="kopf">
        <div className="kopf-innen">
          <div className="kopf-zeile">
            <h1 className="marke">VideoStudio</h1>
            <a className="textknopf" href={LIBRARY_HASH}>
              Bibliothek der Erklärfilme
            </a>
            {head.name !== null && (
              <p className="kopf-projekt">
                <span>{head.name}</span>
                {inMontage && <span className="kopf-art">Montage</span>}
                <button type="button" className="textknopf" onClick={() => void studio.closeProject()}>
                  {head.leave}
                </button>
              </p>
            )}
            {!studio.loading && head.next !== null && (
              <p className="naechstes">
                <span className="naechstes-marke">Als Nächstes:</span> {head.next.hint}{' '}
                {head.next.go !== null && (
                  <button type="button" className="textknopf" onClick={head.next.go.open}>
                    {head.next.go.label}
                  </button>
                )}
              </p>
            )}
          </div>
          <nav className={`schritte${inMontage ? ' schritte-montage' : ''}`} aria-label="Ablauf">
            <ol>
              {head.steps.map((info) => (
                <li key={info.id}>
                  <button
                    type="button"
                    className={`schritt schritt-${info.state}${info.active ? ' schritt-aktiv' : ''}`}
                    aria-current={info.active ? 'step' : undefined}
                    disabled={!info.enabled}
                    onClick={info.open}
                  >
                    <span className="schritt-nummer">{info.number}</span>
                    <span className="schritt-name">{info.label}</span>
                    <span className="schritt-stand">{info.note}</span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>
        </div>
      </header>

      <main className={`arbeit${bundle === null && !inMontage ? ' arbeit-allein' : ''}`}>
        <div className="spalte">
          {inMontage ? <MontageSection studio={studio} bundle={montage} draft={montageDraft} monitor={montageMonitor} /> : <Section studio={studio} monitor={monitor} />}
        </div>
        {inMontage ? (
          <MontageMonitor bundle={montage} state={montageMonitor} saveState={studio.montageSave} onReload={() => void studio.reloadMontage()} />
        ) : (
          bundle !== null && <Monitor bundle={bundle} state={monitor} saveState={studio.saveState} />
        )}
      </main>

      {studio.messages.length > 0 && (
        <div className="meldungen">
          {studio.messages.map((message) => (
            <Banner key={message.id} kind={message.kind} onDismiss={() => studio.dismiss(message.id)}>
              {message.text}
            </Banner>
          ))}
        </div>
      )}
      <JobBar job={studio.job} />
    </MonitorContext.Provider>
  );
}
