"""How a sentence sounded (tone.py), whose voice it was (speaker.py), emotion2vec's second opinion
(emotion.py), and what /stt and /speaker/* answer with them."""

import hashlib
import io
import sys
import time
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from phrolova_voice import assets
from phrolova_voice.emotion import Emotion2, Emotion2Vec, FakeEmotion, fetch_emotion_model, top_label
from phrolova_voice.engine import FakeEngine
from phrolova_voice.paths import Layout
from phrolova_voice.server import TOKEN_HEADER, create_app
from phrolova_voice.speaker import FakeSpeaker, Profile, SpeakerJudge, SpeakerModel, judge, unit
from phrolova_voice.stt import FakeStt
from phrolova_voice.tone import measure, yin_pitch

TOKEN = "test-token"
AUTH = {TOKEN_HEADER: TOKEN}
RATE = 16000


def voice(f0, seconds, level=0.2):
    """A voiced sound: a few harmonics of f0"""
    t = np.arange(int(seconds * RATE)) / RATE
    s = sum(np.sin(2 * np.pi * f0 * k * t) / k for k in range(1, 6))
    return (level * s / 2).astype(np.float32)


def quiet(seconds):
    return (np.random.default_rng(1).standard_normal(int(seconds * RATE)) * 0.001).astype(np.float32)


