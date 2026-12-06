"""Speech recognition: the /stt endpoint, the model download, and (if present) the real model."""

import hashlib
import io
import os
import tarfile
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from phrolova_voice import assets
from phrolova_voice.engine import FakeEngine
from phrolova_voice.paths import Layout
from phrolova_voice.server import TOKEN_HEADER, create_app
from phrolova_voice.stt import FakeStt, SttEngine, _tag

TOKEN = "test-token"
AUTH = {TOKEN_HEADER: TOKEN}


def pcm(seconds, level=0.3, rate=16000):
    x = np.arange(int(seconds * rate)) / rate
    return (level * np.sin(2 * np.pi * 220 * x) * 32767).astype("<i2").tobytes()


def test_tags_lose_their_brackets():
    assert _tag("<|HAPPY|>") == "HAPPY"
    assert _tag("") is None and _tag(None) is None


def test_stt_hears_speech_and_not_silence():
    c = TestClient(create_app(FakeEngine(), TOKEN, FakeStt("你好。")))
    r = c.post("/stt", content=pcm(1.0), headers=AUTH)
    assert r.status_code == 200
    body = r.json()
    assert body["text"] == "你好。" and body["emotion"] == "HAPPY" and body["seconds"] == 1.0
    assert c.post("/stt", content=pcm(1.0, level=0.0), headers=AUTH).json()["text"] == ""


def test_stt_needs_the_token_and_a_model():
    c = TestClient(create_app(FakeEngine(), TOKEN, None))
    assert c.post("/stt", content=pcm(0.5)).status_code == 401
    assert c.post("/stt", content=pcm(0.5), headers=AUTH).status_code == 503
    assert c.get("/health", headers=AUTH).json()["stt"] == "off"


def test_stt_refuses_too_much_audio_and_odd_rates():
    c = TestClient(create_app(FakeEngine(), TOKEN, FakeStt()))
    assert c.post("/stt?rate=16000", content=pcm(61), headers=AUTH).status_code == 413
    assert c.post("/stt?rate=1000", content=pcm(1), headers=AUTH).status_code == 400


def test_health_reports_stt_state():
    stt = SttEngine(Path("/nonexistent"))
    c = TestClient(create_app(FakeEngine(), TOKEN, stt))
    assert c.get("/health", headers=AUTH).json()["stt"] == "missing"


def package(files: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:bz2") as tar:
        for name, data in files.items():
            info = tarfile.TarInfo(f"sherpa-onnx-sense-voice/{name}")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


class FakeResponse:
    def __init__(self, data):
        self.data = data

    def raise_for_status(self):
        pass

    def iter_content(self, n):
        for i in range(0, len(self.data), n):
            yield self.data[i : i + n]


def test_fetch_stt_model_unpacks_only_the_model(tmp_path):
    data = package({"model.int8.onnx": b"onnx", "tokens.txt": b"tok", "test_wavs/zh.wav": b"RIFF", "README.md": b"x"})
    layout = Layout(tmp_path)
    calls = []

    def get(url, **kw):
        calls.append(url)
        return FakeResponse(data)

    assets.fetch_stt_model(layout, get=get, url="https://x/p.tar.bz2", sha256=hashlib.sha256(data).hexdigest())
    assert sorted(p.name for p in layout.stt_models.iterdir()) == ["model.int8.onnx", "tokens.txt"]
    assert assets.stt_installed(layout)
    assets.fetch_stt_model(layout, get=get)  # already there: no download
    assert len(calls) == 1


def test_fetch_stt_model_rejects_a_damaged_download(tmp_path):
    data = package({"model.int8.onnx": b"onnx", "tokens.txt": b"tok"})
    layout = Layout(tmp_path)
    with pytest.raises(ValueError, match="checksum"):
        assets.fetch_stt_model(layout, get=lambda url, **kw: FakeResponse(data), sha256="0" * 64)
    assert not assets.stt_installed(layout)
    assert list(layout.stt_models.iterdir()) == []


def test_warm_reaches_the_recogniser():
    stt = FakeStt()
    c = TestClient(create_app(FakeEngine(), TOKEN, stt))
    assert c.post("/stt/warm", headers=AUTH).status_code == 204
    assert stt.warmed == 1
    assert TestClient(create_app(FakeEngine(), TOKEN, None)).post("/stt/warm", headers=AUTH).status_code == 204


def test_stt_engine_is_ready_once_the_model_is_on_disk_and_loads_on_first_use(tmp_path):
    for name in ("model.int8.onnx", "tokens.txt"):
        (tmp_path / name).write_bytes(b"x")
    stt = SttEngine(tmp_path)
    stt.start_loading().join(5)
    assert stt.state == "ready" and stt._rec is None  # nothing loaded (600 MB) until someone talks


def test_stt_engine_fetches_a_missing_model(tmp_path):
    fetched = []

    def fetch():
        fetched.append(1)
        for name in ("model.int8.onnx", "tokens.txt"):
            (tmp_path / name).write_bytes(b"x")

    stt = SttEngine(tmp_path, fetch=fetch)
    stt.start_loading().join(5)
    assert fetched == [1] and stt.state == "ready"


def test_stt_engine_without_a_model_or_a_way_to_fetch_it_stays_missing(tmp_path):
    stt = SttEngine(tmp_path)
    stt.start_loading().join(5)
    assert stt.state == "missing"
    with pytest.raises(RuntimeError):
        stt.transcribe(pcm(0.5))


@pytest.mark.skipif(not os.environ.get("PHROLOVA_STT_MODEL_DIR"), reason="set PHROLOVA_STT_MODEL_DIR to a SenseVoice model")
def test_real_model_hears_the_sample():
    import soundfile as sf

    model_dir = Path(os.environ["PHROLOVA_STT_MODEL_DIR"])
    stt = SttEngine(model_dir)
    stt.start_loading().join(60)
    assert stt.state == "ready", stt.error
    stt.warm()
    audio, rate = sf.read(model_dir / "test_wavs" / "zh.wav", dtype="int16")
    heard = stt.transcribe(audio.tobytes(), rate)
    assert "下午5点" in heard.text and heard.lang == "zh" and heard.emotion
