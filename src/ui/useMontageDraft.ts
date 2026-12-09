import {useCallback, useMemo, useRef, useState} from 'react';
import type {MontageBundle} from '../shared/api';
import type {Montage} from '../shared/montage';
import {api} from './api';
import {contentOf, validated} from './montageEditing';
import type {SaveState} from './useStudio';

/**
 * Die geöffnete Montage: der Stand vom Server und daneben der Arbeitsstand der Schnittliste.
 * Die Vorschau rechnet aus dem Arbeitsstand und reagiert deshalb sofort. Gespeichert wird kurz nach der letzten Änderung,
 * immer mit dem Stand, auf dem die Änderung beruht: Wurde die Datei inzwischen von Hand geändert, lehnt der Server ab,
 * und der Arbeitsstand bleibt offen, bis der Nutzer die Datei neu lädt.
 */

export interface MontageDraft {
  bundle: MontageBundle | null;
  /** Arbeitsstand der Schnittliste. Hält immer das Format der Schnittliste ein. */
  draft: Montage | null;
  saveState: SaveState;
  slug(): string | null;
  /** Die Prüfsumme des gespeicherten Stands, auf dem der Arbeitsstand beruht. */
  base(): string | null;
  isDirty(): boolean;
  /** Übernimmt einen Stand vom Server. Ein ungespeicherter Arbeitsstand derselben Montage bleibt stehen, außer mit `discard`. */
  adopt(bundle: MontageBundle | null, options?: {discard?: boolean}): void;
  /** Ändert den Arbeitsstand. false, wenn die Änderung das Format der Schnittliste verletzt und deshalb nicht gilt. */
  change(update: (montage: Montage) => Montage): boolean;
  /** Speichert, was offen ist. false, wenn danach noch etwas ungespeichert ist. Läuft nie doppelt. */
  flush(): Promise<boolean>;
}

const SAVE_DELAY_MS = 500;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useMontageDraft(onInvalid: (message: string) => void): MontageDraft {
  const [bundle, setBundle] = useState<MontageBundle | null>(null);
  const [draft, setDraft] = useState<Montage | null>(null);
  const [saveState, setSaveState] = useState<SaveState>({status: 'gespeichert'});

  const slugRef = useRef<string | null>(null);
  const draftRef = useRef<Montage | null>(null);
  const baseRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const timer = useRef<number | null>(null);
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));

  const cancelTimer = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };

  const adopt = useCallback((next: MontageBundle | null, options: {discard?: boolean} = {}) => {
    const same = next !== null && next.montage.id === slugRef.current;
    slugRef.current = next?.montage.id ?? null;
    setBundle(next);
    if (same && dirtyRef.current && !options.discard) return;
    // Der Arbeitsstand ist ab jetzt der Stand vom Server, und auf ihm beruht die nächste Änderung.
    cancelTimer();
    draftRef.current = next?.montage ?? null;
    baseRef.current = next?.fingerprint ?? null;
    dirtyRef.current = false;
    setDraft(draftRef.current);
    setSaveState({status: 'gespeichert'});
  }, []);

  const flush = useCallback((): Promise<boolean> => {
    cancelTimer();
    saving.current = saving.current.then(async () => {
      const slug = slugRef.current;
      const pending = draftRef.current;
      const base = baseRef.current;
      if (!dirtyRef.current || slug === null || pending === null || base === null) return !dirtyRef.current;
      setSaveState({status: 'speichert'});
      try {
        const response = await api.saveMontage(slug, {base, content: contentOf(pending)});
        if (slugRef.current !== slug) return true;
        baseRef.current = response.bundle.fingerprint;
        setBundle(response.bundle);
        // Wurde inzwischen weitergearbeitet, bleibt der Arbeitsstand offen und wird gleich noch einmal gespeichert.
        if (draftRef.current === pending) {
          dirtyRef.current = false;
          setSaveState({status: 'gespeichert'});
        }
      } catch (error) {
        if (slugRef.current === slug) setSaveState({status: 'fehler', error: errorText(error)});
      }
      return !dirtyRef.current;
    });
    return saving.current;
  }, []);

  const change = useCallback(
    (update: (montage: Montage) => Montage): boolean => {
      const current = draftRef.current;
      if (current === null) return false;
      const next = update(current);
      if (next === current) return true;
      const result = validated(next);
      if (!result.ok) {
        onInvalid(result.message);
        return false;
      }
      draftRef.current = result.montage;
      dirtyRef.current = true;
      setDraft(result.montage);
      setSaveState({status: 'offen'});
      cancelTimer();
      timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
      return true;
    },
    [flush, onInvalid],
  );

  // Lesen den neuesten Stand, auch aus einem Ablauf heraus, der über mehrere Abrufe geht.
  const slug = useCallback(() => slugRef.current, []);
  const base = useCallback(() => baseRef.current, []);
  const isDirty = useCallback(() => dirtyRef.current, []);

  return useMemo(() => ({bundle, draft, saveState, slug, base, isDirty, adopt, change, flush}), [bundle, draft, saveState, slug, base, isDirty, adopt, change, flush]);
}
