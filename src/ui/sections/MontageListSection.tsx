import {useEffect, useRef, useState} from 'react';
import type {MontageBundle, MontageSourceBundle} from '../../shared/api';
import {OUTPUT_FORMAT} from '../../shared/format';
import {isFreezeClip, MONTAGE_FREEZE_MAX_SEC, MONTAGE_GAIN_DB, type Montage, type MontageClip} from '../../shared/montage';
import {measured} from '../../shared/text';
import type {MontageCheck, MontageClipReport, MontageFinding} from '../../shared/montageCheck';
import {Banner, Button, Field, NumberInput, Select, TextInput, TimeInput} from '../controls';
import {clock, counted, dateTime, duration, seconds} from '../format';
import {clipFromSentences, otherContent, patchClip, moveClip, removalNote, removeClip, sentenceRange, usedSentenceIds, type ClipPatch} from '../montageEditing';
import {useFrameValue, type MontageMonitorState} from '../MontageMonitor';
import {listErrors} from '../montageSteps';
import type {Studio} from '../useStudio';

/**
 * Bereich "Schnittliste" einer Montage: die Ausschnitte in ihrer Reihenfolge, ein neuer Ausschnitt aus den Sätzen eines Clips
 * und die Freigabe. Jede Änderung ist sofort in der Vorschau zu sehen und nimmt eine frühere Freigabe zurück.
 */

const FPS = OUTPUT_FORMAT.fps;
const SPEEDS = [1, 0.75, 0.5, 0.25];
const speedLabel = (speed: number) => (speed === 1 ? 'normal' : `Zeitlupe, ${String(Math.round(speed * 100))} % des Tempos`);

function Findings({findings}: {findings: readonly MontageFinding[]}) {
  if (findings.length === 0) return null;
  return (
    <ul className="clip-befunde">
      {findings.map((finding) => (
        <li key={`${finding.code}:${finding.message}`} className={finding.level === 'fehler' ? 'clip-befund-fehler' : 'clip-befund-hinweis'}>
          <strong>{finding.level === 'fehler' ? 'Fehler' : 'Hinweis'}:</strong> {finding.message}
        </li>
      ))}
    </ul>
  );
}

interface RowProps {
  studio: Studio;
  draft: Montage;
  clip: MontageClip;
  report: MontageClipReport | undefined;
  position: number;
  name: string;
  /** Länge der Arbeitskopie des Clips. null, wenn sie nicht bekannt ist. */
  sourceSec: number | null;
  active: boolean;
  onPlay(): void;
}

