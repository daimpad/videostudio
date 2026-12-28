import {useEffect, useRef, useState, type ReactNode} from 'react';
import type {LibraryEpisode} from '../../shared/library';
import {currentCheck, type EditChoices, type SceneEdit, type TextField} from '../../shared/libraryEdit';
import {
  carriersFor,
  changedPause,
  COVER_LEFT,
  coverScenes,
  cueWord,
  fieldLabel,
  isSilent,
  musicMode,
  pauseText,
  soundsFor,
  textProblem,
  withEffectField,
  withMotif,
  withMusicMode,
  withSilence,
  wordText,
  type Cue,
} from './editing';
import {MotifPicker} from './MotifPicker';
import {ScenePicture, sceneName} from './parts';
import type {Editor} from './useEditor';

/** Was sich an der Szene ändern lässt. Gezeigt wird nur, was es in ihr gibt. */

function Section({title, children}: {title: string; children: ReactNode}) {
  return (
    <section className="feldsatz">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** Ein Textfeld, das beim Verlassen oder mit der Eingabetaste speichert. Escape stellt den alten Text wieder her. */
function TextInput({label, value, onSave}: {label: string; value: string; onSave: (text: string) => Promise<boolean>}) {
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);
  useEffect(() => setDraft(value), [value]);
  const problem = draft === value ? null : textProblem(draft);
  return (
    <label className="feld-b">
      {label}
      <input
        value={draft}
        maxLength={120}
        aria-invalid={problem !== null}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') cancelled.current = true;
          if (event.key === 'Escape' || event.key === 'Enter') event.currentTarget.blur();
        }}
        onBlur={() => {
          if (cancelled.current) setDraft(value);
          else if (draft !== value && problem === null) void onSave(draft.trim()).then((saved) => saved || setDraft(value));
          cancelled.current = false;
        }}
      />
      {problem !== null && <span className="klein">{problem}</span>}
    </label>
  );
}

