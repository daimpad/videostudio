import type {CaptionPage} from './captions';
import type {MontageCaptions} from './montage';
import type {MontageTimeline} from './montageTimeline';

/**
 * Die Farben der Untertitel im Schlagzeilen-Stil. Jeder Block gehört zu dem Ausschnitt, in dem sein erstes Wort beginnt.
 * Die Blöcke eines Ausschnitts bekommen die Farben der Farbfolge der Reihe nach, in jedem Ausschnitt von vorn.
 * Enthält ein Block ein Stichwort, bekommt der ganze Block dessen Farbe.
 * Ein Block endet spätestens mit seinem Ausschnitt: Eine Schlagzeile bleibt nicht über den Schnitt hinaus im nächsten Bild stehen.
 */

const upper = (text: string) => text.toLocaleUpperCase('de-DE');

export function colorHeadlines(pages: readonly CaptionPage[], timeline: MontageTimeline, captions: MontageCaptions): CaptionPage[] {
  const counts = new Map<string, number>();
  const keywords = captions.keywords.map((keyword) => ({...keyword, words: keyword.words.map(upper)}));
  return pages.map((page) => {
    const words = page.lines.flat();
    const frame = Math.floor((words[0]?.startSec ?? page.startSec) * timeline.fps + 1e-6);
    const segment =
      timeline.segments.find((candidate) => frame >= candidate.fromFrame && frame < candidate.fromFrame + candidate.durationInFrames) ??
      timeline.segments[timeline.segments.length - 1];
    const clip = segment?.clipId ?? '';
    const position = counts.get(clip) ?? 0;
    counts.set(clip, position + 1);

    const text = words.map((word) => upper(word.text));
    const keyword = keywords.find(
      (candidate) => (candidate.clips === undefined || candidate.clips.includes(clip)) && candidate.words.some((wanted) => text.some((word) => word.includes(wanted))),
    );
    const cycle = captions.clipColors.find((entry) => entry.clip === clip)?.colors ?? captions.colors;
    const clipEndSec = segment === undefined ? Infinity : (segment.fromFrame + segment.durationInFrames) / timeline.fps;
    const endSec = clipEndSec > page.startSec ? Math.min(page.endSec, clipEndSec) : page.endSec;
    return {...page, endSec, color: keyword?.color ?? cycle[position % cycle.length]};
  });
}
