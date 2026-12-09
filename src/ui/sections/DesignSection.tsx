import {useEffect, useRef, useState} from 'react';
import type {AssetList, ProjectBundle} from '../../shared/api';
import {activeCaptionPreset, applyCaptionPreset, CAPTION_PRESETS} from '../../shared/captionPresets';
import {resolveDesign, type Corner} from '../../shared/design';
import type {Edit} from '../../shared/edit';
import {api} from '../api';
import {Banner, Button, ColorInput, Field, NumberInput, Segmented, Select, Slider, Toggle} from '../controls';
import {percent} from '../format';
import type {Studio} from '../useStudio';
import {countOverrides, useDesignEditor, type DesignEditor} from './designEditor';
import {FramingPanel, LowerThirdList, TextOverlayList} from './DesignLists';

/**
 * Bereich 4: die Gestaltung dieses Videos. Jede Einstellung wirkt sofort in der Vorschau.
 * Gespeichert wird sie als Abweichung dieses Videos von der Vorgabe (config/design.json).
 */

type Tab = 'ausschnitt' | 'untertitel' | 'farben' | 'logo' | 'bauchbinden' | 'texte';

const TABS: {value: Tab; label: string}[] = [
  {value: 'ausschnitt', label: 'Bildausschnitt'},
  {value: 'untertitel', label: 'Untertitel'},
  {value: 'farben', label: 'Farben'},
  {value: 'logo', label: 'Logo'},
  {value: 'bauchbinden', label: 'Bauchbinden'},
  {value: 'texte', label: 'Texte'},
];

const CORNERS: {value: Corner; label: string}[] = [
  {value: 'top-left', label: 'oben links'},
  {value: 'top-right', label: 'oben rechts'},
  {value: 'bottom-left', label: 'unten links'},
  {value: 'bottom-right', label: 'unten rechts'},
];

const WEIGHTS = [
  {value: '400', label: 'normal'},
  {value: '500', label: 'kräftig'},
  {value: '600', label: 'halbfett'},
  {value: '700', label: 'fett'},
  {value: '800', label: 'extrafett'},
  {value: '900', label: 'schwarz'},
];

const pixels = (value: number) => `${Math.round(value)} px`;
const fromTop = (value: number) => `${percent(value)} von oben`;

interface PanelProps {
  editor: DesignEditor;
  bundle: ProjectBundle;
  edit: Edit;
  studio: Studio;
  assets: AssetList;
}

function FontSelect({editor, path, fonts, label}: {editor: DesignEditor; path: readonly string[]; fonts: string[]; label: string}) {
  const value = String(path.reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], editor.design));
  const names = fonts.includes(value) ? fonts : [value, ...fonts];
  return <Select label={label} value={value} onChange={(family) => editor.set(path, family)} options={names.map((name) => ({value: name, label: name}))} />;
}

function WeightSelect({editor, path, label}: {editor: DesignEditor; path: readonly string[]; label: string}) {
  const value = String(path.reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], editor.design));
  const options = WEIGHTS.some((weight) => weight.value === value) ? WEIGHTS : [{value, label: value}, ...WEIGHTS];
  return <Select label={label} value={value} onChange={(weight) => editor.set(path, Number(weight))} options={options} />;
}