function Choice<T extends string>({label, options, value, onPick}: {label: string; options: readonly (readonly [T, string])[]; value: string; onPick: (value: T) => void}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="gruppe voll">
        {options.map(([key, name]) => (
          <button type="button" key={key} aria-pressed={key === value} onClick={() => key !== value && onPick(key)}>
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Select({label, value, options, onPick}: {label: string; value: string; options: readonly (readonly [string, string])[]; onPick: (value: string) => void}) {
  return (
    <label className="feld-b">
      {label}
      <select value={value} onChange={(event) => onPick(event.target.value)}>
        {options.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Pause in Schritten. Mehrere Klicks hintereinander werden als eine Änderung gespeichert. */
function Pause({frames, onSave}: {frames: number; onSave: (frames: number) => Promise<boolean>}) {
  const [draft, setDraft] = useState(frames);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setDraft(frames), [frames]);
  const step = (by: number) => {
    const next = changedPause(draft, by);
    setDraft(next);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (next !== frames) void onSave(next).then((saved) => saved || setDraft(frames));
    }, 700);
  };
  return (
    <span className="zahl-b">
      <button type="button" onClick={() => step(-1)} disabled={draft === 0} aria-label="Kürzere Pause">
        −
      </button>
      <span className="mono" role="status">
        {pauseText(draft)}
      </span>
      <button type="button" onClick={() => step(1)} disabled={draft >= 150} aria-label="Längere Pause">
        +
      </button>
    </span>
  );
}

const MOODS: Record<string, string> = {tag: 'Tag', abend: 'Abend', regen: 'Regen', nacht: 'Nacht', schnee: 'Schnee', nebel: 'Nebel', dunkel: 'Licht aus'};
const SHOTS: Record<string, string> = {totale: 'Totale', gruppe: 'Gruppe', naeher: 'Näher', halbtotale: 'Halbtotale', halbnah: 'Halbnah', detail: 'Detail'};
const MUSIC = [['', 'Wie berechnet'], ['fern', 'Leiser'], ['still', 'Schweigt']] as const;

export function EditPanel({editor, episode, sceneId, title}: {editor: Editor; episode: LibraryEpisode; sceneId: string; title: string}) {
  const {edit, scene, choices, cue, setCue, change} = editor;
  const [picking, setPicking] = useState(false);
  const [showTone, setShowTone] = useState(false);
  const [showMoves, setShowMoves] = useState(false);

  if (edit === null || choices === null || scene === null) {
    return editor.problem === null ? <p>Die Szene wird gelesen …</p> : <p className="befund">{editor.problem}</p>;
  }
  if (!scene.gezeichnet && scene.tafel === null) return <p>Diese Szene ist noch nicht gezeichnet. Hier gibt es noch nichts zu ändern.</p>;

  const check = currentCheck(edit, sceneId);
  const saveText = (field: TextField, name: string) => (text: string) => change(`Text in „${name}“ geändert`, {texte: {[field.pfad]: text}});

  const motif = scene.gezeichnet && scene.tafel === null && <MotifSection scene={scene} choices={choices} editor={editor} onPick={() => setPicking(true)} />;

  return (
    <div className="aendern">
      {scene.effekt !== null && motif}
      {editor.problem !== null && <p className="befund">Das Bild ließ sich nicht zeichnen: {editor.problem}</p>}
      {check !== null && check.fehler.length > 0 && (
        <div className="befund" role="status">
          <strong>So wird die Szene nicht gerendert</strong>
          {check.fehler.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      {scene.einblendungen.length > 0 && (
        <Section title="Text im Bild">
          {scene.einblendungen.map((overlay) => {
            const chosen = cue?.kind === 'einblendung' && cue.nr === overlay.nr;
            if (!chosen) {
              return (
                <button type="button" key={overlay.nr} className="zeile-w" onClick={() => setCue({kind: 'einblendung', nr: overlay.nr, end: 'wort'})}>
                  {overlay.name}
                </button>
              );
            }
            const last = overlay.geht === null;
            return (
              <div key={overlay.nr} className="gewaehlt">
                {overlay.texte.map((field) => (
                  <TextInput key={field.pfad} label={fieldLabel(field.pfad)} value={field.text} onSave={saveText(field, overlay.name)} />
                ))}
                <div className="gruppe voll">
                  <button type="button" aria-pressed={cue.end === 'wort'} onClick={() => setCue({...cue, end: 'wort'})}>
                    Erscheint
                  </button>
                  <button type="button" aria-pressed={cue.end === 'geht'} onClick={() => setCue({...cue, end: 'geht'})}>
                    Verschwindet
                  </button>
                </div>
                <p className="klein">
                  {cue.end === 'wort' ? 'Das Wort wählen Sie im gesprochenen Text unter dem Bild.' : last ? 'Bleibt bis zum Ende der Szene. Ein Klick auf ein Wort im Text lässt die Einblendung dort verschwinden.' : `Verschwindet beim Wort „${wordText(scene, overlay.geht)}“.`}
                  {overlay.ort !== null && ' Im Bild lässt sie sich ziehen.'}
                </p>
                <div className="reihe">
                  {!last && (
                    <button type="button" className="text" onClick={() => void change(`„${overlay.name}“ bleibt stehen`, {geht: {[overlay.nr]: null}})}>
                      Bis zum Ende stehen lassen
                    </button>
                  )}
                  <button type="button" className="text" onClick={() => void change(`„${overlay.name}“ entfernt`, {ohne: [overlay.nr]}).then((saved) => saved && setCue(null))}>
                    Entfernen
                  </button>
                </div>
              </div>
            );
          })}
          <p className="klein">Was zwischen *Sternchen* steht, wird grün unterlegt.</p>
        </Section>
      )}
      {scene.effekt === null && motif}
      {scene.blasen.length > 0 && (
        <Section title="Sprechblasen">
          {scene.blasen.map((field) => (
            <TextInput key={field.pfad} label={fieldLabel(field.pfad)} value={field.text} onSave={saveText(field, fieldLabel(field.pfad))} />
          ))}
        </Section>
      )}
      {scene.tafel !== null && (
        <Section title="Text der Tafel">
          {scene.tafel.map((line, index) => (
            <TextInput key={index} label={`Zeile ${index + 1}`} value={line} onSave={(text) => change('Text der Tafel geändert', {tafel: scene.tafel!.map((old, at) => (at === index ? text : old))})} />
          ))}
          <p className="klein">Was zwischen *Sternchen* steht, wird grün unterlegt.</p>
        </Section>
      )}
      {episode.scenes.find((entry) => entry.id === sceneId)?.card === 'titel' && <CoverSection editor={editor} episode={episode} title={title} />}
      {(scene.kamera.length > 0 || scene.stimmung !== null || scene.mienen.length > 0) && (
        <Section title="Bild">
          {scene.kamera.map((shot) => (
            <Select
              key={shot.nr}
              label={shot.wort === null ? 'Kamera' : `Kamera ab „${wordText(scene, shot.wort)}“`}
              value={shot.stufe}
              options={Object.entries(choices.stufen).map(([id, shows]) => [id, `${SHOTS[id] ?? id}: ${shows}`])}
              onPick={(stufe) => void change('Kamera geändert', {kamera: {[shot.nr]: stufe}})}
            />
          ))}
          {scene.stimmung !== null && (
            <Select label="Tageszeit und Wetter" value={scene.stimmung} options={scene.stimmungen.map((id) => [id, MOODS[id] ?? id])} onPick={(stimmung) => void change('Tageszeit geändert', {stimmung})} />
          )}
          {scene.mienen.map((face) => (
            <Select
              key={face.pfad}
              label={`Miene, ${face.wer}${face.wort === null ? '' : ` ab „${wordText(scene, face.wort)}“`}`}
              value={face.ausdruck}
              options={[...(choices.ausdruecke[face.ausdruck] === undefined ? [[face.ausdruck, face.ausdruck] as const] : []), ...Object.entries(choices.ausdruecke)]}
              onPick={(name) => void change('Miene geändert', {ausdruck: {[face.pfad]: name}})}
            />
          ))}
        </Section>
      )}
      {scene.stichworte.length > 0 && (
        <details open={showMoves} onToggle={(event) => setShowMoves(event.currentTarget.open)}>
          <summary>Wann sich etwas bewegt</summary>
          <div className="feldsatz">
            {scene.stichworte.map((entry) => {
              const own: Cue = {kind: 'bewegung', path: entry.pfad};
              return (
                <button type="button" key={entry.pfad} className="zeile-w" aria-pressed={cue?.kind === 'bewegung' && cue.path === entry.pfad} onClick={() => setCue(own)}>
                  {entry.name.replaceAll('-', ' ')}
                  <span className="klein">„{wordText(scene, cueWord(scene, own))}“</span>
                </button>
              );
            })}
            <p className="klein">Eine Bewegung wählen, dann das Wort im Text unter dem Bild.</p>
          </div>
        </details>
      )}
      {scene.gezeichnet && (
        <details open={showTone} onToggle={(event) => setShowTone(event.currentTarget.open)}>
          <summary>Ton und Pausen</summary>
          <div className="feldsatz">
            <Choice label="Musik" options={MUSIC} value={musicMode(scene.musik)} onPick={(mode) => void change('Musik geändert', {musik: withMusicMode(scene.musik, mode)})} />
            {musicMode(scene.musik) === 'eigen' && <p className="klein">Für diese Szene ist die Musik eigens gesetzt ({scene.musik}). Eine Wahl hier ersetzt das.</p>}
            {scene.saetze.map((sentence, index) => (
              <div className="satz-b" key={index}>
                <p className="klein">{sentence.text}</p>
                {musicMode(scene.musik) !== 'still' && (
                  <label className="haken">
                    <input
                      type="checkbox"
                      checked={isSilent(scene.musik, index)}
                      onChange={(event) => void change('Musik geändert', {musik: withSilence(scene.musik, index, event.target.checked)})}
                    />
                    Musik schweigt bei diesem Satz
                  </label>
                )}
                {index < scene.saetze.length - 1 && (
                  <div className="reihe zwischen">
                    Pause danach
                    <Pause frames={sentence.pause} onSave={(frames) => change('Pause geändert', {pausen: {[index]: frames}})} />
                  </div>
                )}
              </div>
            ))}
            {scene.effekt !== null &&
              (['klang', 'geraeusch'] as const).map((field) => {
                const own = choices.motive.find((motif) => motif.id === scene.effekt!.art)?.[field] ?? null;
                const now = scene.effekt![field];
                const sounds = soundsFor(choices, field);
                const name = sounds.find((sound) => sound.id === own)?.name;
                return (
                  <Select
                    key={field}
                    label={field === 'klang' ? 'Klang zum Motiv' : 'Geräusch zum Motiv'}
                    value={now === true ? '*' : typeof now === 'string' ? now : ''}
                    options={[['', 'Kein Ton'], ...(own === null ? [] : [['*', `Passend zum Motiv${name === undefined ? '' : `: ${name}`}`] as const]), ...sounds.map((sound) => [sound.id, `${sound.zweck}: ${sound.name}`] as const)]}
                    onPick={(value) => void change(field === 'klang' ? 'Klang geändert' : 'Geräusch geändert', {effekt: withEffectField(scene.effekt!, field, value === '' ? undefined : value === '*' ? true : value)})}
                  />
                );
              })}
            <p className="klein">Zu hören ist das erst im gerenderten Film.</p>
          </div>
        </details>
      )}
      {picking && (
        <MotifPicker
          scene={scene}
          motifs={choices.motive}
          onClose={() => setPicking(false)}
          onPick={(motif) => {
            setPicking(false);
            if (motif.id === scene.effekt?.art) return;
            void change(`Motiv „${motif.name}“ gewählt`, {effekt: withMotif(scene, motif)}).then((saved) => saved && setCue({kind: 'motiv'}));
          }}
        />
      )}
    </div>
  );
}

function MotifSection({scene, choices, editor, onPick}: {scene: SceneEdit; choices: EditChoices; editor: Editor; onPick: () => void}) {
  const {cue, setCue, change} = editor;
  const effect = scene.effekt;
  if (effect === null) {
    return (
      <Section title="Motiv">
        <button type="button" onClick={onPick}>
          Motiv hinzufügen
        </button>
      </Section>
    );
  }
  const motif = choices.motive.find((entry) => entry.id === effect.art) ?? null;
  const carriers = motif === null ? [] : carriersFor(scene, motif);
  return (
    <Section title="Motiv">
      <p>
        <strong>{motif?.name ?? effect.art}</strong>
        {motif !== null && (
          <>
            <br />
            <span className="klein">{motif.zweck}</span>
          </>
        )}
      </p>
      <button type="button" onClick={onPick}>
        Anderes Motiv wählen
      </button>
      {motif !== null && !motif.mehrere && carriers.length > 1 && (
        <Select label="Setzt an bei" value={String(effect.motiv ?? '')} options={carriers.map((carrier) => [carrier.id, carrier.name])} onPick={(id) => void change('Platz des Motivs geändert', {effekt: withEffectField(effect, 'motiv', id)})} />
      )}
      <div className="reihe">
        <button type="button" className="text" aria-pressed={cue?.kind === 'motiv'} onClick={() => setCue({kind: 'motiv'})}>
          Beginn wählen
        </button>
        {scene.buehne && (
          <button type="button" className="text" onClick={() => void change('Motiv entfernt', {effekt: null}).then((saved) => saved && setCue(null))}>
            Motiv entfernen
          </button>
        )}
      </div>
    </Section>
  );
}

/** Das Vorschaubild steht in der Übersicht der Webseite. Es zeigt das Motiv einer Szene, rechts neben dem Titel. */
function CoverSection({editor, episode, title}: {editor: Editor; episode: LibraryEpisode; title: string}) {
  const {edit, choices, change} = editor;
  if (edit === null || edit.cover === null || choices === null) return null;
  const {cover} = edit;
  const ids = coverScenes(edit);
  const scenes = episode.scenes.filter((scene) => ids.includes(scene.id));
  const current = scenes.find((scene) => edit.scenes[scene.id].effekt?.art === cover.motiv);
  return (
    <Section title="Vorschaubild der Folge">
      <p className="klein">Es zeigt „{choices.motive.find((motif) => motif.id === cover.motiv)?.name ?? cover.motiv}“. Der Rahmen markiert den Ausschnitt, der neben dem Titel steht.</p>
      {current !== undefined && (
        <ScenePicture scene={current} title={title}>
          <span className="bildausschnitt" style={{left: `${(cover.ausschnitt[0] / 1920) * 100}%`, width: `${(cover.ausschnitt[2] / 1920) * 100}%`}} aria-hidden="true" />
        </ScenePicture>
      )}
      <Choice
        label="Ausschnitt"
        options={COVER_LEFT.map(([name]) => [name, name[0].toUpperCase() + name.slice(1)] as const)}
        value={COVER_LEFT.find(([, left]) => left === cover.ausschnitt[0])?.[0] ?? ''}
        onPick={(name) => void change('Ausschnitt des Vorschaubilds geändert', {vorschaubild: {links: COVER_LEFT.find(([key]) => key === name)![1]}})}
      />
      <Select
        label="Motiv aus Szene"
        value={current?.id ?? ''}
        options={[...(current === undefined ? [['', 'Aus keiner Szene dieser Folge'] as const] : []), ...scenes.map((scene) => [scene.id, `${scene.id}: ${sceneName(scene)}`] as const)]}
        onPick={(szene) => szene !== '' && void change('Vorschaubild gewählt', {vorschaubild: {szene}})}
      />
    </Section>
  );
}
