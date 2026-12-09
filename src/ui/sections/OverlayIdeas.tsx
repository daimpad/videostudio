import type {CutAnalysis} from '../../shared/cutplan';
import {Button} from '../controls';
import {overlayFromIdea} from '../editing';
import {clock} from '../format';
import {useMonitor} from '../playhead';
import type {Studio} from '../useStudio';

/**
 * Die Ideen der Claude-Analyse für Texteinblendungen. Sie sind nur Vorschläge:
 * Eingeblendet wird ein Text erst, wenn er hier übernommen wurde, und danach lässt er sich wie jeder andere bearbeiten.
 */
export function OverlayIdeas({ideas, studio}: {ideas: CutAnalysis['overlays']; studio: Studio}) {
  const monitor = useMonitor();
  if (ideas.length === 0) return null;
  const adopted = (text: string) => studio.edit?.textOverlays.some((overlay) => overlay.text === text.trim()) ?? false;
  return (
    <div className="ideen">
      <h4>Ideen von Claude für Texteinblendungen</h4>
      <p className="feld-hinweis">Nur Vorschläge. Eingeblendet wird ein Text erst, wenn er übernommen ist.</p>
      <ul className="analyse-liste">
        {ideas.map((idea) => (
          <li key={`${idea.sentenceId}-${idea.text}`}>
            <button type="button" className="zeitmarke" onClick={() => monitor.seek(idea.startSec, {play: true})} title="In der Vorschau zu dieser Stelle springen">
              {clock(idea.startSec)}
            </button>
            <div>
              <p className="analyse-zitat">{idea.text}</p>
              <p className="leise">{idea.reason}</p>
              {adopted(idea.text) ? (
                <span className="korrigiert">übernommen</span>
              ) : (
                <Button
                  small
                  onClick={() => {
                    studio.changeEdit((edit) => ({...edit, textOverlays: [...edit.textOverlays, overlayFromIdea(idea, edit.textOverlays)]}));
                    studio.say('ok', `„${idea.text}“ ist als Texteinblendung übernommen. Bearbeiten lässt sie sich unter Gestaltung, Texte.`);
                  }}
                >
                  Als Texteinblendung übernehmen
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