function CaptionPanel({editor, edit, studio, assets, bundle}: PanelProps) {
  const {design, set, field} = editor;
  const captions = design.captions;
  const preset = activeCaptionPreset(design);
  return (
    <>
      <Toggle checked={edit.captions.enabled} onChange={(enabled) => studio.changeEdit((current) => ({...current, captions: {enabled}}))}>
        Untertitel einblenden
      </Toggle>
      {bundle.transcript === null && <Banner kind="ruhig">Untertitel entstehen aus dem Transkript. Zu sehen sind sie erst nach der Analyse.</Banner>}

      <h3>Stil</h3>
      <div className="stile" role="group" aria-label="Untertitelstil">
        {CAPTION_PRESETS.map((candidate) => (
          <button
            key={candidate.id}
            type="button"
            className={`stil${candidate.id === preset ? ' stil-aktiv' : ''}`}
            aria-pressed={candidate.id === preset}
            onClick={() => studio.changeEdit((current) => ({...current, designOverrides: applyCaptionPreset(current.designOverrides, editor.base, candidate.id)}))}
          >
            <span className="stil-name">{candidate.label}</span>
            <span className="stil-text">{candidate.description}</span>
          </button>
        ))}
      </div>
      {preset === null && <p className="feld-hinweis">Gerade gilt eine eigene Mischung. Ein Stil setzt Hervorhebung, Bewegung, Schriftstärke, Kontur und Schatten auf einmal.</p>}

      <h3>Schrift und Lage</h3>
      <div className="raster">
        <Field label="Schriftart" {...field(['captions', 'fontFamily'])}>
          <FontSelect editor={editor} path={['captions', 'fontFamily']} fonts={assets.fonts} label="Schriftart der Untertitel" />
        </Field>
        <Field label="Schriftstärke" {...field(['captions', 'fontWeight'])}>
          <WeightSelect editor={editor} path={['captions', 'fontWeight']} label="Schriftstärke der Untertitel" />
        </Field>
        <Field label="Schriftgröße" {...field(['captions', 'fontSize'])} wide>
          <Slider label="Schriftgröße der Untertitel" min={36} max={130} step={1} value={captions.fontSize} format={pixels} onChange={(value) => set(['captions', 'fontSize'], value)} />
        </Field>
        <Field label="Lage im Bild" {...field(['captions', 'positionY'])} wide>
          <Slider label="Lage der Untertitel" min={0.1} max={0.9} step={0.01} value={captions.positionY} format={fromTop} onChange={(value) => set(['captions', 'positionY'], value)} />
        </Field>
        <Field label="Zeilen" {...field(['captions', 'maxLines'])}>
          <NumberInput label="Höchstzahl der Zeilen" min={1} max={3} value={captions.maxLines} onCommit={(value) => set(['captions', 'maxLines'], Math.round(value))} />
        </Field>
        <Field label="Zeichen je Zeile" {...field(['captions', 'maxCharsPerLine'])}>
          <NumberInput label="Zeichen je Zeile" min={6} max={60} value={captions.maxCharsPerLine} onCommit={(value) => set(['captions', 'maxCharsPerLine'], Math.round(value))} />
        </Field>
      </div>

      <h3>Wirkung</h3>
      <div className="raster">
        <Field label="Gesprochenes Wort" {...field(['captions', 'highlight'])}>
          <Select
            label="Hervorhebung des gesprochenen Worts"
            value={captions.highlight}
            onChange={(value) => set(['captions', 'highlight'], value)}
            options={[
              {value: 'color', label: 'in Akzentfarbe'},
              {value: 'box', label: 'auf Akzentfläche'},
              {value: 'none', label: 'nicht hervorheben'},
            ]}
          />
        </Field>
        <Field label="Bewegung" {...field(['captions', 'animation'])}>
          <Select
            label="Bewegung der Untertitel"
            value={captions.animation}
            onChange={(value) => set(['captions', 'animation'], value)}
            options={[
              {value: 'pop', label: 'springt kurz auf'},
              {value: 'fade', label: 'blendet weich ein'},
              {value: 'none', label: 'keine'},
            ]}
          />
        </Field>
        <Field label="Kontur" {...field(['captions', 'outlineWidth'])} wide>
          <Slider label="Breite der Kontur" min={0} max={12} step={1} value={captions.outlineWidth} format={pixels} onChange={(value) => set(['captions', 'outlineWidth'], value)} />
        </Field>
        <Field label="Schreibweise" {...field(['captions', 'uppercase'])}>
          <Toggle checked={captions.uppercase} onChange={(value) => set(['captions', 'uppercase'], value)}>
            Großbuchstaben
          </Toggle>
        </Field>
        <Field label="Schatten" {...field(['captions', 'shadow'])}>
          <Toggle checked={captions.shadow} onChange={(value) => set(['captions', 'shadow'], value)}>
            Schatten hinter der Schrift
          </Toggle>
        </Field>
      </div>
    </>
  );
}