function ClipRow({studio, draft, clip, report, position, name, sourceSec, active, onPlay}: RowProps) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const change = (patch: ClipPatch) => studio.changeMontage((montage) => patchClip(montage, clip.id, patch));
  /** Für Zeitfelder: Lehnt die Schnittliste den Wert ab, zeigt das Feld wieder, was gilt. */
  const commit = (patch: ClipPatch) => Promise.resolve(change(patch) ? true : null);
  const freeze = isFreezeClip(clip);
  const remove = () => studio.changeMontage((montage) => removeClip(montage, clip.id));
  // Hängt etwas an dem Ausschnitt (Ton, Bilder, Einblendungen), verschwindet es mit ihm: Das wird vorher gesagt.
  const hanging = removalNote(draft, clip.id);
  const errors = report?.findings.some((finding) => finding.level === 'fehler') ?? false;
  const shownSec = report?.durationInFrames == null ? null : report.durationInFrames / FPS;
  const max = sourceSec ?? undefined;

  return (
    <li className={`clip${active ? ' clip-aktiv' : ''}${errors ? ' clip-fehler' : ''}`}>
      <span className="clip-nummer">{position + 1}</span>
      <div className="clip-kopf">
        <strong>{name}</strong>
        <span className="clip-zeit">
          {freeze ? `Standbild bei ${seconds(clip.freezeAtSec, 2)}` : `${seconds(clip.startSec, 2)} bis ${seconds(clip.endSec, 2)}`}
          {shownSec === null ? '' : ` · ${duration(shownSec)} im Video`}
          {!freeze && clip.speed !== undefined ? ` · ${speedLabel(clip.speed)}` : ''}
          {!freeze && clip.gainDb !== undefined ? ` · Originalton ${clip.gainDb > 0 ? '+' : ''}${measured(clip.gainDb)} dB` : ''}
        </span>
      </div>
      {report?.text ? <p className="clip-text">{report.text}</p> : <p className="leise">{freeze ? 'Ein stehendes Bild, ohne Ton.' : report?.text === '' ? 'In diesem Stück wird nichts gesprochen.' : 'Zu diesem Clip gibt es kein Transkript.'}</p>}
      {clip.note !== '' && clip.note !== report?.text && <p className="leise">Notiz: {clip.note}</p>}
      <Findings findings={report?.findings ?? []} />

      <div className="zeile zeile-eng">
        <Button small onClick={onPlay} disabled={report?.fromFrame == null}>
          Ansehen
        </Button>
        <Button small variant="still" disabled={position === 0} onClick={() => studio.changeMontage((montage) => moveClip(montage, clip.id, -1))}>
          Nach vorn
        </Button>
        <Button small variant="still" disabled={position === draft.clips.length - 1} onClick={() => studio.changeMontage((montage) => moveClip(montage, clip.id, 1))}>
          Nach hinten
        </Button>
        <Button small variant="still" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Fertig' : 'Ändern'}
        </Button>
        {asking ? (
          <>
            <Button small variant="rot" onClick={remove}>
              Ja, alles entfernen
            </Button>
            <button type="button" className="textknopf" onClick={() => setAsking(false)}>
              Doch nicht
            </button>
          </>
        ) : (
          <button type="button" className="textknopf textknopf-rot" onClick={() => (hanging === null ? remove() : setAsking(true))}>
            Entfernen
          </button>
        )}
      </div>
      {asking && hanging !== null && <p className="zeile-hinweis">{hanging}</p>}

      {open && (
        <div className="raster clip-felder">
          {freeze ? (
            <>
              <Field label="Standbild bei" hint="Die Stelle im Clip, deren Bild stehen bleibt.">
                <TimeInput label={`Standbild von Ausschnitt ${position + 1} bei`} value={clip.freezeAtSec} max={max} onCommit={(value) => commit({freezeAtSec: value})} />
              </Field>
              <Field label="Dauer" hint={`Höchstens ${MONTAGE_FREEZE_MAX_SEC} Sekunden. Ein Standbild hat keinen Ton.`}>
                <TimeInput label={`Dauer des Standbilds ${position + 1}`} value={clip.durationSec} min={0.04} max={MONTAGE_FREEZE_MAX_SEC} onCommit={(value) => commit({durationSec: value})} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Beginn im Clip" hint="Zeiten zählen in der Arbeitskopie des Clips. Liegt eine Grenze mitten in einem Wort, meldet die Prüfung das als Fehler.">
                <TimeInput label={`Beginn von Ausschnitt ${position + 1}`} value={clip.startSec} max={max} onCommit={(value) => commit({startSec: value})} />
              </Field>
              <Field label="Ende im Clip">
                <TimeInput label={`Ende von Ausschnitt ${position + 1}`} value={clip.endSec} max={max} onCommit={(value) => commit({endSec: value})} />
              </Field>
              <Field label="Lautstärke des Originaltons" hint="0 dB lässt ihn, wie er ist. −60 dB ist praktisch stumm.">
                <NumberInput
                  label={`Lautstärke des Originaltons von Ausschnitt ${position + 1}`}
                  value={clip.gainDb ?? 0}
                  min={MONTAGE_GAIN_DB.min}
                  max={MONTAGE_GAIN_DB.max}
                  step={1}
                  unit="dB"
                  onCommit={(value) => change({gainDb: value === 0 ? undefined : value})}
                />
              </Field>
              <Field label="Tempo" hint="In Zeitlupe dauert das Stück entsprechend länger, der Ton läuft verlangsamt mit.">
                <Select
                  label={`Tempo von Ausschnitt ${position + 1}`}
                  value={String(clip.speed ?? 1)}
                  onChange={(value) => change({speed: Number(value) === 1 ? undefined : Number(value)})}
                  options={[...new Set([...SPEEDS, clip.speed ?? 1])].sort((a, b) => b - a).map((speed) => ({value: String(speed), label: speedLabel(speed)}))}
                />
              </Field>
            </>
          )}
          <Field label="Notiz" hint="Nur für dich, sie steht in der lesbaren Schnittliste." wide>
            <TextInput label={`Notiz zu Ausschnitt ${position + 1}`} value={clip.note} maxLength={200} onCommit={(value) => change({note: value})} />
          </Field>
        </div>
      )}
    </li>
  );
}

