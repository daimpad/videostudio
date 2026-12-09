from studio_py.sentences import build_sentences
from studio_py.srt import build_cues, format_timestamp, to_srt


def evenly(texts, step=0.4, length=0.3):
    return [{"index": i, "start": i * step, "end": i * step + length, "text": t} for i, t in enumerate(texts)]


LONG = (
    "Heute zeige ich euch Schritt für Schritt wie man mit ganz einfachen Mitteln ein "
    "wirklich überzeugendes Video für die sozialen Medien aufnimmt schneidet und veröffentlicht."
).split()


def test_zeitmarke_im_srt_format():
    assert format_timestamp(0) == "00:00:00,000"
    assert format_timestamp(3661.5) == "01:01:01,500"


def test_zeitmarke_rundet_mit_uebertrag():
    assert format_timestamp(59.9996) == "00:01:00,000"


def test_negative_zeit_wird_auf_null_gesetzt():
    assert format_timestamp(-0.2) == "00:00:00,000"


def test_jeder_satz_beginnt_einen_neuen_untertitel():
    words = evenly(["Hallo", "zusammen.", "Wie", "geht", "es", "dir?"])
    cues = build_cues(words, build_sentences(words))
    assert [cue["lines"] for cue in cues] == [["Hallo zusammen."], ["Wie geht es dir?"]]
    assert cues[0]["start"] == words[0]["start"]
    assert cues[0]["end"] == words[1]["end"]


def test_keine_zeile_ist_laenger_als_erlaubt_und_hoechstens_zwei_zeilen():
    words = evenly(LONG)
    cues = build_cues(words, build_sentences(words), max_chars_per_line=42, max_lines=2)
    assert len(cues) > 1
    for cue in cues:
        assert 1 <= len(cue["lines"]) <= 2
        for line in cue["lines"]:
            assert len(line) <= 42


def test_alle_woerter_erscheinen_genau_einmal_in_reihenfolge():
    words = evenly(LONG)
    cues = build_cues(words, build_sentences(words))
    spoken = " ".join(" ".join(cue["lines"]) for cue in cues)
    assert spoken == " ".join(LONG)


def test_untertitel_ueberlappen_sich_nicht():
    words = evenly(LONG, step=0.2, length=0.3)  # Wortenden ragen in das nächste Wort
    cues = build_cues(words, build_sentences(words))
    for current, following in zip(cues, cues[1:]):
        assert current["end"] <= following["start"]
        assert current["start"] < current["end"]


def test_einzelnes_restwort_bekommt_keinen_eigenen_untertitel():
    # Aus einem echten Transkript: Der Satz passt knapp nicht in einen Untertitel,
    # das letzte Wort stand dadurch 0,18 s lang allein.
    texts = "Ja, nochmal ein bisschen mehr, so ein bisschen mit Gewalt nochmal so ein bisschen.".split()
    words = evenly(texts)
    cues = build_cues(words, build_sentences(words))
    assert len(cues) == 2
    for cue in cues:
        assert len(" ".join(cue["lines"]).split()) >= 3
        assert all(len(line) <= 42 for line in cue["lines"])
    assert " ".join(" ".join(cue["lines"]) for cue in cues) == " ".join(texts)


def test_zwei_zeilen_werden_ausgewogen_umbrochen():
    words = evenly("Das hier ist ein Satz der genau zwei Zeilen braucht okay.".split())
    (cue,) = build_cues(words, build_sentences(words), max_chars_per_line=42, max_lines=2)
    first, second = cue["lines"]
    assert abs(len(first) - len(second)) <= 12


def test_srt_ausgabe_hat_nummer_zeitzeile_text_und_leerzeile():
    cues = [
        {"start": 0.0, "end": 0.9, "lines": ["Hallo zusammen."]},
        {"start": 1.0, "end": 2.5, "lines": ["Wie geht", "es dir?"]},
    ]
    assert to_srt(cues) == (
        "1\n00:00:00,000 --> 00:00:00,900\nHallo zusammen.\n\n"
        "2\n00:00:01,000 --> 00:00:02,500\nWie geht\nes dir?\n"
    )


def test_ohne_untertitel_ist_die_srt_datei_leer():
    assert to_srt([]) == ""
