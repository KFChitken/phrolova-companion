"""Her English voice (Rae Lim): paths, downloads, sentence cuts, mouth shapes and take scoring."""

import hashlib
import io
import json

import numpy as np
import pytest
import soundfile as sf

from phrolova_voice import assets, visemes
from phrolova_voice.cli import build_parser
from phrolova_voice.engine import split_sentences, text_language
from phrolova_voice.paths import Layout
from phrolova_voice.server import length_ok, score


def ogg_stereo(seconds=4.0, rate=48000):
    t = np.arange(int(seconds * rate)) / rate
    left = 0.3 * np.sin(2 * np.pi * 220 * t)
    right = 0.1 * np.sin(2 * np.pi * 330 * t)
    out = io.BytesIO()
    sf.write(out, np.stack([left, right], axis=1).astype("float32"), rate, format="OGG", subtype="VORBIS")
    return out.getvalue()


class Resp:
    def __init__(self, content):
        self.content = content

    def raise_for_status(self):
        pass


def test_each_language_has_its_own_files_and_chinese_keeps_the_old_ones(tmp_path):
    layout = Layout.at(tmp_path)
    assert layout.voice_models_for("zh") == layout.voice_models == tmp_path / "models" / "phrolova-zh"
    assert layout.refs_for("zh") == layout.refs and layout.installed_for("zh") == layout.installed
    assert layout.presets_for("zh") == tmp_path / "presets"
    assert layout.voice_models_for("en") == tmp_path / "models" / "phrolova-en"
    assert layout.refs_for("en") == tmp_path / "refs-en"
    assert layout.installed_for("en") == tmp_path / "installed-en.json"
    assert layout.presets_for("en") == tmp_path / "presets-en"


def test_english_voice_has_a_clip_for_every_emotion():
    spec = assets.voice_spec("en")
    assert spec.repo == "Richopera/phrolova-en-gpt-sovits-v2proplus"
    assert [c.emotion for c in spec.clips] == list(assets.EMOTIONS)
    assert len({c.file for c in spec.clips}) == len(spec.clips)
    for c in spec.clips:
        assert c.convert and c.sha256 and len(c.sha256) == 64
        assert c.url.startswith("https://static.wikia.nocookie.net/wutheringwaves/")
        assert c.text.isascii() and c.text[-1] in ".?"
        if c.end is not None:
            assert 3.0 <= c.end - (c.start or 0.0) <= 10.0
    with pytest.raises(ValueError):
        assets.voice_spec("ja")


def test_english_install_round_trip_is_separate_from_chinese(tmp_path):
    layout = Layout.at(tmp_path)
    spec = assets.voice_spec("en")
    gpt = layout.voice_models_for("en") / spec.gpt
    sovits = layout.voice_models_for("en") / spec.sovits
    for p in (gpt, sovits):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"x")
    layout.refs_for("en").mkdir(parents=True)
    for c in spec.clips:
        (layout.refs_for("en") / c.file).write_bytes(b"RIFF")
    assets.write_installed(layout, gpt, sovits, {c.emotion: c for c in spec.clips}, "en")
    assert assets.load_installed(layout) is None  # Chinese is not installed by this
    inst = assets.load_installed(layout, "en")
    assert inst is not None and inst.language == "en"
    clip, text = inst.ref_for("不悦")
    assert clip == layout.refs_for("en") / "displeased.wav" and text.startswith("Madmen")
    data = json.loads(layout.installed_for("en").read_text(encoding="utf-8"))
    assert data["language"] == "en" and data["refs"]["平静"]["file"] == "refs-en/calm.wav"
    assert data["voiceRepo"] == spec.repo


def test_english_model_download_uses_its_own_repo_and_folder(tmp_path):
    layout = Layout.at(tmp_path)
    asked = []

    def fake(repo, name, local_dir, endpoint):
        asked.append((repo, name, local_dir))
        return str(local_dir / name)

    gpt, sovits = assets.fetch_voice_model(layout, downloader=fake, language="en")
    assert [a[1] for a in asked] == [assets.VOICE_GPT_EN, assets.VOICE_SOVITS_EN]
    assert {a[0] for a in asked} == {assets.VOICE_REPO_EN}
    assert gpt.parent == layout.voice_models_for("en")


