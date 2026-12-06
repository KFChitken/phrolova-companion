from phrolova_voice.visemes import FINAL_TO_VISEME, Viseme, subtitle_viseme, text_visemes, unit_viseme


def shapes(text):
    return [v.shape for v in text_visemes(text)]


def test_one_entry_per_character():
    text = "嗯，你来了。OK 12！"
    assert len(text_visemes(text)) == len(text)


def test_common_finals():
    assert shapes("啊一乌鹅哦") == ["a", "i", "u", "e", "o"]
    assert shapes("你来了") == ["i", "a", "e"]


def test_rounded_and_umlaut_finals():
    # 女 -> v, 学 -> ue, 云 -> un under non-strict pypinyin
    assert shapes("女学云") == ["u", "e", "u"]


def test_hum_is_closed():
    assert shapes("嗯") == ["n"]


def test_punctuation_and_latin_are_silent_in_sentence():
    assert shapes("，。！？ ab") == [None] * 7


def test_bilabials_close_first():
    vis = text_visemes("吧爸妈怕你")
    assert [v.close_first for v in vis] == [True, True, True, True, False]


def test_unit_viseme_for_words_and_punctuation():
    assert unit_viseme("hello") == Viseme("e", False)
    assert unit_viseme("music").close_first is True
    assert unit_viseme("。") == Viseme(None)
    assert unit_viseme("") == Viseme(None)


def test_subtitle_prefers_sentence_context():
    text = "我们走了"
    sentence = text_visemes(text)
    # Same character as in the source: in-context reading (了 -> le -> e).
    assert subtitle_viseme("了", 3, text, sentence).shape == "e"
    # Normalised text that differs from the source (e.g. digits read out): own reading.
    assert subtitle_viseme("十", 1, "12", text_visemes("12")).shape == "i"


def test_every_mapped_final_is_a_known_shape():
    assert set(FINAL_TO_VISEME.values()) <= {"a", "i", "u", "e", "o", "n"}


def test_spelled_out_letters_still_move_the_mouth():
    # gsv-tts-lite reads "OK" letter by letter; each letter is its own unit pointing into the source text
    text = "好吧，OK？"
    sentence = text_visemes(text)
    assert subtitle_viseme("O", 3, text, sentence).shape == "o"
    assert subtitle_viseme("K", 4, text, sentence).shape == "e"
