import {currentCheck, uncheckedScenes, type EpisodeEdit} from '../../shared/libraryEdit';
import {counted} from '../format';

/** Was die Prüfung der Regeln ergeben hat. Vor der ersten Prüfung steht hier nichts. */
export function RuleReport({edit, onGo}: {edit: EpisodeEdit; onGo: (scene: string) => void}) {
  if (Object.keys(edit.checks).length === 0) return null;
  const failed = Object.keys(edit.scenes).filter((scene) => (currentCheck(edit, scene)?.fehler.length ?? 0) > 0);
  const open = uncheckedScenes(edit).length;
  return (
    <div className="regelbericht" role="status">
      <p>
        {failed.length === 0 ? (open === 0 ? 'Alle Szenen halten die Regeln ein.' : 'Die geprüften Szenen halten die Regeln ein.') : `${counted(failed.length, 'Szene verletzt', 'Szenen verletzen')} eine Regel:`}{' '}
        {failed.map((scene) => (
          <button type="button" className="text" key={scene} onClick={() => onGo(scene)}>
            {scene}
          </button>
        ))}
        {open > 0 && ` ${counted(open, 'Szene ist', 'Szenen sind')} seit der letzten Änderung nicht geprüft.`}
      </p>
    </div>
  );
}
