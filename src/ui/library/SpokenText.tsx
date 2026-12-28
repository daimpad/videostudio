import type {SceneEdit} from '../../shared/libraryEdit';
import {changeForCue, cueAllows, cueQuestion, cueWord, sameWord, spokenWords} from './editing';
import type {Editor} from './useEditor';

/** Der gesprochene Text. Ist etwas gewählt, das bei einem Wort beginnt oder endet, sind die Wörter Knöpfe. */
export function SpokenText({editor, scene}: {editor: Editor; scene: SceneEdit}) {
  const {cue, change} = editor;
  const question = cueQuestion(scene, cue);
  const now = cue === null ? null : cueWord(scene, cue);
  const sentences = spokenWords(scene);
  if (cue === null || question === null) return <p>{scene.saetze.map((sentence) => sentence.text).join(' ')}</p>;
  return (
    <div>
      <p className="klein">
        <strong>{question}</strong>
      </p>
      <p className="worte">
        {sentences.flat().map(({at, text}) => (
          <button
            type="button"
            key={at.join('/')}
            aria-pressed={sameWord(at, now)}
            disabled={!cueAllows(scene, cue, at)}
            onClick={() => {
              if (!sameWord(at, now)) void change(`${question} „${text}“`, changeForCue(scene, cue, at));
            }}
          >
            {text}
          </button>
        ))}
      </p>
    </div>
  );
}
