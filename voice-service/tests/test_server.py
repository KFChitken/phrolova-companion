import base64
import json
import threading
import time

import pytest
from fastapi.testclient import TestClient

from phrolova_voice.engine import Chunk, FakeEngine
from phrolova_voice.server import TOKEN_HEADER, create_app

TOKEN = "test-token"
AUTH = {TOKEN_HEADER: TOKEN}


def client_for(engine):
    return TestClient(create_app(engine, TOKEN))


def read_lines(resp):
    return [json.loads(line) for line in resp.iter_lines() if line]


def test_requires_token():
    c = client_for(FakeEngine())
    assert c.get("/health").status_code == 401
    assert c.get("/health", headers={TOKEN_HEADER: "nope"}).status_code == 401
    assert c.post("/tts/stream", json={"text": "你好"}).status_code == 401


def test_cors_preflight_passes_without_token():
    c = client_for(FakeEngine())
    r = c.options("/tts/stream", headers={
        "Origin": "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": f"{TOKEN_HEADER.lower()},content-type",
    })
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] in ("*", "http://localhost:5173")


def test_health():
    r = client_for(FakeEngine()).get("/health", headers=AUTH)
    assert r.status_code == 200
    body = r.json()
    assert body["state"] == "ready" and body["engine"] == "fake" and body["error"] is None


def test_create_app_needs_a_token():
    with pytest.raises(ValueError):
        create_app(FakeEngine(), "")


def test_stream_format():
    engine = FakeEngine(seconds_per_char=0.1, chars_per_chunk=4)
    text = "你来了，我在这里。"
    with client_for(engine).stream("POST", "/tts/stream", json={"text": text, "emotion": "微笑"}, headers=AUTH) as r:
        assert r.status_code == 200
        assert r.headers["content-type"].startswith("application/x-ndjson")
        lines = read_lines(r)
    audio = [l for l in lines if l["type"] == "audio"]
    end = lines[-1]
    assert end["type"] == "end" and len(audio) == 3
    samples = sum(len(base64.b64decode(a["pcm"])) // 2 for a in audio)
    assert samples == audio[0]["sampleRate"] * 0.1 * len(text)
    assert abs(end["audioSeconds"] - 0.1 * len(text)) < 0.01
    subs = [s for a in audio for s in a["subtitles"]]
    assert [s["index"] for s in subs] == list(range(len(text)))
    assert subs[0]["viseme"] == "i" and subs[3]["viseme"] is None
    assert engine.calls[-1] == {"text": text, "emotion": "微笑", "speed": 1.0}


def test_unspeakable_text_ends_with_no_audio():
    with client_for(FakeEngine()).stream("POST", "/tts/stream", json={"text": "……"}, headers=AUTH) as r:
        lines = read_lines(r)
    assert lines == [{"type": "end", "audioSeconds": 0.0, "firstAudioMs": None, "totalMs": lines[0]["totalMs"]}]


@pytest.mark.parametrize("body", [{"text": ""}, {"text": "好" * 501}, {"text": "好", "speed": 3}, {}])
def test_rejects_bad_requests(body):
    r = client_for(FakeEngine()).post("/tts/stream", json=body, headers=AUTH)
    assert r.status_code == 422


def test_503_while_loading():
    engine = FakeEngine(load_delay=60)
    c = client_for(engine)
    assert c.get("/health", headers=AUTH).json()["state"] == "loading"
    assert c.post("/tts/stream", json={"text": "你好"}, headers=AUTH).status_code == 503


class BrokenEngine(FakeEngine):
    def stream(self, text, emotion=None, speed=1.0, cancel=None):
        yield Chunk(b"\x00\x00" * 320, 32000, [])
        raise RuntimeError("model exploded")


def test_engine_error_becomes_error_line():
    with client_for(BrokenEngine()).stream("POST", "/tts/stream", json={"text": "你好"}, headers=AUTH) as r:
        lines = read_lines(r)
    assert [l["type"] for l in lines] == ["audio", "error"]
    assert "model exploded" in lines[-1]["message"]


class SlowEngine(FakeEngine):
    def __init__(self):
        super().__init__()
        self.cancelled = threading.Event()
        self.produced = 0

    def stream(self, text, emotion=None, speed=1.0, cancel=None):
        for _ in range(200):
            if cancel.is_set():
                self.cancelled.set()
                return
            self.produced += 1
            yield Chunk(b"\x00\x00" * 320, 32000, [])
            time.sleep(0.02)


def test_closing_the_connection_cancels_synthesis():
    engine = SlowEngine()
    with client_for(engine).stream("POST", "/tts/stream", json={"text": "你好"}, headers=AUTH) as r:
        it = r.iter_lines()
        assert json.loads(next(it))["type"] == "audio"
    assert engine.cancelled.wait(3), "synthesis kept running after the client left"
    assert engine.produced < 200