const COLORS: {key: keyof ProjectBundle['design']['colors']; label: string; hint: string}[] = [
  {key: 'text', label: 'Schrift der Untertitel', hint: 'Auch helle Schrift direkt auf dem Video.'},
  {key: 'accent', label: 'Akzent', hint: 'Das gesprochene Wort und der Balken der Bauchbinde.'},
  {key: 'accentText', label: 'Schrift auf Akzent', hint: 'Zum Beispiel das Wort im Kasten.'},
  {key: 'panel', label: 'Fläche', hint: 'Hintergrund von Bauchbinde und Texteinblendung.'},
  {key: 'panelText', label: 'Schrift auf der Fläche', hint: 'Text der Bauchbinde und der Einblendungen.'},
  {key: 'outline', label: 'Kontur und Schatten', hint: 'Rand um die Buchstaben der Untertitel.'},
];

function ColorPanel({editor}: PanelProps) {
  return (
    <div className="raster">
      {COLORS.map((color) => (
        <Field key={color.key} label={color.label} hint={color.hint} {...editor.field(['colors', color.key])}>
          <ColorInput label={color.label} value={editor.design.colors[color.key]} onCommit={(value) => editor.set(['colors', color.key], value)} />
        </Field>
      ))}
    </div>
  );
}

function LogoPanel({editor, edit, studio, assets, onAssets}: PanelProps & {onAssets: (logos: string[]) => void}) {
  const {design, set, field} = editor;
  const picker = useRef<HTMLInputElement>(null);
  const logo = design.logo;
  const files = logo.file !== null && !assets.logos.includes(logo.file) ? [logo.file, ...assets.logos] : assets.logos;
  const upload = async (file: File | undefined) => {
    if (!file) return;
    const uploaded = await studio.attempt(() => api.uploadLogo(file));
    if (uploaded === null) return;
    onAssets(uploaded.logos);
    set(['logo', 'file'], uploaded.file);
  };
  return (
    <>
      <Toggle checked={edit.logo.enabled} onChange={(enabled) => studio.changeEdit((current) => ({...current, logo: {enabled}}))}>
        Logo einblenden
      </Toggle>
      <div className="raster">
        <Field label="Datei" hint="Logos liegen im Ordner assets/logos. PNG mit durchsichtigem Hintergrund oder SVG eignen sich am besten." {...field(['logo', 'file'])} wide>
          <div className="zeile zeile-eng">
            <Select
              label="Logo-Datei"
              value={logo.file ?? ''}
              onChange={(file) => set(['logo', 'file'], file === '' ? null : file)}
              options={[{value: '', label: 'kein Logo'}, ...files.map((file) => ({value: file, label: file}))]}
            />
            <Button small onClick={() => picker.current?.click()}>
              Logo hinzufügen
            </Button>
            <input
              ref={picker}
              type="file"
              hidden
              accept=".png,.svg,.jpg,.jpeg,.webp"
              onChange={(event) => {
                void upload(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
          </div>
        </Field>
        <Field label="Ecke" {...field(['logo', 'position'])}>
          <Select label="Ecke des Logos" value={logo.position} onChange={(value) => set(['logo', 'position'], value)} options={CORNERS} />
        </Field>
        <Field label="Einblenden" {...field(['logo', 'animation'])}>
          <Select
            label="Einblenden des Logos"
            value={logo.animation}
            onChange={(value) => set(['logo', 'animation'], value)}
            options={[
              {value: 'fade', label: 'weich am Anfang'},
              {value: 'none', label: 'sofort da'},
            ]}
          />
        </Field>
        <Field label="Breite" {...field(['logo', 'width'])} wide>
          <Slider label="Breite des Logos" min={60} max={500} step={2} value={logo.width} format={pixels} onChange={(value) => set(['logo', 'width'], value)} />
        </Field>
        <Field label="Deckkraft" {...field(['logo', 'opacity'])} wide>
          <Slider label="Deckkraft des Logos" min={0.1} max={1} step={0.01} value={logo.opacity} format={percent} onChange={(value) => set(['logo', 'opacity'], value)} />
        </Field>
      </div>
    </>
  );
}

function LowerThirdPanel(props: PanelProps) {
  const {editor, assets} = props;
  const {design, set, field} = editor;
  const lowerThird = design.lowerThird;
  return (
    <>
      <LowerThirdList bundle={props.bundle} edit={props.edit} studio={props.studio} />
      <h3>Aussehen aller Bauchbinden</h3>
      <div className="raster">
        <Field label="Ecke" {...field(['lowerThird', 'position'])}>
          <Select label="Ecke der Bauchbinde" value={lowerThird.position} onChange={(value) => set(['lowerThird', 'position'], value)} options={CORNERS} />
        </Field>
        <Field label="Bewegung" {...field(['lowerThird', 'animation'])}>
          <Select
            label="Bewegung der Bauchbinde"
            value={lowerThird.animation}
            onChange={(value) => set(['lowerThird', 'animation'], value)}
            options={[
              {value: 'slide', label: 'schiebt sich herein'},
              {value: 'wipe', label: 'wischt auf'},
              {value: 'fade', label: 'blendet weich ein'},
              {value: 'none', label: 'keine'},
            ]}
          />
        </Field>
        <Field label="Schriftart" {...field(['lowerThird', 'fontFamily'])}>
          <FontSelect editor={editor} path={['lowerThird', 'fontFamily']} fonts={assets.fonts} label="Schriftart der Bauchbinde" />
        </Field>
        <Field label="Größe des Namens" {...field(['lowerThird', 'titleSize'])}>
          <NumberInput label="Schriftgröße des Namens" min={20} max={120} unit="px" value={lowerThird.titleSize} onCommit={(value) => set(['lowerThird', 'titleSize'], value)} />
        </Field>
        <Field label="Größe der zweiten Zeile" {...field(['lowerThird', 'subtitleSize'])}>
          <NumberInput label="Schriftgröße der zweiten Zeile" min={16} max={100} unit="px" value={lowerThird.subtitleSize} onCommit={(value) => set(['lowerThird', 'subtitleSize'], value)} />
        </Field>
      </div>
    </>
  );
}

function TextPanel(props: PanelProps) {
  const {editor, assets} = props;
  const {design, set, field} = editor;
  const overlay = design.textOverlay;
  return (
    <>
      <TextOverlayList bundle={props.bundle} edit={props.edit} studio={props.studio} />
      <h3>Aussehen aller Texteinblendungen</h3>
      <div className="raster">
        <Field label="Hintergrund" {...field(['textOverlay', 'background'])}>
          <Select
            label="Hintergrund der Texteinblendung"
            value={overlay.background}
            onChange={(value) => set(['textOverlay', 'background'], value)}
            options={[
              {value: 'panel', label: 'Fläche wie die Bauchbinde'},
              {value: 'accent', label: 'Akzentfläche'},
              {value: 'none', label: 'ohne, mit Kontur'},
            ]}
          />
        </Field>
        <Field label="Bewegung" {...field(['textOverlay', 'animation'])}>
          <Select
            label="Bewegung der Texteinblendung"
            value={overlay.animation}
            onChange={(value) => set(['textOverlay', 'animation'], value)}
            options={[
              {value: 'pop', label: 'springt kurz auf'},
              {value: 'fade', label: 'blendet weich ein'},
              {value: 'slide', label: 'schiebt sich herein'},
              {value: 'none', label: 'keine'},
            ]}
          />
        </Field>
        <Field label="Schriftart" {...field(['textOverlay', 'fontFamily'])}>
          <FontSelect editor={editor} path={['textOverlay', 'fontFamily']} fonts={assets.fonts} label="Schriftart der Texteinblendung" />
        </Field>
        <Field label="Schriftstärke" {...field(['textOverlay', 'fontWeight'])}>
          <WeightSelect editor={editor} path={['textOverlay', 'fontWeight']} label="Schriftstärke der Texteinblendung" />
        </Field>
        <Field label="Schriftgröße" {...field(['textOverlay', 'fontSize'])} wide>
          <Slider label="Schriftgröße der Texteinblendung" min={28} max={120} step={1} value={overlay.fontSize} format={pixels} onChange={(value) => set(['textOverlay', 'fontSize'], value)} />
        </Field>
        <Field label="Lage im Bild" {...field(['textOverlay', 'positionY'])} wide>
          <Slider label="Lage der Texteinblendung" min={0.08} max={0.9} step={0.01} value={overlay.positionY} format={fromTop} onChange={(value) => set(['textOverlay', 'positionY'], value)} />
        </Field>
      </div>
    </>
  );
}

/** Die Abweichungen dieses Videos zurücknehmen oder zur Vorgabe für alle Videos machen. */
function Defaults({studio, bundle, edit}: {studio: Studio; bundle: ProjectBundle; edit: Edit}) {
  const [confirm, setConfirm] = useState(false);
  const count = countOverrides(edit.designOverrides);
  const saveAsDefault = async () => {
    setConfirm(false);
    const saved = await studio.attempt(() => api.saveDesign(resolveDesign(bundle.design, edit.designOverrides)));
    if (saved === null) return;
    // Erst die neue Vorgabe laden, dann die Abweichungen entfernen: So springt die Vorschau dazwischen nicht zurück.
    await studio.refresh();
    studio.changeEdit((current) => ({...current, designOverrides: {}}));
    studio.say('ok', saved.archivedTo === null ? 'Die Vorgabe war schon so eingestellt.' : `Die Vorgabe für alle Videos ist gespeichert. Die bisherige liegt unter ${saved.archivedTo}.`);
  };
  return (
    <div className="vorgabe">
      <h3>Vorgabe für alle Videos</h3>
      <p className="vorspann">
        {count === 0
          ? 'Schrift, Farben, Logo und Bewegung dieses Videos folgen der Vorgabe. Ändert sich die Vorgabe, ändert sich auch dieses Video.'
          : `Dieses Video weicht in ${count === 1 ? 'einem Wert' : `${count} Werten`} von der Vorgabe ab. Die Abweichungen gelten nur hier.`}
      </p>
      {count > 0 && (
        <div className="zeile">
          {confirm ? (
            <>
              <Button variant="haupt" disabled={studio.busy} onClick={() => void saveAsDefault()}>
                Ja, für alle Videos übernehmen
              </Button>
              <Button variant="still" onClick={() => setConfirm(false)}>
                Abbrechen
              </Button>
              <span className="zeile-hinweis">Das ändert auch Videos, die noch nicht exportiert sind. Die bisherige Vorgabe wird aufgehoben.</span>
            </>
          ) : (
            <>
              <Button onClick={() => setConfirm(true)}>Als Vorgabe für alle Videos speichern</Button>
              <Button variant="still" onClick={() => studio.changeEdit((current) => ({...current, designOverrides: {}}))}>
                Auf die Vorgabe zurücksetzen
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function DesignSection({studio, bundle, edit}: {studio: Studio; bundle: ProjectBundle; edit: Edit}) {
  const [tab, setTab] = useState<Tab>('untertitel');
  const [assets, setAssets] = useState<AssetList>({logos: [], fonts: []});
  const editor = useDesignEditor(studio, bundle, edit);
  useEffect(() => {
    void api.assets().then(setAssets, () => undefined);
  }, []);
  const props: PanelProps = {editor, bundle, edit, studio, assets};

  return (
    <section className="block">
      <h2>Gestaltung</h2>
      <Segmented label="Teil der Gestaltung" value={tab} onChange={setTab} options={TABS} />
      <div className="reiter">
        {tab === 'ausschnitt' && <FramingPanel bundle={bundle} edit={edit} studio={studio} />}
        {tab === 'untertitel' && <CaptionPanel {...props} />}
        {tab === 'farben' && <ColorPanel {...props} />}
        {tab === 'logo' && <LogoPanel {...props} onAssets={(logos) => setAssets((current) => ({...current, logos}))} />}
        {tab === 'bauchbinden' && <LowerThirdPanel {...props} />}
        {tab === 'texte' && <TextPanel {...props} />}
      </div>
      {tab !== 'ausschnitt' && <Defaults studio={studio} bundle={bundle} edit={edit} />}
    </section>
  );
}