/** `approved`: Die Freigabe gilt für genau das, was gerade zu sehen ist (auch für den noch nicht gespeicherten Arbeitsstand). */
function Approval({studio, bundle, check, approved}: {studio: Studio; bundle: MontageBundle; check: MontageCheck; approved: boolean}) {
  const [working, setWorking] = useState(false);
  if (check.clips.length === 0) return null;
  const errors = check.errors;
  const approve = async () => {
    setWorking(true);
    const done = await studio.approveMontage();
    setWorking(false);
    if (done) studio.say('ok', 'Die Schnittliste ist freigegeben. Das fertige Video lässt sich jetzt exportieren.');
  };

  if (approved && bundle.approval.approved) {
    return (
      <div className="freigabe">
        <p className="zeile-hinweis">
          <strong>Freigegeben</strong> am {dateTime(bundle.approval.approvedAt)}. Jede Änderung an der Schnittliste nimmt die Freigabe wieder zurück.
        </p>
        <Button onClick={() => studio.setMontageStep('export')}>Zum Export</Button>
      </div>
    );
  }
  const reason =
    errors > 0
      ? `Die Prüfung meldet ${counted(errors, 'Fehler', 'Fehler')}. Solange das so ist, lässt sich die Schnittliste nicht freigeben. Ein Entwurf zum Anhören geht trotzdem.`
      : bundle.approval.approved
        ? // Gespeichert ist noch der freigegebene Stand, zu sehen ist aber schon ein anderer.
          'Die Schnittliste wurde seit der Freigabe geändert. Die Freigabe gilt nicht mehr.'
        : bundle.approval.reason === 'offen'
          ? 'Die Schnittliste ist noch nicht freigegeben.'
          : bundle.approval.message;
  return (
    <div className="freigabe freigabe-offen">
      <p className="zeile-hinweis">
        {reason}
        {errors === 0 && ' Sieh sie dir in der Vorschau an. Mit der Freigabe bestätigst du Auswahl, Reihenfolge, Ton, Bilder und Effekte, so wie sie jetzt sind.'}
      </p>
      <Button variant="gruen" disabled={errors > 0 || working || studio.busy} onClick={() => void approve()}>
        Schnittliste freigeben
      </Button>
    </div>
  );
}

