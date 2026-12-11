"""POST /presets/make: a pre-made line is said, listened to, tried again when wrong, and kept as FLAC."""

import soundfile as sf
from fastapi.testclient import TestClient

from phrolova_voice.engine import FakeEngine
from phrolova_voice.server import TOKEN_HEADER, create_app, length_ok, plain, score
from phrolova_voice.stt import FakeStt

TOKEN = "test-token"
AUTH = {TOKEN_HEADER: TOKEN}
STEM = "0123456789ab"


def client(tmp_path, stt=None, engine=None):
    return TestClient(create_app(engine or FakeEngine(seconds_per_char=0.1), TOKEN, stt, presets_dir=tmp_path / "presets"))


def test_scoring():
    assert plain("……别碰，乐谱。") == "别碰乐谱"
    assert score("……别碰。", "别碰") == 1.0
    assert score("别碰乐谱", "") == 0.0
    assert 0.4 < score("别碰乐谱", "别动乐谱") < 1.0
    assert score("……", "") == 1.0
    assert length_ok("别碰", 0.8) and not length_ok("别碰", 0.2) and not length_ok("别碰", 9.0)


def test_writes_a_lossless_take(tmp_path):
    r = client(tmp_path, FakeStt("别碰乐谱。")).post(
        "/presets/make", json={"stem": STEM, "text": "……别碰乐谱。", "emotion": "不悦"}, headers=AUTH)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] and body["checked"] and body["attempts"] == 1 and body["score"] == 1.0
    path = tmp_path / "presets" / f"{STEM}.flac"
    info = sf.info(str(path))
    assert info.format == "FLAC" and info.subtype == "PCM_16" and info.samplerate == 32000 and info.channels == 1
    assert abs(info.duration - body["seconds"]) < 0.01
    assert not list((tmp_path / "presets").glob(".*.tmp"))


def test_tries_again_and_keeps_the_best_when_it_never_comes_out_right(tmp_path):
    engine = FakeEngine(seconds_per_char=0.1)
    r = client(tmp_path, FakeStt("完全不一样的话"), engine).post(
        "/presets/make", json={"stem": STEM, "text": "别碰乐谱。", "attempts": 3}, headers=AUTH)
    body = r.json()
    assert r.status_code == 200 and not body["ok"] and body["attempts"] == 3 and body["heard"] == "完全不一样的话"
    assert len(engine.calls) == 3
    assert (tmp_path / "presets" / f"{STEM}.flac").exists()


def test_later_takes_read_sentence_ends_inside_the_line_as_commas(tmp_path):
    engine = FakeEngine(seconds_per_char=0.05, language="en")
    text = "All right. I'll take my exit for now."
    r = client(tmp_path, FakeStt("All right."), engine).post(
        "/presets/make", json={"stem": STEM, "text": text, "attempts": 3}, headers=AUTH)
    assert r.status_code == 200 and not r.json()["ok"]
    assert [c["text"] for c in engine.calls] == [text] + ["All right, I'll take my exit for now."] * 2


def test_without_a_recogniser_or_with_check_off_only_the_length_counts(tmp_path):
    r = client(tmp_path).post("/presets/make", json={"stem": STEM, "text": "别碰乐谱。"}, headers=AUTH)
    assert r.json()["ok"] and not r.json()["checked"]
    r = client(tmp_path, FakeStt("完全不一样")).post("/presets/make", json={"stem": STEM, "text": "别碰乐谱。", "check": False}, headers=AUTH)
    assert r.json()["ok"] and not r.json()["checked"]


def test_rejects_bad_names_and_needs_a_folder_and_a_voice(tmp_path):
    c = client(tmp_path)
    for stem in ["../etc/passwd", "0123456789AB", "0123", ""]:
        assert c.post("/presets/make", json={"stem": stem, "text": "你好"}, headers=AUTH).status_code == 422
    assert c.post("/presets/make", json={"stem": STEM, "text": "你好"}).status_code == 401
    nofolder = TestClient(create_app(FakeEngine(), TOKEN))
    assert nofolder.post("/presets/make", json={"stem": STEM, "text": "你好"}, headers=AUTH).status_code == 501
    loading = TestClient(create_app(FakeEngine(load_delay=60), TOKEN, presets_dir=tmp_path))
    assert loading.post("/presets/make", json={"stem": STEM, "text": "你好"}, headers=AUTH).status_code == 503


def test_an_english_line_is_made_by_the_english_voice_only(tmp_path):
    english = FakeEngine(seconds_per_char=0.05, language="en")
    c = client(tmp_path, FakeStt("Don't touch my hair."), english)
    r = c.post("/presets/make", json={"stem": STEM, "text": "Don't touch my hair.", "language": "en"}, headers=AUTH)
    assert r.status_code == 200, r.text
    assert r.json()["ok"] and r.json()["score"] == 1.0
    assert c.post("/presets/make", json={"stem": STEM, "text": "别碰乐谱。", "language": "zh"}, headers=AUTH).status_code == 409
    chinese = client(tmp_path)
    assert chinese.post("/presets/make", json={"stem": STEM, "text": "Hello there.", "language": "en"}, headers=AUTH).status_code == 409
    assert chinese.post("/presets/make", json={"stem": STEM, "text": "你好", "language": "fr"}, headers=AUTH).status_code == 422