def to_pcm(audio):
    return (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()


# ---- tone ----


def test_pitch_of_a_voice():
    t = measure(np.concatenate([quiet(0.3), voice(120, 1.5), quiet(0.3)]))
    assert t is not None and abs(t.pitch - 120) < 2 and t.range < 0.5


def test_a_rising_voice_has_a_wide_range():
    t = np.arange(RATE * 2) / RATE
    glide = 0.2 * np.sin(2 * np.pi * np.cumsum(150 + 50 * t) / RATE)  # 150 Hz to 250 Hz
    tone = measure(np.concatenate([quiet(0.2), glide.astype(np.float32), quiet(0.2)]))
    assert 6 < tone.range < 8 and 180 < tone.pitch < 220


def test_loudness_speech_and_pauses():
    audio = np.concatenate([quiet(0.3), voice(130, 1.0), quiet(0.5), voice(130, 1.0), quiet(0.1), voice(130, 0.6), quiet(0.3)])
    t = measure(audio)
    assert t.pauses == 1 and abs(t.pause_seconds - 0.5) < 0.05  # the 0.1 s gap is not a pause
    assert abs(t.speech - 2.6) < 0.1
    softer = measure(np.concatenate([quiet(0.3), voice(130, 1.0, level=0.05), quiet(0.3)]))
    assert t.loud - softer.loud == pytest.approx(12, abs=1)


def test_no_tone_from_silence_or_too_little():
    assert measure(quiet(1.0)) is None
    assert measure(voice(130, 0.1)) is None
    assert measure(voice(130, 1.0), rate=8000) is None


def test_unvoiced_frames_have_no_pitch():
    frames = np.random.default_rng(2).standard_normal((5, 640)).astype(np.float32) * 0.1
    assert np.isnan(yin_pitch(frames)).sum() >= 4


def test_tone_json_uses_the_app_names():
    j = measure(np.concatenate([voice(130, 1.0), quiet(0.4), voice(130, 1.0)])).to_json()
    assert set(j) == {"speech", "loud", "pitch", "range", "pauses", "pauseSeconds"}


# ---- voiceprints ----


def test_judge_by_thresholds():
    me = Profile(unit(np.array([1.0, 0, 0])), you=0.5, other=0.3)
    assert judge(np.array([1.0, 0.1, 0]), me).verdict == "you"
    assert judge(np.array([0.4, 1.0, 0]), me).verdict == "unsure"  # cos = 0.37
    assert judge(np.array([0.0, 1.0, 0]), me).verdict == "other"


def test_the_judge_needs_a_voiceprint_and_enough_speech():
    j = SpeakerJudge(FakeSpeaker())
    audio = voice(120, 2.0)
    assert j.check(audio, 2.0) is None  # nobody enrolled
    j.set_profile(list(FakeSpeaker().embed(voice(120, 2.0))))
    assert j.check(audio, 2.0).verdict == "you"
    assert j.check(voice(240, 2.0), 2.0).verdict == "other"
    assert j.check(audio, 0.6) is None  # a "嗯" says too little
    j.set_profile(None)
    assert j.check(audio, 2.0) is None


@pytest.mark.parametrize("bad", [[0.1] * 4, [float("nan")] * 192])
def test_not_a_voiceprint(bad):
    with pytest.raises(ValueError):
        SpeakerJudge(FakeSpeaker()).set_profile(bad)


def test_thresholds_must_be_in_order():
    with pytest.raises(ValueError):
        SpeakerJudge(FakeSpeaker()).set_profile([1.0] * 192, you=0.2, other=0.4)


def test_a_model_that_is_not_ready_judges_nothing():
    j = SpeakerJudge(SpeakerModel(Path("/nonexistent/model.onnx")))
    j.set_profile([1.0] * 192)
    assert j.check(voice(120, 2.0), 2.0) is None


def test_speaker_model_download_is_checked(tmp_path):
    data = b"onnx bytes"

    class Resp:
        def raise_for_status(self):
            pass

        def iter_content(self, n):
            yield data

    urls = []

    def get(url, **kw):
        urls.append(url)
        return Resp()

    layout = Layout.at(tmp_path)
    bad = (("https://a.example/m.onnx", "0" * 64), ("https://b.example/m.onnx", "1" * 64))
    with pytest.raises(RuntimeError, match=r"a\.example: .*checksum.*; b\.example: "):
        assets.fetch_speaker_model(layout, get=get, sources=bad)
    assert urls == [u for u, _ in bad]  # tried every source
    assert not layout.speaker_model.exists() and not list(layout.speaker_model.parent.glob(".model.*"))
    # each source is checked against its own checksum: the second one is right here
    urls.clear()
    good = (bad[0], ("https://b.example/m.onnx", hashlib.sha256(data).hexdigest()))
    path = assets.fetch_speaker_model(layout, get=get, sources=good)
    assert path.read_bytes() == data and len(urls) == 2
    assert assets.fetch_speaker_model(layout, get=None) == path  # already there: no download


def test_speaker_model_comes_from_github_first():
    hosts = [u.split("/")[2] for u, _ in assets.SPEAKER_MODEL_SOURCES]
    assert hosts == ["github.com", "huggingface.co", "hf-mirror.com"]  # GitHub: where speech recognition comes from
    assert all(u.endswith("/" + assets.SPEAKER_MODEL_FILE) for u, _ in assets.SPEAKER_MODEL_SOURCES)
    assert all(len(h) == 64 for _, h in assets.SPEAKER_MODEL_SOURCES)


class _BrokenSherpa:
    """sherpa_onnx as it behaves with a model file that is cut short"""

    class SpeakerEmbeddingExtractorConfig:
        def __init__(self, model, num_threads):
            pass

        def validate(self):
            return True

    class SpeakerEmbeddingExtractor:
        def __init__(self, config):
            raise RuntimeError("Load model from m.onnx failed:Protobuf parsing failed.")


def test_a_damaged_speaker_model_is_dropped_and_can_be_fetched_again(tmp_path, monkeypatch):
    monkeypatch.setitem(sys.modules, "sherpa_onnx", _BrokenSherpa)
    model = tmp_path / "voiceprint" / "m.onnx"
    fetched = []

    def fetch():
        fetched.append(1)
        model.parent.mkdir(parents=True, exist_ok=True)
        model.write_bytes(b"not a model")

    m = SpeakerModel(model, fetch=fetch)
    m.start_loading().join()
    assert m.state == "error" and m.error and not model.exists()  # gone, so the next try downloads afresh
    assert m.retry() is True
    for _ in range(500):  # the retry runs on its own thread
        if len(fetched) == 2 and m.state == "error":
            break
        time.sleep(0.01)
    assert len(fetched) == 2 and m.state == "error"
    m.state = "ready"
    assert m.retry() is False  # nothing to retry


def test_without_sherpa_the_speaker_model_file_is_kept(tmp_path, monkeypatch):
    monkeypatch.setitem(sys.modules, "sherpa_onnx", None)  # import fails
    model = tmp_path / "m.onnx"
    model.write_bytes(b"a model")
    m = SpeakerModel(model)
    m.start_loading().join()
    assert m.state == "error" and "sherpa" in m.error and model.exists()


def test_a_failed_download_says_why():
    def fetch():
        raise RuntimeError("could not download the voiceprint model (github.com: ConnectionError: refused)")

    m = SpeakerModel(Path("/nonexistent/voiceprint/m.onnx"), fetch=fetch)
    m.start_loading().join()
    assert m.state == "error" and "github.com" in m.error


def test_real_speaker_model_if_present():
    model = Layout.at(None).speaker_model
    if not model.is_file():
        pytest.skip("voiceprint model not downloaded")
    m = SpeakerModel(model)
    m.start_loading().join()
    a = m.embed(voice(120, 2.0))
    assert a.shape[0] >= 128 and abs(float(np.linalg.norm(a)) - 1) < 1e-3


# ---- emotion2vec ----


def test_top_label_keeps_the_english_name():
    labels = ["生气/angry", "厌恶/disgusted", "恐惧/fearful", "开心/happy", "中立/neutral", "其他/other", "难过/sad", "吃惊/surprised", "<unk>"]
    scores = [0.01, 0.0, 0.0, 0.1, 0.8, 0.0, 0.09, 0.0, 0.0]
    assert top_label(labels, scores) == Emotion2("neutral", 0.8)
    assert top_label(labels, [0] * 8 + [1]) == Emotion2("unknown", 1.0)
    assert top_label([], []) is None


def test_emotion_model_without_files_or_package_is_not_ready(tmp_path):
    m = Emotion2Vec(tmp_path / "none")
    m.start_loading().join()
    assert m.state == "missing" and m.classify(voice(120, 2.0)) is None


def test_emotion_model_download_tries_the_mirror(tmp_path):
    calls = []

    def downloader(repo, name, local_dir, endpoint):
        calls.append((name, endpoint))
        if endpoint is None:
            raise OSError("blocked")
        Path(local_dir).mkdir(parents=True, exist_ok=True)
        (Path(local_dir) / name).write_text("x")
        return str(Path(local_dir) / name)

    dest = fetch_emotion_model(tmp_path / "e2v", downloader=downloader)
    assert (dest / "model.pt").is_file() and (dest / "config.yaml").is_file()
    assert calls[0] == ("model.pt", None) and calls[-1][1] == "https://hf-mirror.com"


# ---- the service ----


def app(speaker=True, emotion=None, text="我回来了。"):
    return TestClient(create_app(FakeEngine(), TOKEN, FakeStt(text), speaker=SpeakerJudge(FakeSpeaker()) if speaker else None,
                                 emotion=emotion))


def test_stt_says_how_it_sounded():
    c = app()
    body = c.post("/stt", content=to_pcm(np.concatenate([quiet(0.3), voice(120, 1.5), quiet(0.3)])), headers=AUTH).json()
    assert body["text"] == "我回来了。" and abs(body["tone"]["pitch"] - 120) < 2
    assert body["speaker"] is None and body["emotion2"] is None  # nobody enrolled, no emotion model


def test_enrol_then_recognise_him_and_someone_else():
    c = app()
    health = c.get("/health", headers=AUTH).json()
    assert health["speaker"] == "ready" and health["voiceprint"] is False and health["emotion2"] == "off"
    r = c.post("/speaker/embed", content=to_pcm(voice(120, 2.0)), headers=AUTH)
    assert r.status_code == 200 and abs(r.json()["speech"] - 2.0) < 0.1
    assert c.post("/speaker/profile", json={"embedding": r.json()["embedding"], "you": 0.6, "other": 0.3}, headers=AUTH).status_code == 204
    assert c.get("/health", headers=AUTH).json()["voiceprint"] is True
    me = c.post("/stt", content=to_pcm(voice(125, 2.0)), headers=AUTH).json()["speaker"]
    assert me["verdict"] == "you" and me["score"] > 0.9
    other = c.post("/stt", content=to_pcm(voice(250, 2.0)), headers=AUTH).json()["speaker"]
    assert other["verdict"] == "other"
    assert c.post("/speaker/profile", json={"embedding": None}, headers=AUTH).status_code == 204
    assert c.post("/stt", content=to_pcm(voice(125, 2.0)), headers=AUTH).json()["speaker"] is None


def test_enrolment_needs_a_real_sentence():
    c = app()
    assert c.post("/speaker/embed", content=to_pcm(voice(120, 0.5)), headers=AUTH).status_code == 422
    assert c.post("/speaker/embed?rate=8000", content=to_pcm(voice(120, 2.0)), headers=AUTH).status_code == 400
    assert c.post("/speaker/profile", json={"embedding": [0.1] * 4}, headers=AUTH).status_code == 400
    assert c.post("/speaker/embed", content=to_pcm(voice(120, 2.0))).status_code == 401


def test_without_voiceprints():
    c = app(speaker=False)
    assert c.post("/speaker/embed", content=to_pcm(voice(120, 2.0)), headers=AUTH).status_code == 503
    assert c.post("/speaker/profile", json={"embedding": None}, headers=AUTH).status_code == 503
    assert c.get("/health", headers=AUTH).json()["speaker"] == "off"
    assert c.post("/speaker/retry", headers=AUTH).status_code == 204  # nothing to retry, no harm


def test_health_says_why_the_voiceprint_model_failed_and_it_can_be_retried():
    class Broken:
        state = "error"
        error = "RuntimeError: could not download the voiceprint model (github.com: timed out)"
        retried = 0

        def retry(self):
            self.retried += 1
            self.state = "downloading"
            return True

        def embed(self, audio, sample_rate=16000):
            raise AssertionError("not ready")

    model = Broken()
    c = TestClient(create_app(FakeEngine(), TOKEN, FakeStt("x"), speaker=SpeakerJudge(model)))
    health = c.get("/health", headers=AUTH).json()
    assert health["speaker"] == "error" and "github.com" in health["speakerError"]
    assert c.post("/speaker/retry").status_code == 401
    assert c.post("/speaker/retry", headers=AUTH).status_code == 204 and model.retried == 1
    assert c.get("/health", headers=AUTH).json()["speaker"] == "downloading"
    assert app().get("/health", headers=AUTH).json()["speakerError"] is None


def test_second_opinion_on_emotion():
    fake = FakeEmotion("sad", 0.7)
    c = app(emotion=fake)
    body = c.post("/stt", content=to_pcm(voice(120, 1.5)), headers=AUTH).json()
    assert body["emotion2"] == {"label": "sad", "score": 0.7}
    c.post("/stt/warm", headers=AUTH)
    assert fake.warmed == 1
    assert c.get("/health", headers=AUTH).json()["emotion2"] == "ready"
    # silence: no words, no second opinion
    assert c.post("/stt", content=to_pcm(quiet(1.5)), headers=AUTH).json()["emotion2"] is None
