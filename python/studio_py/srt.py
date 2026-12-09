"""Erzeugt klassische SRT-Untertitel aus Wörtern und Sätzen."""

from __future__ import annotations


def format_timestamp(seconds: float) -> str:
    total_ms = max(0, round(seconds * 1000))
    hours, rest = divmod(total_ms, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    secs, millis = divmod(rest, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def _wrap(texts: list[str], max_chars: int) -> list[str]:
    """Füllt Zeilen der Reihe nach. Ein einzelnes überlanges Wort bekommt eine eigene Zeile."""
    lines: list[str] = []
    for text in texts:
        if lines and len(lines[-1]) + 1 + len(text) <= max_chars:
            lines[-1] = f"{lines[-1]} {text}"
        else:
            lines.append(text)
    return lines


def _balance_two_lines(texts: list[str], max_chars: int) -> list[str]:
    """Sucht für zwei Zeilen den Umbruch mit möglichst gleich langen Zeilen."""
    best: list[str] | None = None
    for split in range(1, len(texts)):
        first, second = " ".join(texts[:split]), " ".join(texts[split:])
        if len(first) > max_chars or len(second) > max_chars:
            continue
        if best is None or abs(len(first) - len(second)) < abs(len(best[0]) - len(best[1])):
            best = [first, second]
    return best if best is not None else _wrap(texts, max_chars)


def _make_cue(words: list[dict], max_chars: int) -> dict:
    texts = [w["text"] for w in words]
    lines = _wrap(texts, max_chars)
    if len(lines) == 2:
        lines = _balance_two_lines(texts, max_chars)
    return {"start": words[0]["start"], "end": words[-1]["end"], "lines": lines}


def _text_length(words: list[dict]) -> int:
    return sum(len(w["text"]) for w in words) + max(0, len(words) - 1)


def _fits(words: list[dict], max_chars: int, max_lines: int, max_duration: float) -> bool:
    lines = _wrap([w["text"] for w in words], max_chars)
    return len(lines) <= max_lines and words[-1]["end"] - words[0]["start"] <= max_duration


def _rebalance_tail(groups: list[list[dict]], max_chars: int, max_lines: int, max_duration: float) -> None:
    """Gleicht die letzten beiden Untertitel eines Satzes an, damit kein kurzes Restwort allein steht."""
    if len(groups) < 2:
        return
    previous, last = groups[-2], groups[-1]
    while len(previous) > 1:
        moved = previous[-1]
        grown = [moved] + last
        shrunk_length = _text_length(previous) - len(moved["text"]) - 1
        if _text_length(grown) > shrunk_length or not _fits(grown, max_chars, max_lines, max_duration):
            break
        previous.pop()
        last.insert(0, moved)


def build_cues(
    words: list[dict],
    sentences: list[dict],
    max_chars_per_line: int = 42,
    max_lines: int = 2,
    max_duration: float = 6.0,
) -> list[dict]:
    """Teilt jeden Satz in Untertitel, die Zeilenlänge, Zeilenzahl und Höchstdauer einhalten."""
    cues: list[dict] = []
    for sentence in sentences:
        groups: list[list[dict]] = []
        current: list[dict] = []
        for word in words[sentence["firstWord"] : sentence["lastWord"] + 1]:
            candidate = current + [word]
            if current and not _fits(candidate, max_chars_per_line, max_lines, max_duration):
                groups.append(current)
                current = [word]
            else:
                current = candidate
        if current:
            groups.append(current)
        _rebalance_tail(groups, max_chars_per_line, max_lines, max_duration)
        cues.extend(_make_cue(group, max_chars_per_line) for group in groups)

    for cue, following in zip(cues, cues[1:]):
        cue["end"] = min(cue["end"], following["start"])
    return cues


def to_srt(cues: list[dict]) -> str:
    blocks = [
        f"{number}\n{format_timestamp(cue['start'])} --> {format_timestamp(cue['end'])}\n" + "\n".join(cue["lines"]) + "\n"
        for number, cue in enumerate(cues, start=1)
    ]
    return "\n".join(blocks)
