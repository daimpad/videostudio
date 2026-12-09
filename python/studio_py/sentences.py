"""Fasst Wörter mit Zeitmarken zu Sätzen zusammen.

Sätze sind die Einheit, in der später geschnitten wird: Ein Schnitt darf nur an einer
Satzgrenze liegen. Deshalb ist die Trennung vorsichtig und erkennt Abkürzungen und
Ordnungszahlen, die zwar auf einen Punkt enden, aber keinen Satz beenden.
"""

from __future__ import annotations

import re

SENTENCE_END = ".!?…"
# Zeichen, die nach dem Satzzeichen noch zum Wort gehören können (Anführungszeichen, Klammern).
CLOSERS = "\"'“”„»«›‹’)]"
ABBREVIATIONS = {
    "bzw.", "bzgl.", "ca.", "dr.", "etc.", "evtl.", "ggf.", "inkl.", "max.", "min.", "mind.",
    "nr.", "prof.", "sog.", "st.", "usw.", "vgl.", "z.b.", "d.h.", "u.a.", "o.ä.",
}
NUMBER_WITH_DOT = re.compile(r"^\d+\.$")
SINGLE_LETTER = re.compile(r"^[^\W\d_]\.$")

PAUSE_SPLIT_SEC = 1.0
# "Am 3. Mai" hat keine Pause nach der Zahl, "im Jahr 2023. Danach" schon.
NUMBER_PAUSE_SEC = 0.35


def _ends_sentence(token: str, gap_after: float | None) -> bool:
    core = token.rstrip(CLOSERS)
    if not core or core[-1] not in SENTENCE_END:
        return False
    if core[-1] != ".":
        return True
    if core.lower() in ABBREVIATIONS or SINGLE_LETTER.match(core):
        return False
    if NUMBER_WITH_DOT.match(core):
        return gap_after is None or gap_after >= NUMBER_PAUSE_SEC
    return True


def build_sentences(words: list[dict], pause_split_sec: float = PAUSE_SPLIT_SEC) -> list[dict]:
    """Liefert Sätze mit laufender Nummer, Zeiten und dem Bereich der zugehörigen Wörter."""
    sentences: list[dict] = []
    first = 0
    for position, word in enumerate(words):
        is_last = position == len(words) - 1
        gap = None if is_last else words[position + 1]["start"] - word["end"]
        long_pause = gap is not None and gap >= pause_split_sec
        if is_last or long_pause or _ends_sentence(word["text"], gap):
            chunk = words[first : position + 1]
            sentences.append(
                {
                    "id": len(sentences) + 1,
                    "start": chunk[0]["start"],
                    "end": chunk[-1]["end"],
                    "text": " ".join(w["text"] for w in chunk),
                    "firstWord": first,
                    "lastWord": position,
                }
            )
            first = position + 1
    return sentences
