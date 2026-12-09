import {useEffect, useRef, useState, type DragEvent} from 'react';
import type {InputFile, ProjectBundle} from '../../shared/api';
import type {MediaInfo} from '../../shared/media';
import {api} from '../api';
import {Banner, Button, Field} from '../controls';
import {counted, dateTime, duration, fileSize} from '../format';
import {montageNote} from '../montageSteps';
import {projectNote} from '../steps';
import type {Studio} from '../useStudio';

/** Bereich 1: ein Projekt oder eine Montage öffnen, ein neues Video aufnehmen, eine Montage anlegen, dazu die technischen Angaben. */

const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.mts'];
const extensionOf = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase();
const stemOf = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);

function ProjectList({studio}: {studio: Studio}) {
  if (studio.projects.length === 0) {
    return <p className="leer">Noch kein Projekt. Unten lässt sich das erste Video aufnehmen.</p>;
  }
  return (
    <ul className="projekte">
      {studio.projects.map((project) => (
        <li key={project.id}>
          <button type="button" className="projekt" onClick={() => void studio.openProject(project.id)}>
            <span className="projekt-name">{project.name}</span>
            <span className="projekt-stand">{projectNote(project)}</span>
            <span className="projekt-daten">
              {project.durationSec === null ? '' : `${duration(project.durationSec)} · `}
              {project.sourceFileName} · angelegt {dateTime(project.createdAt)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Montagen: Zusammenschnitte aus mehreren Clips. Sie stehen neben den Projekten und haben ihren eigenen Ablauf. */
function Montages({studio}: {studio: Studio}) {
  const [name, setName] = useState('');
  const [working, setWorking] = useState(false);
  const transcribed = studio.projects.filter((project) => project.transcribed).length;

  const create = async () => {
    setWorking(true);
    const created = await studio.createMontage(name.trim());
    setWorking(false);
    if (created) setName('');
  };

  return (
    <section className="block">
      <h2>Montagen</h2>
      <p className="vorspann">
        Eine Montage setzt Ausschnitte aus mehreren Clips zu einem Video zusammen. Die Clips sind die Projekte oben: Sie bleiben unverändert, die Montage liest nur ihre Arbeitskopien und Transkripte.
      </p>
      {studio.loading ? (
        <p className="leer">Die Montagen werden geladen …</p>
      ) : studio.montages.length === 0 ? (
        <p className="leer">Noch keine Montage.</p>
      ) : (
        <ul className="projekte">
          {studio.montages.map((montage) => (
            <li key={montage.id}>
              {montage.problem === null ? (
                <button type="button" className="projekt" onClick={() => void studio.openMontage(montage.id)}>
                  <span className="projekt-name">{montage.name}</span>
                  <span className="projekt-stand">{montageNote(montage)}</span>
                  <span className="projekt-daten">{montage.createdAt === null ? montage.id : `angelegt ${dateTime(montage.createdAt)}`}</span>
                </button>
              ) : (
                <div className="projekt projekt-gesperrt">
                  <span className="projekt-name">{montage.name}</span>
                  <span className="projekt-stand">{montageNote(montage)}</span>
                  <span className="projekt-daten">
                    Diese Montage lässt sich hier nicht öffnen, bis ihre Datei montage.json in Ordnung ist: {montage.problem}
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <h3>Neue Montage</h3>
      <div className="raster">
        <Field
          label="Name der Montage"
          hint={
            transcribed === 0
              ? 'Aus dem Namen entsteht die Kennung. Ausschnitte lassen sich wählen, sobald mindestens ein Projekt transkribiert ist.'
              : `Aus dem Namen entsteht die Kennung. ${counted(transcribed, 'transkribiertes Projekt steht', 'transkribierte Projekte stehen')} als Clip bereit.`
          }
        >
          <input
            className="eingabe"
            type="text"
            aria-label="Name der Montage"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && name.trim() !== '' && !working) void create();
            }}
            placeholder="zum Beispiel: Brücke, Zusammenschnitt"
          />
        </Field>
      </div>
      <div className="zeile">
        <Button onClick={() => void create()} disabled={working || name.trim() === ''}>
          Montage anlegen
        </Button>
      </div>
    </section>
  );
}

interface Chosen {
  file: File;
  url: string;
  /** Was der Browser aus der Datei liest. null, solange nichts gelesen ist oder der Browser das Format nicht abspielt. */
  meta: {durationSec: number; width: number; height: number} | null;
  playable: boolean;
}

function NewVideo({studio}: {studio: Studio}) {
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [inputs, setInputs] = useState<InputFile[]>([]);
  const [upload, setUpload] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void api.inputs().then(setInputs, () => setInputs([]));
  }, [studio.projects.length]);

  // Die Vorschau der gewählten Datei gibt ihren Speicher wieder frei.
  useEffect(() => () => (chosen === null ? undefined : URL.revokeObjectURL(chosen.url)), [chosen?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (file: File | undefined) => {
    if (!file) return;
    if (!VIDEO_EXTENSIONS.includes(extensionOf(file.name))) {
      setRefused(`„${file.name}“ ist keine Videodatei, die das Studio annimmt. Möglich sind: ${VIDEO_EXTENSIONS.join(', ')}`);
      return;
    }
    setRefused(null);
    setChosen({file, url: URL.createObjectURL(file), meta: null, playable: true});
    setName(stemOf(file.name));
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    choose(event.dataTransfer.files[0]);
  };

  const importChosen = async () => {
    if (chosen === null) return;
    setUpload(0);
    const uploaded = await studio.attempt(() => api.uploadVideo(chosen.file, setUpload));
    setUpload(null);
    if (uploaded === null) return;
    const job = await studio.runJob(() => api.importVideo(uploaded.path, name.trim() || stemOf(chosen.file.name)));
    if (job?.status === 'fertig') setChosen(null);
  };

  const importPath = async () => {
    const source = path.trim().replace(/^"|"$/g, '');
    if (source === '') return;
    const job = await studio.runJob(() => api.importVideo(source, name.trim() || stemOf(source.split(/[\\/]/).pop() ?? source)));
    if (job?.status === 'fertig') setPath('');
  };

  const working = upload !== null || studio.busy;

  return (
    <section className="block">
      <h2>Neues Video aufnehmen</h2>
      <p className="vorspann">
        Das Original bleibt, wie es ist. Das Studio legt eine eigene Arbeitskopie mit gleichmäßig 30 Bildern pro Sekunde an und arbeitet nur mit ihr.
      </p>

      <div
        className={`ablage${dragging ? ' ablage-aktiv' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        {chosen === null ? (
          <>
            <p>Videodatei hierher ziehen</p>
            <Button onClick={() => picker.current?.click()} disabled={working}>
              Datei auswählen
            </Button>
          </>
        ) : (
          <div className="ablage-datei">
            {chosen.playable ? (
              <video
                className="ablage-video"
                src={chosen.url}
                controls
                muted
                preload="metadata"
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  setChosen((current) => (current === null ? null : {...current, meta: {durationSec: video.duration, width: video.videoWidth, height: video.videoHeight}}));
                }}
                onError={() => setChosen((current) => (current === null ? null : {...current, playable: false}))}
              />
            ) : (
              <p className="ablage-ohne-bild">Der Browser kann dieses Format nicht abspielen. Aufnehmen lässt sich die Datei trotzdem.</p>
            )}
            <dl className="angaben">
              <dt>Datei</dt>
              <dd>{chosen.file.name}</dd>
              <dt>Größe</dt>
              <dd>{fileSize(chosen.file.size)}</dd>
              {chosen.meta !== null && (
                <>
                  <dt>Dauer</dt>
                  <dd>{duration(chosen.meta.durationSec)}</dd>
                  <dt>Bild</dt>
                  <dd>
                    {chosen.meta.width} × {chosen.meta.height}
                  </dd>
                </>
              )}
            </dl>
            <Button variant="still" small onClick={() => setChosen(null)} disabled={working}>
              Andere Datei wählen
            </Button>
          </div>
        )}
        <input
          ref={picker}
          type="file"
          hidden
          accept={['video/*', ...VIDEO_EXTENSIONS].join(',')}
          onChange={(event) => {
            choose(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      </div>
      {refused !== null && <Banner kind="fehler">{refused}</Banner>}

      <div className="raster">
        <Field label="Projektname" hint="Aus dem Namen entsteht die Kennung des Projekts. Leer gelassen gilt der Dateiname.">
          <input className="eingabe" type="text" aria-label="Projektname" value={name} onChange={(event) => setName(event.target.value)} placeholder="zum Beispiel: Brücke, Teil 7" />
        </Field>
      </div>

      {chosen !== null && (
        <div className="zeile">
          <Button variant="haupt" onClick={() => void importChosen()} disabled={working}>
            Video aufnehmen
          </Button>
          {upload !== null && (
            <span className="zeile-hinweis" role="status">
              Kopiert nach input/ … {Math.round(upload)} %
            </span>
          )}
        </div>
      )}

      <details className="klappe">
        <summary>Die Datei liegt schon auf diesem Rechner</summary>
        <p className="vorspann">
          Mit dem vollen Pfad liest das Studio die Datei direkt, ohne sie vorher nach input/ zu kopieren. Das spart bei großen Videos Zeit und Platz.
        </p>
        <Field label="Pfad der Videodatei" wide>
          <input className="eingabe" type="text" aria-label="Pfad der Videodatei" value={path} onChange={(event) => setPath(event.target.value)} placeholder="C:\Videos\aufnahme.mp4" />
        </Field>
        {inputs.length > 0 && (
          <>
            <p className="feld-name">Dateien im Ordner input/</p>
            <ul className="dateien">
              {inputs.map((input) => (
                <li key={input.path}>
                  <button type="button" className="datei" onClick={() => setPath(input.path)}>
                    <span>{input.fileName}</span>
                    <span className="datei-daten">
                      {fileSize(input.sizeBytes)} · {dateTime(input.modifiedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="zeile">
          <Button onClick={() => void importPath()} disabled={working || path.trim() === ''}>
            Von diesem Pfad aufnehmen
          </Button>
        </div>
      </details>
    </section>
  );
}

function describeVideo(info: MediaInfo): Record<string, string> {
  const video = info.video;
  const audio = info.audio;
  return {
    Größe: fileSize(info.sizeBytes),
    Dauer: duration(info.durationSec),
    Bild: video === null ? 'keine Bildspur' : `${video.displayWidth} × ${video.displayHeight} (${{portrait: 'hochkant', landscape: 'quer', square: 'quadratisch'}[video.orientation]})`,
    Bildrate:
      video === null
        ? ''
        : `${video.averageFps.toFixed(2).replace('.', ',')} Bilder/s${video.variableFrameRateSuspected ? ', schwankend' : ''}`,
    Bildformat: video === null ? '' : [video.codec, video.pixelFormat, video.isHdr ? 'HDR' : null, video.rotation === 0 ? null : `um ${video.rotation}° gedreht gespeichert`].filter(Boolean).join(', '),
    Ton: audio === null ? 'keine Tonspur' : `${audio.codec}, ${(audio.sampleRate / 1000).toString().replace('.', ',')} kHz, ${audio.channels === 1 ? 'mono' : audio.channels === 2 ? 'stereo' : `${audio.channels} Kanäle`}`,
  };
}

function VideoInfo({bundle, studio}: {bundle: ProjectBundle; studio: Studio}) {
  const {project} = bundle;
  const original = describeVideo(project.sourceInfo);
  const working = describeVideo(bundle.working);
  return (
    <section className="block">
      <h2>{project.name}</h2>
      <p className="vorspann">
        Aufgenommen am {dateTime(project.createdAt)}. Das Original wird nur gelesen, alle Schritte arbeiten mit der Arbeitskopie.
      </p>
      {project.warnings.map((warning) => (
        <Banner key={warning.code} kind="hinweis">
          {warning.message}
        </Banner>
      ))}
      <table className="tabelle">
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">Original</th>
            <th scope="col">Arbeitskopie</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Datei</th>
            <td>{project.source.fileName}</td>
            <td>working.mp4</td>
          </tr>
          {Object.keys(original).map((row) => (
            <tr key={row}>
              <th scope="row">{row}</th>
              <td>{original[row]}</td>
              <td>{working[row]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="angaben angaben-lang">
        <dt>Pfad des Originals</dt>
        <dd>{project.source.path}</dd>
        <dt>Fingerabdruck des Originals (SHA-256)</dt>
        <dd className="schmal">{project.source.sha256}</dd>
        <dt>Kennung des Projekts</dt>
        <dd>{project.id}</dd>
      </dl>
      <div className="zeile">
        <Button onClick={() => void studio.attempt(() => api.openFolder(project.id, 'projekt'))}>Projektordner öffnen</Button>
        <Button variant="still" onClick={() => void studio.closeProject()}>
          Anderes Projekt wählen
        </Button>
      </div>
    </section>
  );
}

export function VideoSection({studio}: {studio: Studio}) {
  if (studio.bundle !== null) return <VideoInfo bundle={studio.bundle} studio={studio} />;
  return (
    <>
      <section className="block">
        <h2>Projekte</h2>
        {studio.loading ? <p className="leer">Die Projekte werden geladen …</p> : <ProjectList studio={studio} />}
      </section>
      <NewVideo studio={studio} />
      <Montages studio={studio} />
    </>
  );
}