/** Ein neuer Ausschnitt: einen Clip wählen, darin den ersten und den letzten Satz anklicken. */
function ClipPicker({studio, bundle, draft, onAdded}: {studio: Studio; bundle: MontageBundle; draft: Montage; onAdded(clipId: string): void}) {
  const clipProjects = studio.projects;
  const [project, setProject] = useState('');
  /** Für welchen Clip schon nachgefragt wurde. Kam nichts zurück, steht die Meldung dazu oben. */
  const [asked, setAsked] = useState<string | null>(null);
  const [range, setRange] = useState<{first: number; last: number} | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stopAt = useRef<number | null>(null);
  const {loadMontageSource} = studio;
  // Was der Server zur gespeicherten Schnittliste gemessen hat, ist schon da. Alles andere wird einmal geholt.
  const source: MontageSourceBundle | null =
    project === '' ? null : (bundle.sources.find((entry) => entry.project === project) ?? studio.montageSources.find((entry) => entry.project === project) ?? null);
  const missing = project !== '' && source === null;
  const loading = missing && asked !== project;

  // Die Auswahl gilt für einen Clip. Sie bleibt stehen, wenn im Hintergrund gespeichert wird und die Montage neu ankommt.
  useEffect(() => {
    setRange(null);
    stopAt.current = null;
  }, [project]);

  useEffect(() => {
    if (!missing) return;
    let current = true;
    void loadMontageSource(project).then(() => {
      if (current) setAsked(project);
    });
    return () => {
      current = false;
    };
  }, [project, missing, loadMontageSource]);

  const transcript = source?.transcript ?? null;
  const sourceSec = source?.sourceFrames == null ? null : source.sourceFrames / FPS;
  const used = transcript === null ? new Set<number>() : usedSentenceIds(draft, project, transcript);
  const low = range === null ? null : Math.min(range.first, range.last);
  const high = range === null ? null : Math.max(range.first, range.last);
  const chosen = range !== null && transcript !== null && sourceSec !== null ? sentenceRange(transcript, range.first, range.last, sourceSec) : null;

  const pick = (id: number) => setRange((current) => (current !== null && current.first === current.last && current.first !== id ? {first: current.first, last: id} : {first: id, last: id}));

  const listen = (fromSec: number, toSec: number) => {
    const element = video.current;
    if (element === null) return;
    stopAt.current = toSec;
    element.currentTime = fromSec;
    void element.play();
  };

  const add = () => {
    if (range === null || transcript === null || sourceSec === null) return;
    let added: string | null = null;
    const done = studio.changeMontage((montage) => {
      const result = clipFromSentences(montage, project, transcript, range.first, range.last, sourceSec);
      if (result === null) return montage;
      added = result.clipId;
      return result.montage;
    });
    if (!done || added === null) return;
    setRange(null);
    onAdded(added);
  };

  return (
    <section className="block">
      <h2>Ausschnitt hinzufügen</h2>
      <p className="vorspann">
        Ein Ausschnitt ist ein Stück aus einem Clip. Wähle den Clip und klicke den ersten und den letzten Satz an, den du haben willst. Die Grenzen legt das Studio in die Pausen davor und danach,
        nie in ein Wort. Der Clip selbst bleibt unverändert.
      </p>
      {clipProjects.length === 0 ? (
        <p className="leer">Es gibt noch keinen Clip. Nimm in der Übersicht zuerst ein Video auf und lass es transkribieren.</p>
      ) : (
        <Field label="Clip" wide>
          <Select
            label="Clip, aus dem der Ausschnitt kommt"
            value={project}
            onChange={setProject}
            options={[
              {value: '', label: 'Bitte wählen …'},
              ...clipProjects.map((entry) => ({value: entry.id, label: `${entry.name}${entry.transcribed ? '' : ' (noch nicht transkribiert)'}`})),
            ]}
          />
        </Field>
      )}

      {loading && <p className="leer">Der Clip wird geladen …</p>}
      {missing && !loading && <p className="leer">Dieser Clip ließ sich nicht laden. Der Grund steht in der Meldung oben.</p>}
      {source !== null && (source.videoUrl === null || sourceSec === null) && (
        <Banner kind="fehler">Die Arbeitskopie dieses Clips fehlt oder lässt sich nicht lesen. Öffne den Clip in der Übersicht und nimm das Video neu auf.</Banner>
      )}
      {source !== null && transcript === null && (
        <Banner kind="hinweis">Dieser Clip ist noch nicht transkribiert. Öffne ihn in der Übersicht und starte dort die Analyse. Danach lassen sich hier seine Sätze wählen.</Banner>
      )}

      {source !== null && source.videoUrl !== null && transcript !== null && sourceSec !== null && (
        <div className="clip-wahl">
          <div className="clip-quelle">
            <video
              ref={video}
              src={source.videoUrl}
              controls
              preload="metadata"
              onTimeUpdate={(event) => {
                if (stopAt.current !== null && event.currentTarget.currentTime >= stopAt.current) {
                  stopAt.current = null;
                  event.currentTarget.pause();
                }
              }}
            />
            <p className="feld-hinweis">Der Clip, wie er aufgenommen ist. Ein Klick auf die Zeit eines Satzes spielt ihn hier ab.</p>
          </div>
          <ol className="saetze clip-saetze">
            {transcript.sentences.map((sentence) => {
              const selected = low !== null && high !== null && sentence.id >= low && sentence.id <= high;
              return (
                <li key={sentence.id} className={`satz${selected ? ' satz-gewaehlt' : ''}`}>
                  <button type="button" className="zeitmarke" title="Diesen Satz anhören" onClick={() => listen(sentence.start, sentence.end + 0.2)}>
                    {clock(sentence.start)}
                  </button>
                  <div className="satz-inhalt">
                    <button type="button" className="satz-wahl" aria-pressed={selected} onClick={() => pick(sentence.id)}>
                      {sentence.text}
                    </button>
                    {used.has(sentence.id) && <span className="leise">steht schon in der Schnittliste</span>}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="zeile">
            <Button variant="haupt" disabled={chosen === null} onClick={add}>
              Als Ausschnitt anfügen
            </Button>
            <span className="zeile-hinweis" role="status">
              {chosen === null || low === null || high === null
                ? 'Noch kein Satz gewählt.'
                : `${low === high ? `Satz ${low}` : `Satz ${low} bis ${high}`}: ${seconds(chosen.startSec, 2)} bis ${seconds(chosen.endSec, 2)} im Clip, ${duration(chosen.endSec - chosen.startSec)} lang. Er kommt ans Ende der Schnittliste.`}
            </span>
            {chosen !== null && (
              <button type="button" className="textknopf" onClick={() => listen(chosen.startSec, chosen.endSec)}>
                Auswahl anhören
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export function MontageListSection({studio, bundle, draft, monitor}: {studio: Studio; bundle: MontageBundle; draft: Montage; monitor: MontageMonitorState}) {
  const check = monitor.preview?.check ?? null;
  const reports = check?.clips ?? [];
  const names = new Map(studio.projects.map((project) => [project.id, project.name]));
  const sources = new Map([...studio.montageSources, ...bundle.sources].map((source) => [source.project, source]));
  const activeId = useFrameValue(
    monitor.control.playhead,
    (frame) => reports.find((clip) => clip.fromFrame !== null && clip.durationInFrames !== null && frame >= clip.fromFrame && frame < clip.fromFrame + clip.durationInFrames)?.id ?? null,
  );

  // Ein neuer Ausschnitt steht erst nach der nächsten Berechnung in der Vorschau. Dann springt sie an seinen Anfang.
  const [added, setAdded] = useState<string | null>(null);
  const hasAdded = added !== null && reports.some((clip) => clip.id === added && clip.fromFrame !== null);
  useEffect(() => {
    if (added === null || !hasAdded) return;
    monitor.control.seekClip(added);
    setAdded(null);
  }, [added, hasAdded, monitor.control]);

  const general = check?.findings.filter((finding) => finding.clipId === null && finding.code !== 'leer') ?? [];
  const others = otherContent(draft);
  const hints = check?.hints ?? 0;
  const errorsInList = check === null ? 0 : listErrors(check).length;

  return (
    <>
      <section className="block">
        <h2>Schnittliste</h2>
        <p className="vorspann">
          Welche Stücke aus welchen Clips in welcher Reihenfolge zu sehen sind. Die Vorschau rechts zeigt jede Änderung sofort, gespeichert wird von selbst. Nichts davon verändert einen Clip.
          Bevor die Oberfläche eine Schnittliste ändert, die von Hand geschrieben oder früher bearbeitet wurde, legt sie den Stand davor im Analyseordner der Montage ab.
        </p>
        {check !== null && <Approval studio={studio} bundle={bundle} check={check} approved={monitor.preview?.approved ?? false} />}
        {monitor.error !== null && <Banner kind="fehler">Die Schnittliste lässt sich gerade nicht prüfen: {monitor.error}</Banner>}
        {general.length > 0 && (
          <Banner kind={general.some((finding) => finding.level === 'fehler') ? 'fehler' : 'hinweis'}>
            {general.map((finding) => (
              <p key={finding.message}>{finding.message}</p>
            ))}
          </Banner>
        )}

        {draft.clips.length === 0 ? (
          <p className="leer">Noch kein Ausschnitt. Unten lässt sich der erste aus einem Clip wählen.</p>
        ) : (
          <>
            <p className="leise">
              {counted(draft.clips.length, 'Ausschnitt', 'Ausschnitte')}
              {check?.timeline == null ? '' : `, zusammen ${duration(check.timeline.durationInFrames / FPS)}`}
              {errorsInList > 0 ? `, ${counted(errorsInList, 'Fehler', 'Fehler')}` : ''}
              {hints > 0 ? `, ${counted(hints, 'Hinweis', 'Hinweise')}` : ''}
            </p>
            <ol className="clips">
              {draft.clips.map((clip, position) => {
                const source = sources.get(clip.project);
                return (
                  <ClipRow
                    key={clip.id}
                    studio={studio}
                    draft={draft}
                    clip={clip}
                    report={reports.find((entry) => entry.id === clip.id)}
                    position={position}
                    name={names.get(clip.project) ?? clip.project}
                    sourceSec={source?.sourceFrames == null ? null : source.sourceFrames / FPS}
                    active={activeId === clip.id}
                    onPlay={() => monitor.control.seekClip(clip.id, {play: true})}
                  />
                );
              })}
            </ol>
          </>
        )}

        {others.length > 0 && (
          <Banner kind="ruhig">
            <p>
              Außerdem steht in dieser Schnittliste: {others.join(', ')}. Das ist in der Vorschau zu sehen und bleibt beim Speichern unverändert. Ändern lässt es sich bisher nur in der Datei:
            </p>
            <p className="schmal">{bundle.file}</p>
          </Banner>
        )}
      </section>

      <ClipPicker studio={studio} bundle={bundle} draft={draft} onAdded={setAdded} />
    </>
  );
}
