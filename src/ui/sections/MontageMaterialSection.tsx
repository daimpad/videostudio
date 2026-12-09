import {useRef, useState, type DragEvent, type ReactNode} from 'react';
import type {MontageBundle, MontageMaterialEntry} from '../../shared/api';
import {OUTPUT_FORMAT} from '../../shared/format';
import {
  materialKind,
  MONTAGE_AUDIO_EXTENSIONS,
  MONTAGE_GAIN_DB,
  MONTAGE_IMAGE_EXTENSIONS,
  MONTAGE_IMAGE_MOTIONS,
  type Montage,
  type MontageAudio,
  type MontageImage,
  type MontageImageMotion,
} from '../../shared/montage';
import type {MontageFinding} from '../../shared/montageCheck';
import {api} from '../api';
import {Banner, Button, Field, NumberInput, Select, TextInput, TimeInput, Toggle} from '../controls';
import {clock, counted, duration, fileSize} from '../format';
import {addAudioTrack, addImage, patchItem, removeItem} from '../montageEditing';
import type {MontageMonitorState} from '../MontageMonitor';
import type {Studio} from '../useStudio';

/**
 * Bereich "Ton und Bilder" einer Montage: Dateien als Kopie in den Materialordner legen und als Tonspur oder Bild
 * an einen Ausschnitt hängen. Wo eine Spur im fertigen Video liegt, rechnet die Prüfung aus.
 */

const FPS = OUTPUT_FORMAT.fps;
const EXTENSIONS = [...MONTAGE_AUDIO_EXTENSIONS, ...MONTAGE_IMAGE_EXTENSIONS].map((extension) => `.${extension}`);
const MOTION_LABELS: Record<MontageImageMotion, string> = {
  keine: 'steht einfach da',
  erscheinen: 'springt auf',
  fallen: 'fällt von oben herein',
  'von-links': 'fährt von links herein',
  'von-rechts': 'fährt von rechts herein',
};

const describe = (entry: MontageMaterialEntry) =>
  [
    entry.kind === 'ton' ? 'Ton' : 'Bild',
    entry.kind === 'ton' ? (entry.durationSec === null ? 'nicht lesbar' : duration(entry.durationSec)) : entry.picture === null ? 'nicht lesbar' : `${entry.picture.width} × ${entry.picture.height}`,
    fileSize(entry.sizeBytes),
  ].join(' · ');

function Findings({findings}: {findings: readonly MontageFinding[]}) {
  if (findings.length === 0) return null;
  return (
    <ul className="clip-befunde">
      {findings.map((finding) => (
        <li key={finding.message} className={finding.level === 'fehler' ? 'clip-befund-fehler' : 'clip-befund-hinweis'}>
          <strong>{finding.level === 'fehler' ? 'Fehler' : 'Hinweis'}:</strong> {finding.message}
        </li>
      ))}
    </ul>
  );
}

/** Eine Zeit, die es geben kann oder nicht: Ohne Angabe gilt, was `unset` sagt. */
function OptionalTime({label, value, unset, start, max, onChange}: {label: string; value: number | undefined; unset: string; start: number; max?: number; onChange: (value: number | undefined) => unknown}) {
  if (value === undefined) {
    return (
      <p className="wahl-zeile">
        {unset}{' '}
        <button type="button" className="textknopf" onClick={() => onChange(start)}>
          Eigene Länge festlegen
        </button>
      </p>
    );
  }
  return (
    <p className="wahl-zeile">
      <TimeInput label={label} value={value} min={0.04} max={max} onCommit={(next) => Promise.resolve(onChange(next) ? true : null)} />
      <button type="button" className="textknopf" onClick={() => onChange(undefined)}>
        Zurück: {unset}
      </button>
    </p>
  );
}

interface ItemProps {
  studio: Studio;
  draft: Montage;
  clipOptions: {value: string; label: string}[];
  onShow(startSec: number | null): void;
}

const where = (startSec: number | null, durationSec: number | null, verb: string) =>
  startSec === null || durationSec === null ? 'Lässt sich so nicht einsetzen.' : `Im fertigen Video ab ${clock(startSec)}, ${duration(durationSec)} lang ${verb}.`;

function Entry({title, summary, findings, onShow, onRemove, children}: {title: string; summary: string; findings: readonly MontageFinding[]; onShow: (() => void) | null; onRemove(): void; children: ReactNode}) {
  return (
    <li className="eintrag">
      <div className="eintrag-kopf">
        <strong>{title}</strong>
        <span className="zeile zeile-eng">
          <Button small disabled={onShow === null} onClick={() => onShow?.()}>
            Dorthin springen
          </Button>
          <button type="button" className="textknopf textknopf-rot" onClick={onRemove}>
            Entfernen
          </button>
        </span>
      </div>
      <p className="leise">{summary}</p>
      <Findings findings={findings} />
      <div className="raster">{children}</div>
    </li>
  );
}

