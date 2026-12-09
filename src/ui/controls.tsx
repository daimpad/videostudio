import {useEffect, useId, useState, type ButtonHTMLAttributes, type ReactNode} from 'react';
import {clamp, inputNumber, parseSeconds} from './format';

/** Die Bedienelemente der Oberfläche. Sie halten keinen eigenen Zustand außer dem, was gerade getippt wird. */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** "haupt": die eine Aktion, um die es an dieser Stelle geht. "rot" entfernt, "gruen" behält oder gibt frei. */
  variant?: 'haupt' | 'normal' | 'still' | 'rot' | 'gruen';
  small?: boolean;
};

export function Button({variant = 'normal', small = false, className, type = 'button', ...rest}: ButtonProps) {
  return <button type={type} className={['knopf', `knopf-${variant}`, small ? 'knopf-klein' : '', className ?? ''].join(' ').trim()} {...rest} />;
}

export function Banner({kind, children, onDismiss}: {kind: 'fehler' | 'hinweis' | 'ok' | 'ruhig'; children: ReactNode; onDismiss?: () => void}) {
  return (
    <div className={`banner banner-${kind}`} role={kind === 'fehler' ? 'alert' : 'status'}>
      <div className="banner-text">{children}</div>
      {onDismiss && (
        <button type="button" className="banner-zu" onClick={onDismiss} aria-label="Meldung schließen">
          ×
        </button>
      )}
    </div>
  );
}

/** Eine beschriftete Einstellung. `changed` zeigt, dass der Wert von der Vorgabe abweicht, und bietet das Zurücksetzen an. */
export function Field({
  label,
  hint,
  changed,
  onReset,
  children,
  wide,
}: {
  label: string;
  hint?: string;
  changed?: boolean;
  onReset?: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={`feld${wide ? ' feld-breit' : ''}`}>
      <div className="feld-kopf">
        <span className="feld-name">{label}</span>
        {changed && onReset && (
          <button type="button" className="feld-zurueck" onClick={onReset} title="Auf die Vorgabe zurücksetzen">
            eigener Wert · zurücksetzen
          </button>
        )}
      </div>
      {children}
      {hint && <p className="feld-hinweis">{hint}</p>}
    </div>
  );
}

/** Text, der beim Verlassen des Feldes oder mit Enter übernommen wird. */
export function TextInput({
  value,
  onCommit,
  label,
  placeholder,
  maxLength,
  required,
}: {
  value: string;
  onCommit: (value: string) => void;
  label: string;
  placeholder?: string;
  maxLength?: number;
  /** Ein leeres Feld wird nicht übernommen, der alte Wert kommt zurück. */
  required?: boolean;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    const next = text.trim();
    if (required && next === '') setText(value);
    else if (next !== value) onCommit(next);
  };
  return (
    <input
      className="eingabe"
      type="text"
      aria-label={label}
      value={text}
      placeholder={placeholder}
      maxLength={maxLength}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') setText(value);
      }}
    />
  );
}

