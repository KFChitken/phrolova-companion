"""「常开耳朵」: the wake word endpoint, its keywords, and the model download (no real model needed)."""

import hashlib
import io
import tarfile

import numpy as np
from fastapi.testclient import TestClient

from phrolova_voice.engine import FakeEngine
from phrolova_voice.server import TOKEN_HEADER, create_app
from phrolova_voice.wake import (
    THRESHOLDS,
    WAKE_FILES,
    WAKE_NAME,
    FakeWake,
    WakeSessions,
    fetch_wake_model,
    keywords_for,
    wake_installed,
)

AUTH = {TOKEN_HEADER: "t"}


def pcm(seconds: float, loud: bool = True) -> bytes:
    n = int(16000 * seconds)
    if not loud:
        return np.zeros(n, dtype=np.int16).tobytes()
    t = np.arange(n) / 16000
    return (np.sin(2 * np.pi * 220 * t) * 8000).astype(np.int16).tobytes()


def client(wake=None):
    return TestClient(create_app(FakeEngine(), "t", wake=wake))


def test_keywords_spell_her_name_with_the_threshold_of_each_sensitivity():
    kw = keywords_for("normal")
    assert kw.split("/") == [f"f ú l uò l uò #{THRESHOLDS['normal']} @弗洛洛", f"f ú l uò l uo #{THRESHOLDS['normal']} @弗洛洛"]
    assert f"#{THRESHOLDS['high']}" in keywords_for("high")
    assert THRESHOLDS["high"] < THRESHOLDS["normal"] < THRESHOLDS["low"]
    # anything else is normal
    assert keywords_for("loud") == kw


def test_feed_hears_her_name_once_and_says_nothing_of_the_rest():
    c = client(WakeSessions(FakeWake(after=1.0)))
    quiet = c.post("/wake/feed?session=a", content=pcm(1.5, loud=False), headers=AUTH).json()
    assert quiet == {"state": "ready", "error": None, "hits": []}
    first = c.post("/wake/feed?session=a", content=pcm(0.6), headers=AUTH).json()
    assert first["hits"] == []
    second = c.post("/wake/feed?session=a", content=pcm(0.6), headers=AUTH).json()
    assert second["hits"] == [WAKE_NAME]
    assert c.post("/wake/feed?session=a", content=pcm(1.0), headers=AUTH).json()["hits"] == []
    # starting over gives a new stream
    assert c.post("/wake/reset?session=a", headers=AUTH).status_code == 204
    assert c.post("/wake/feed?session=a", content=pcm(1.2), headers=AUTH).json()["hits"] == [WAKE_NAME]
    assert c.get("/health", headers=AUTH).json()["wake"] == "ready"


def test_feed_limits():
    c = client(WakeSessions(FakeWake()))
    assert c.post("/wake/feed", content=pcm(2.5), headers=AUTH).status_code == 413
    assert c.post("/wake/feed", content=b"\x00", headers=AUTH).status_code == 413
    assert c.post("/wake/feed?session=", content=pcm(0.1), headers=AUTH).status_code == 400
    assert c.post("/wake/feed", content=pcm(0.1)).status_code == 401
    assert client(None).post("/wake/feed", content=pcm(0.1), headers=AUTH).status_code == 503


def test_a_changed_sensitivity_starts_a_new_stream():
    s = WakeSessions(FakeWake(after=0.5))
    samples = np.frombuffer(pcm(0.3), dtype=np.int16).astype(np.float32) / 32768
    assert s.feed("a", "normal", samples)["hits"] == []
    # the new stream has heard nothing yet
    assert s.feed("a", "high", samples)["hits"] == []
    assert s.feed("a", "high", samples)["hits"] == [WAKE_NAME]


class FakeLoader:
    """A model that is still downloading"""

    def __init__(self):
        self.state = "off"
        self.error = None

    def start_loading(self):
        self.state = "loading"


def test_the_model_loads_the_first_time_it_is_fed():
    loader = FakeLoader()
    s = WakeSessions(loader)
    assert s.feed("a", "normal", np.zeros(1600, dtype=np.float32)) == {"state": "loading", "error": None, "hits": []}
    assert loader.state == "loading"


def test_starting_over_tries_a_failed_model_again():
    loader = FakeLoader()
    loader.state, loader.error = "error", "ConnectionError: no network"
    s = WakeSessions(loader)
    assert s.feed("a", "normal", np.zeros(1600, dtype=np.float32))["state"] == "error"
    s.reset("a")  # the app does this when its listening window opens (ears switched on again)
    assert loader.state == "loading"
    loader.state = "ready"
    s.reset("a")
    assert loader.state == "ready"  # nothing to retry


def _package(files: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:bz2") as tar:
        for name, data in files.items():
            info = tarfile.TarInfo(f"sherpa-onnx-kws/{name}")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


class Resp:
    def __init__(self, data: bytes):
        self.data = data

    def raise_for_status(self):
        pass

    def iter_content(self, n):
        for i in range(0, len(self.data), n):
            yield self.data[i:i + n]


def test_download_checks_the_checksum_and_keeps_only_the_files_it_needs(tmp_path):
    data = _package({**{f: b"x" * 10 for f in WAKE_FILES}, "README.md": b"hi", "test_wavs/3.wav": b"RIFF"})
    good = hashlib.sha256(data).hexdigest()
    d = tmp_path / "wake"
    try:
        fetch_wake_model(d, get=lambda *a, **k: Resp(data), sha256="0" * 64)
        raise AssertionError("a damaged download must fail")
    except ValueError:
        pass
    assert not wake_installed(d)
    fetch_wake_model(d, get=lambda *a, **k: Resp(data), sha256=good)
    assert wake_installed(d)
    assert sorted(p.name for p in d.iterdir()) == sorted(WAKE_FILES)
    # already there: nothing is fetched
    fetch_wake_model(d, get=lambda *a, **k: (_ for _ in ()).throw(AssertionError("fetched again")), sha256=good)