function AudioTrack({studio, draft, clipOptions, onShow, track, report, file}: ItemProps & {track: MontageAudio; report: {startSec: number | null; durationSec: number | null; findings: MontageFinding[]} | undefined; file: MontageMaterialEntry | undefined}) {
  const change = (patch: Partial<MontageAudio>) => studio.changeMontage((montage) => ({...montage, audio: patchItem(montage.audio, track.id, patch)}));
  const commit = (patch: Partial<MontageAudio>) => Promise.resolve(change(patch) ? true : null);
  const fileSec = file?.durationSec ?? null;
  const name = `Tonspur ${track.file}`;
  return (
    <Entry
      title={track.file}
      summary={where(report?.startSec ?? null, report?.durationSec ?? null, 'zu hören')}
      findings={report?.findings ?? []}
      onShow={report?.startSec == null ? null : () => onShow(report.startSec)}
      onRemove={() => studio.changeMontage((montage) => ({...montage, audio: removeItem(montage.audio, track.id)}))}
    >
      <Field label="Beginnt an Ausschnitt" hint="Die Spur darf über das Ende dieses Ausschnitts hinaus und über Schnitte hinweg laufen.">
        <Select label={`${name}: Ausschnitt`} value={track.clip} onChange={(clip) => change({clip})} options={clipOptions} />
      </Field>
      <Field label="So lange nach dessen Anfang">
        <TimeInput label={`${name}: Abstand zum Anfang des Ausschnitts`} value={track.offsetSec} onCommit={(value) => commit({offsetSec: value})} />
      </Field>
      <Field label="Ab dieser Stelle der Datei">
        <TimeInput label={`${name}: Stelle der Datei`} value={track.fromSec} max={fileSec ?? undefined} onCommit={(value) => commit({fromSec: value})} />
      </Field>
      <Field label="Länge">
        <OptionalTime
          label={`${name}: Länge`}
          value={track.durationSec}
          unset="bis zum Ende der Datei"
          start={Math.max(0.5, Math.round(((fileSec ?? 5) - track.fromSec) * 100) / 100)}
          onChange={(value) => change({durationSec: value})}
        />
      </Field>
      <Field label="Lautstärke" hint="0 dB spielt die Datei, wie sie ist. Musik unter Sprache liegt meist bei −12 bis −20 dB.">
        <NumberInput label={`${name}: Lautstärke`} value={track.gainDb} min={MONTAGE_GAIN_DB.min} max={MONTAGE_GAIN_DB.max} step={1} unit="dB" onCommit={(value) => change({gainDb: value})} />
      </Field>
      <Field label="Einblenden und Ausblenden" hint="Sekunden am Anfang und am Ende der Spur.">
        <span className="zeile zeile-eng">
          <TimeInput label={`${name}: Einblenden`} value={track.fadeInSec} onCommit={(value) => commit({fadeInSec: value})} />
          <TimeInput label={`${name}: Ausblenden`} value={track.fadeOutSec} onCommit={(value) => commit({fadeOutSec: value})} />
        </span>
      </Field>
      <Field label="Notiz" wide>
        <TextInput label={`${name}: Notiz`} value={track.note} maxLength={200} onCommit={(value) => change({note: value})} />
      </Field>
      {draft.audio.length > 1 && <p className="feld-hinweis">Kennung in der Schnittliste: {track.id}</p>}
    </Entry>
  );
}