/** Eine Zahl mit festen Grenzen. Was außerhalb liegt, wird auf die Grenze gesetzt, damit nie ein ungültiger Wert entsteht. */
export function NumberInput({
  value,
  onCommit,
  label,
  min,
  max,
  step = 1,
  unit,
}: {
  value: number;
  onCommit: (value: number) => void;
  label: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (raw: string) => {
    const parsed = Number(raw.replace(',', '.'));
    if (raw.trim() === '' || !Number.isFinite(parsed)) {
      setText(String(value));
      return;
    }
    const next = clamp(parsed, min, max);
    setText(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <span className="zahl">
      <input
        className="eingabe eingabe-zahl"
        type="number"
        aria-label={label}
        value={text}
        min={min}
        max={max}
        step={step}
        onChange={(event) => {
          setText(event.target.value);
          // Die Pfeile des Feldes sollen sofort wirken, nicht erst beim Verlassen.
          const parsed = Number(event.target.value);
          if (event.target.value !== '' && Number.isFinite(parsed) && parsed >= min && parsed <= max && parsed !== value) onCommit(parsed);
        }}
        onBlur={(event) => commit(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      {unit && <span className="zahl-einheit">{unit}</span>}
    </span>
  );
}

/**
 * Eine Zeit in Sekunden. Nimmt "4,2" ebenso wie "1:12,5" und meldet, was sie nicht versteht.
 * Liefert `onCommit` ein Versprechen, das mit `null` endet, wurde die Zeit abgelehnt. Das Feld zeigt dann wieder, was gilt.
 */
export function TimeInput({
  value,
  onCommit,
  label,
  min = 0,
  max,
}: {
  value: number;
  onCommit: (value: number) => void | Promise<unknown>;
  label: string;
  min?: number;
  max?: number;
}) {
  const [text, setText] = useState(inputNumber(value));
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setText(inputNumber(value));
    setInvalid(false);
  }, [value]);
  const commit = () => {
    const parsed = parseSeconds(text);
    if (parsed === null) {
      setInvalid(true);
      return;
    }
    const next = clamp(parsed, min, max ?? Number.MAX_SAFE_INTEGER);
    setInvalid(false);
    setText(inputNumber(next));
    if (next === value) return;
    const answer = onCommit(next);
    if (answer instanceof Promise) {
      void answer.then((accepted) => {
        if (accepted === null) setText(inputNumber(value));
      });
    }
  };
  return (
    <span className="zahl">
      <input
        className={`eingabe eingabe-zeit${invalid ? ' eingabe-falsch' : ''}`}
        type="text"
        inputMode="decimal"
        aria-label={label}
        aria-invalid={invalid}
        title={invalid ? 'Bitte eine Zeit in Sekunden angeben, zum Beispiel 4,2 oder 1:12,5.' : undefined}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            setText(inputNumber(value));
            setInvalid(false);
          }
        }}
      />
      <span className="zahl-einheit">s</span>
    </span>
  );
}

export function Slider({
  value,
  onChange,
  label,
  min,
  max,
  step,
  format,
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}) {
  return (
    <span className="regler">
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <output className="regler-wert">{format(value)}</output>
    </span>
  );
}

export function Select<T extends string>({
  value,
  onChange,
  label,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  label: string;
  options: readonly {value: T; label: string}[];
}) {
  return (
    <select className="eingabe auswahl" aria-label={label} value={value} onChange={(event) => onChange(event.target.value as T)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function Toggle({checked, onChange, children}: {checked: boolean; onChange: (checked: boolean) => void; children: ReactNode}) {
  const id = useId();
  return (
    <label className="schalter" htmlFor={id}>
      <input id={id} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/** Farbe als Farbfeld und als Hex-Wert zum Eintippen. */
export function ColorInput({value, onCommit, label}: {value: string; onCommit: (value: string) => void; label: string}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    const next = text.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(next)) {
      if (next.toUpperCase() !== value.toUpperCase()) onCommit(next.toUpperCase());
    } else {
      setText(value);
    }
  };
  return (
    <span className="farbe">
      {/* Das Farbfeld des Browsers kennt keine Deckkraft, deshalb nur die ersten sechs Stellen. */}
      <input type="color" aria-label={label} value={value.slice(0, 7)} onChange={(event) => onCommit(event.target.value.toUpperCase())} />
      <input
        className="eingabe eingabe-farbe"
        type="text"
        aria-label={`${label} als Hex-Wert`}
        value={text}
        maxLength={7}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </span>
  );
}

/** Umschalter zwischen wenigen Ansichten oder Werten. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  label: string;
  options: readonly {value: T; label: string; disabled?: boolean; title?: string}[];
}) {
  return (
    <div className="umschalter" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'aktiv' : ''}
          aria-pressed={option.value === value}
          disabled={option.disabled}
          title={option.title}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
