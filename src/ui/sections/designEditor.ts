import {useCallback, useMemo} from 'react';
import type {ProjectBundle} from '../../shared/api';
import {resolveDesign, withDesignOverride, type Design} from '../../shared/design';
import type {Edit} from '../../shared/edit';
import type {Studio} from '../useStudio';

/**
 * Zugriff des Gestaltungs-Bereichs auf die Gestaltung eines Videos.
 * Jede Einstellung wird als Abweichung des Projekts von config/design.json gespeichert.
 * Entspricht ein Wert wieder der Vorgabe, entfällt die Abweichung (withDesignOverride).
 */

export function getIn(value: unknown, path: readonly string[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export interface DesignEditor {
  /** Die Gestaltung, wie sie für dieses Video gilt. */
  design: Design;
  /** Die Vorgabe für alle Videos. */
  base: Design;
  set(path: readonly string[], value: unknown): void;
  /** Für <Field>: ob der Wert von der Vorgabe abweicht, und das Zurücksetzen. */
  field(path: readonly string[]): {changed: boolean; onReset: () => void};
}

export function useDesignEditor(studio: Studio, bundle: ProjectBundle, edit: Edit): DesignEditor {
  const base = bundle.design;
  const {changeEdit} = studio;
  const design = useMemo(() => {
    try {
      return resolveDesign(base, edit.designOverrides);
    } catch {
      // Ungültige Abweichungen meldet die Vorschau. Die Regler zeigen so lange die Vorgabe.
      return base;
    }
  }, [base, edit.designOverrides]);

  const set = useCallback(
    (path: readonly string[], value: unknown) =>
      changeEdit((current) => ({...current, designOverrides: withDesignOverride(current.designOverrides, base, path, value)})),
    [changeEdit, base],
  );

  const field = useCallback(
    (path: readonly string[]) => ({changed: getIn(edit.designOverrides, path) !== undefined, onReset: () => set(path, getIn(base, path))}),
    [edit.designOverrides, base, set],
  );

  return {design, base, set, field};
}

/** Zählt die einzelnen Werte, in denen ein Video von der Vorgabe abweicht. */
export function countOverrides(overrides: unknown): number {
  if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) return 1;
  return Object.values(overrides).reduce<number>((sum, value) => sum + countOverrides(value), 0);
}