function ImageItem({studio, clipOptions, onShow, image, report}: ItemProps & {image: MontageImage; report: {startSec: number | null; durationSec: number | null; findings: MontageFinding[]} | undefined}) {
  const change = (patch: Partial<MontageImage>) => studio.changeMontage((montage) => ({...montage, images: patchItem(montage.images, image.id, patch)}));
  const commit = (patch: Partial<MontageImage>) => Promise.resolve(change(patch) ? true : null);
  const name = `Bild ${image.file}`;
  return (
    <Entry
      title={image.file}
      summary={where(report?.startSec ?? null, report?.durationSec ?? null, 'zu sehen')}
      findings={report?.findings ?? []}
      onShow={report?.startSec == null ? null : () => onShow(report.startSec)}
      onRemove={() => studio.changeMontage((montage) => ({...montage, images: removeItem(montage.images, image.id)}))}
    >
      <Field label="Hängt an Ausschnitt" hint="Das Bild verschwindet spätestens mit diesem Ausschnitt.">
        <Select label={`${name}: Ausschnitt`} value={image.clip} onChange={(clip) => change({clip})} options={clipOptions} />
      </Field>
      <Field label="So lange nach dessen Anfang">
        <TimeInput label={`${name}: Abstand zum Anfang des Ausschnitts`} value={image.offsetSec} onCommit={(value) => commit({offsetSec: value})} />
      </Field>
      <Field label="Dauer">
        <OptionalTime label={`${name}: Dauer`} value={image.durationSec} unset="bis zum Ende des Ausschnitts" start={1} onChange={(value) => change({durationSec: value})} />
      </Field>
      <Field label="Breite" hint={`Das fertige Bild ist ${OUTPUT_FORMAT.width} Pixel breit. Die Höhe folgt aus der Datei.`}>
        <NumberInput label={`${name}: Breite`} value={image.width} min={20} max={4000} step={10} unit="px" onCommit={(value) => change({width: value})} />
      </Field>
      <Field label="Bildmitte" hint={`Von links und von oben. Die Mitte des Videos liegt bei ${OUTPUT_FORMAT.width / 2} und ${OUTPUT_FORMAT.height / 2}.`}>
        <span className="zeile zeile-eng">
          <NumberInput label={`${name}: Mitte von links`} value={image.centerX} min={-4000} max={5000} step={10} unit="px" onCommit={(value) => change({centerX: value})} />
          <NumberInput label={`${name}: Mitte von oben`} value={image.centerY} min={-4000} max={6000} step={10} unit="px" onCommit={(value) => change({centerY: value})} />
        </span>
      </Field>
      <Field label="Auftritt">
        <Select
          label={`${name}: Auftritt`}
          value={image.motion}
          onChange={(motion) => change({motion, ...(motion === 'keine' ? {motionSec: undefined} : {})})}
          options={MONTAGE_IMAGE_MOTIONS.map((motion) => ({value: motion, label: MOTION_LABELS[motion]}))}
        />
      </Field>
      <Field label="Weißer Rand">
        <NumberInput label={`${name}: Rand`} value={image.borderPx} min={0} max={60} step={1} unit="px" onCommit={(value) => change({borderPx: value})} />
      </Field>
      <Field label="Zoom">
        <Toggle checked={image.withZoom} onChange={(withZoom) => change({withZoom})}>
          Macht Zoomfahrt und Zoom-Schlag des Ausschnitts mit
        </Toggle>
      </Field>
      <Field label="Notiz" wide>
        <TextInput label={`${name}: Notiz`} value={image.note} maxLength={200} onCommit={(value) => change({note: value})} />
      </Field>
    </Entry>
  );
}

