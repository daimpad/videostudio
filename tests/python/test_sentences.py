from studio_py.sentences import build_sentences


def make_words(spec):
    """spec: Liste aus (Text, Start, Ende)."""
    return [{"index": i, "start": start, "end": end, "text": text} for i, (text, start, end) in enumerate(spec)]


def evenly(texts, step=0.4, length=0.3):
    """Wörter in gleichmäßigem Sprechtempo ohne nennenswerte Pausen."""
    return make_words([(text, i * step, i * step + length) for i, text in enumerate(texts)])


def texts(sentences):
    return [s["text"] for s in sentences]


def test_trennt_an_satzzeichen():
    sentences = build_sentences(evenly(["Hallo", "zusammen.", "Wie", "geht", "es", "dir?"]))
    assert texts(sentences) == ["Hallo zusammen.", "Wie geht es dir?"]


def test_saetze_tragen_laufende_nummer_wortbereich_und_zeiten():
    words = evenly(["Hallo", "zusammen.", "Wie", "geht", "es", "dir?"])
    first, second = build_sentences(words)
    assert (first["id"], first["firstWord"], first["lastWord"]) == (1, 0, 1)
    assert (second["id"], second["firstWord"], second["lastWord"]) == (2, 2, 5)
    assert first["start"] == words[0]["start"]
    assert first["end"] == words[1]["end"]
    assert second["start"] == words[2]["start"]
    assert second["end"] == words[5]["end"]


def test_abkuerzung_beendet_keinen_satz():
    sentences = build_sentences(evenly(["Das", "ist", "z.", "B.", "ein", "Test."]))
    assert texts(sentences) == ["Das ist z. B. ein Test."]


def test_ordnungszahl_ohne_pause_beendet_keinen_satz():
    sentences = build_sentences(evenly(["Am", "3.", "Mai", "geht", "es", "los."]))
    assert texts(sentences) == ["Am 3. Mai geht es los."]


def test_zahl_mit_punkt_und_sprechpause_beendet_den_satz():
    words = make_words(
        [("Das", 0.0, 0.2), ("war", 0.25, 0.45), ("2023.", 0.5, 1.1), ("Danach", 1.7, 2.0), ("kam", 2.05, 2.2), ("mehr.", 2.25, 2.6)]
    )
    assert texts(build_sentences(words)) == ["Das war 2023.", "Danach kam mehr."]


def test_lange_pause_trennt_auch_ohne_satzzeichen():
    words = make_words([("erstens", 0.0, 0.5), ("zweitens", 2.0, 2.5)])
    assert texts(build_sentences(words)) == ["erstens", "zweitens"]


def test_satzzeichen_vor_anfuehrungszeichen_zaehlt():
    sentences = build_sentences(evenly(["Er", "sagte:", "„Komm.“", "Dann", "ging", "er."]))
    assert texts(sentences) == ["Er sagte: „Komm.“", "Dann ging er."]


def test_letzter_satz_wird_auch_ohne_satzzeichen_abgeschlossen():
    sentences = build_sentences(evenly(["Fertig.", "Und", "dann"]))
    assert texts(sentences) == ["Fertig.", "Und dann"]


def test_leere_wortliste_ergibt_keine_saetze():
    assert build_sentences([]) == []