def test_an_ogg_source_is_checked_made_mono_and_cut(tmp_path):
    layout = Layout.at(tmp_path)
    data = ogg_stereo(4.0)
    clip = assets.RefClip("平静", "calm.wav", "https://x/calm.ogg", "Calm.", start=0.5, end=3.0,
                          sha256=hashlib.sha256(data).hexdigest(), convert=True)
    got = assets.fetch_reference_clips(layout, get=lambda url, timeout: Resp(data), clips=(clip,), language="en")
    assert set(got) == {"平静"}
    with sf.SoundFile(str(layout.refs_for("en") / "calm.wav")) as f:
        assert f.format == "WAV" and f.subtype == "PCM_24" and f.channels == 1 and f.samplerate == 48000
        assert abs(f.frames / f.samplerate - 2.5) < 0.01
    assert not (layout.refs / "calm.wav").exists()


def test_a_replaced_source_recording_is_refused(tmp_path):
    layout = Layout.at(tmp_path)
    clip = assets.RefClip("平静", "calm.wav", "https://x/calm.ogg", "Calm.", sha256="0" * 64, convert=True)
    get = lambda url, timeout: Resp(ogg_stereo(2.0))  # noqa: E731
    assert assets.fetch_reference_clips(layout, get=get, clips=(clip,), strict=False, language="en") == {}
    with pytest.raises(ValueError, match="changed"):
        assets.fetch_reference_clips(layout, get=get, clips=(clip,), language="en")


def test_a_clip_without_an_end_runs_to_the_end_of_the_file():
    cut = assets.cut_wav(ogg_stereo(3.0), 0.0, None, mono=True)
    with sf.SoundFile(io.BytesIO(cut)) as f:
        assert f.channels == 1 and abs(f.frames / f.samplerate - 3.0) < 0.01


def test_english_full_stops_end_sentences_but_numbers_and_names_stay_whole():
    assert split_sentences("Oh. You're home early.") == ["Oh.", " You're home early."]
    assert split_sentences("It's v1.2 now.") == ["It's v1.2 now."]
    assert split_sentences("Let me think... maybe.") == ["Let me think...", " maybe."]
    assert split_sentences("下雪了？这么早？") == ["下雪了？", "这么早？"]


def test_an_english_line_with_chinese_words_is_read_as_mixed():
    assert text_language("en", "You're back.") == "en"
    assert text_language("en", "I'm 弗洛洛.") == "auto"
    assert text_language("zh", "你好 Breeze。") == "zh"


@pytest.fixture
def cmu(tmp_path):
    rep = tmp_path / "cmudict.rep"
    rep.write_text(";;; header\nABOUT  AH0 B AW1 T\nMY  M AY1\nBREEZE  B R IY1 Z\nI'M  AY1 M\nREAD(1)  R EH1 D\n"
                   "food F UW1 D\n", encoding="utf-8")
    assert visemes.load_english_dict([rep, tmp_path / "missing.rep"]) == 6
    yield
    visemes.load_english_dict([])


def test_english_words_take_their_stressed_vowel(cmu):
    assert visemes.english_viseme("about") == visemes.Viseme("a", False)
    assert visemes.english_viseme("Breeze") == visemes.Viseme("i", True)
    assert visemes.english_viseme("my") == visemes.Viseme("a", True)
    assert visemes.english_viseme("food") == visemes.Viseme("u", False)
    assert visemes.english_viseme("I'm") == visemes.Viseme("a", False)


def test_hums_close_the_lips_and_unknown_words_are_guessed_from_spelling(cmu):
    assert visemes.english_viseme("Mm") == visemes.Viseme("n", True)
    assert visemes.english_viseme("Hmm") == visemes.Viseme("n", True)
    assert visemes.english_viseme("moon").shape == "u"  # not in the dictionary: "oo"
    assert visemes.english_viseme("rain").shape == "e"
    assert visemes.english_viseme("piano") == visemes.Viseme("i", True)


def test_a_subtitle_word_is_looked_up_by_its_spelling_in_the_line(cmu):
    # the TTS reports "I'm" as "Im"; the line's own spelling is used
    assert visemes.subtitle_viseme("Im", 0, "I'm here.", [], 3) == visemes.Viseme("a", False)
    assert visemes.subtitle_viseme(".", 8, "I'm here.", [], 9).shape is None


def test_english_takes_are_scored_by_words():
    assert score("You're back. How was your day?", "You are back, how was your day.") == 1.0
    assert score("I'm here, waiting for you.", "Waiting for you.") < 0.8
    assert score("你回来了。", "你回来了") == 1.0
    assert length_ok("You're back. How was your day?", 2.0)
    assert not length_ok("You're back. How was your day?", 12.0)


def test_cli_takes_a_language():
    args = build_parser().parse_args(["serve", "--port", "1", "--language", "en"])
    assert args.language == "en"
    assert build_parser().parse_args(["setup"]).language == "zh"
    with pytest.raises(SystemExit):
        build_parser().parse_args(["serve", "--port", "1", "--language", "fr"])