export function MontageMaterialSection({studio, bundle, draft, monitor}: {studio: Studio; bundle: MontageBundle; draft: Montage; monitor: MontageMonitorState}) {
  const [upload, setUpload] = useState<{name: string; percent: number} | null>(null);
  const [dragging, setDragging] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const slug = bundle.montage.id;
  const check = monitor.preview?.check ?? null;
  const names = new Map(studio.projects.map((project) => [project.id, project.name]));
  const clipOptions = draft.clips.map((clip, position) => ({value: clip.id, label: `${position + 1} · ${names.get(clip.project) ?? clip.project}${clip.note === '' ? '' : ` · ${clip.note.slice(0, 40)}`}`}));
  const files = new Map(bundle.material.map((entry) => [entry.file, entry]));

  /** Der Ausschnitt, der gerade in der Vorschau läuft. Dorthin kommt, was neu eingesetzt wird. */
  const clipAtPlayhead = (): string | null => {
    const frame = monitor.control.playhead.frame();
    const reports = check?.clips ?? [];
    const playing = reports.find((clip) => clip.fromFrame !== null && clip.durationInFrames !== null && frame >= clip.fromFrame && frame < clip.fromFrame + clip.durationInFrames);
    return playing?.id ?? draft.clips[0]?.id ?? null;
  };

  const send = async (list: FileList | null) => {
    setRefused(null);
    for (const file of Array.from(list ?? [])) {
      if (materialKind(file.name) === null) {
        setRefused(`„${file.name}“ ist weder Ton noch Bild, wie das Studio es annimmt. Möglich sind: ${EXTENSIONS.join(', ')}`);
        continue;
      }
      setUpload({name: file.name, percent: 0});
      const response = await studio.applyMontage(() => api.uploadMaterial(slug, file, (percent) => setUpload({name: file.name, percent})));
      setUpload(null);
      if (response === null) return;
      studio.say(
        'ok',
        response.file === file.name
          ? response.copied
            ? `${response.file} liegt jetzt im Material der Montage.`
            : `${response.file} lag schon im Material der Montage. Es wurde nichts ersetzt.`
          : `Unter dem Namen ${file.name} liegt schon eine andere Datei, sie bleibt erhalten. Die neue Datei heißt ${response.file}.`,
      );
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void send(event.dataTransfer.files);
  };

  const place = (entry: MontageMaterialEntry) => {
    const clip = clipAtPlayhead();
    if (clip === null) return;
    studio.changeMontage((montage) => (entry.kind === 'ton' ? addAudioTrack(montage, entry.file, clip) : addImage(montage, entry.file, clip, entry.picture)));
  };
  const show = (startSec: number | null) => {
    if (startSec !== null) monitor.control.seekSec(startSec, {play: true});
  };
  const itemProps = {studio, draft, clipOptions, onShow: show};
  const usable = (entry: MontageMaterialEntry) => (entry.kind === 'ton' ? entry.durationSec !== null : entry.picture !== null);

  return (
    <>
      <section className="block">
        <h2>Ton und Bilder</h2>
        <p className="vorspann">
          Musik, Geräusche und Bilder liegen als Kopie im Materialordner dieser Montage. Deine Datei bleibt, wo sie ist, und im Materialordner wird nie eine vorhandene Datei ersetzt. Das Studio
          erzeugt selbst keine Musik und keine Bilder und lädt nichts aus dem Netz.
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
          <p>Ton- oder Bilddateien hierher ziehen</p>
          <Button onClick={() => picker.current?.click()} disabled={upload !== null}>
            Dateien auswählen
          </Button>
          {upload !== null && (
            <span className="zeile-hinweis" role="status">
              {upload.name} wird kopiert … {Math.round(upload.percent)} %
            </span>
          )}
          <input
            ref={picker}
            type="file"
            hidden
            multiple
            accept={EXTENSIONS.join(',')}
            onChange={(event) => {
              void send(event.target.files);
              event.target.value = '';
            }}
          />
        </div>
        {refused !== null && <Banner kind="fehler">{refused}</Banner>}

        <h3>Im Material</h3>
        {bundle.material.length === 0 ? (
          <p className="leer">Noch keine Datei.</p>
        ) : (
          <ul className="material">
            {bundle.material.map((entry) => (
              <li key={entry.file} className="material-datei">
                {entry.kind === 'bild' && entry.picture !== null ? <img className="material-bild" src={entry.url} alt="" /> : <span className="material-bild material-ton" aria-hidden="true" />}
                <div className="material-angaben">
                  <strong>{entry.file}</strong>
                  <span className="leise">{describe(entry)}</span>
                  {entry.kind === 'ton' && entry.durationSec !== null && <audio className="material-hoeren" src={entry.url} controls preload="none" />}
                </div>
                <Button small disabled={draft.clips.length === 0 || !usable(entry)} onClick={() => place(entry)}>
                  {entry.kind === 'ton' ? 'Als Tonspur einsetzen' : 'Als Bild einsetzen'}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {bundle.material.length > 0 && (
          <p className="feld-hinweis">
            {draft.clips.length === 0
              ? 'Einsetzen lässt sich etwas, sobald die Schnittliste einen Ausschnitt hat.'
              : 'Eingesetzt wird am Anfang des Ausschnitts, der gerade in der Vorschau läuft. Ausschnitt, Stelle und Lautstärke lassen sich danach ändern.'}
          </p>
        )}
      </section>

      <section className="block">
        <h2>Tonspuren</h2>
        <p className="vorspann">
          Musik und Geräusche über dem Originalton. Wie laut der Originalton eines Ausschnitts ist, stellst du im Bereich Schnittliste am Ausschnitt ein. Die Vorschau spielt alles mit, die
          Lautheit des Ganzen gleicht erst der Export an.
        </p>
        {draft.audio.length === 0 ? (
          <p className="leer">Keine Tonspur. Zu hören ist der Originalton der Ausschnitte.</p>
        ) : (
          <ul className="eintraege">
            {draft.audio.map((track) => (
              <AudioTrack key={track.id} {...itemProps} track={track} report={check?.audio.find((entry) => entry.id === track.id)} file={files.get(track.file)} />
            ))}
          </ul>
        )}
      </section>

      <section className="block">
        <h2>Bilder</h2>
        <p className="vorspann">Bilder liegen über dem Video und unter den Untertiteln. Jedes hängt an einem Ausschnitt und verschwindet spätestens mit ihm.</p>
        {draft.images.length === 0 ? (
          <p className="leer">Kein Bild über dem Video.</p>
        ) : (
          <ul className="eintraege">
            {draft.images.map((image) => (
              <ImageItem key={image.id} {...itemProps} image={image} report={check?.images.find((entry) => entry.id === image.id)} />
            ))}
          </ul>
        )}
        <p className="leise">
          {counted(draft.audio.length, 'Tonspur', 'Tonspuren')} und {counted(draft.images.length, 'Bild', 'Bilder')} in der Schnittliste
          {check?.timeline == null ? '' : `, das Video ist ${duration(check.timeline.durationInFrames / FPS)} lang`}.
        </p>
      </section>
    </>
  );
}
