"""Her name as a wake word (「常开耳朵」, off unless he turns it on).

While it is on, the app streams the microphone here in short pieces, and a tiny keyword spotter (sherpa-onnx's
Zipformer trained on WenetSpeech, about 3.3M parameters, pinyin units) listens for 「弗洛洛」. Nothing is
recognised or kept but that one word: the audio is dropped as soon as it has been looked at. When she hears it,
the app starts listening for one sentence, as the listening shortcut does.

The model is downloaded the first time (about 33 MB packed, 5 MB used) and checked against its checksum.
"""

from __future__ import annotations

import logging
import os
import tempfile
import threading
from pathlib import Path
from typing import Callable

import numpy as np

log = logging.getLogger(__name__)

WAKE_PACKAGE_URL = (
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/"
    "sherpa-onnx-kws-zipformer-wenetspeech-3.3M-2024-01-01.tar.bz2"
)
WAKE_PACKAGE_SHA256 = "b2f7c89690dc8ce4c6ed6afeab7cd800c36ad1421fb6b6302b4a4b194cf7f35f"
WAKE_FILES = (
    "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
    "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
    "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
    "tokens.txt",
)
WAKE_RATE = 16000
#: At most this much audio in one piece
MAX_FEED_SECONDS = 2.0

#: Her name in the model's units (initials and finals with tones), as said with a full or a light last syllable
WAKE_TOKENS = ("f ú l uò l uò", "f ú l uò l uo")
WAKE_NAME = "弗洛洛"
#: How sure the spotter must be: a lower threshold wakes her more easily, and by mistake more often
THRESHOLDS = {"low": 0.35, "normal": 0.25, "high": 0.15}


def keywords_for(sensitivity: str) -> str:
    """The keywords of one stream: each spelling of her name, with the threshold for this sensitivity."""
    t = THRESHOLDS.get(sensitivity, THRESHOLDS["normal"])
    return "/".join(f"{tokens} #{t} @{WAKE_NAME}" for tokens in WAKE_TOKENS)


def wake_installed(model_dir: Path) -> bool:
    return all((model_dir / f).is_file() and (model_dir / f).stat().st_size > 0 for f in WAKE_FILES)


def fetch_wake_model(model_dir: Path, get: Callable[..., object] | None = None, url: str = WAKE_PACKAGE_URL,
                     sha256: str = WAKE_PACKAGE_SHA256) -> Path:
    """Download the wake word model unless it is already there."""
    import hashlib
    import tarfile

    from .assets import _atomic_copy

    if wake_installed(model_dir):
        return model_dir
    if get is None:
        import requests

        get = requests.get
    model_dir.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=model_dir, prefix=".package.", suffix=".tar.bz2")
    try:
        digest = hashlib.sha256()
        log.info("downloading the wake word model: %s", url)
        with os.fdopen(fd, "wb") as f:
            resp = get(url, timeout=60, stream=True)
            resp.raise_for_status()  # type: ignore[attr-defined]
            for block in resp.iter_content(1 << 20):  # type: ignore[attr-defined]
                digest.update(block)
                f.write(block)
        if digest.hexdigest() != sha256:
            raise ValueError("the wake word model download is damaged (checksum mismatch)")
        with tarfile.open(tmp, "r:bz2") as tar:
            for member in tar.getmembers():
                name = member.name.rsplit("/", 1)[-1]
                if name in WAKE_FILES and member.isfile():
                    src = tar.extractfile(member)
                    if src is not None:
                        _atomic_copy(src, model_dir / name)
        if not wake_installed(model_dir):
            raise ValueError("the wake word package did not contain the model")
        return model_dir
    finally:
        Path(tmp).unlink(missing_ok=True)


class WakeModel:
    """The keyword spotter, loaded (and downloaded) in the background the first time it is fed."""

    def __init__(self, model_dir: Path, fetch: Callable[[], object] | None = None, threads: int = 1):
        self.model_dir = model_dir
        self.fetch = fetch
        self.threads = threads
        self.state = "off"
        self.error: str | None = None
        self._spotter = None
        self._lock = threading.Lock()

    def start_loading(self) -> None:
        with self._lock:
            if self.state in ("loading", "ready"):
                return
            self.state = "loading"
            self.error = None
        threading.Thread(target=self._load, name="wake-load", daemon=True).start()

    def _load(self) -> None:
        try:
            if self.fetch is not None:
                self.fetch()
            import sherpa_onnx

            d = self.model_dir
            # the keywords file is a fallback only: every stream brings its own (see keywords_for)
            kw = d / "wake-keywords.txt"
            kw.write_text(keywords_for("normal").replace("/", "\n") + "\n", encoding="utf-8")
            self._spotter = sherpa_onnx.KeywordSpotter(
                tokens=str(d / WAKE_FILES[3]),
                encoder=str(d / WAKE_FILES[0]),
                decoder=str(d / WAKE_FILES[1]),
                joiner=str(d / WAKE_FILES[2]),
                keywords_file=str(kw),
                num_threads=self.threads,
            )
            self.state = "ready"
            log.info("wake word model ready")
        except Exception as err:  # noqa: BLE001 - shown to him in the app
            log.exception("the wake word model failed to load")
            self.error = f"{type(err).__name__}: {err}"
            self.state = "error"

    def create_stream(self, sensitivity: str):
        return self._spotter.create_stream(keywords_for(sensitivity))

    def feed(self, stream, samples: np.ndarray) -> list[str]:
        """Feeds audio to a stream; the words it heard (her name, each time)"""
        spotter = self._spotter
        stream.accept_waveform(WAKE_RATE, samples)
        hits: list[str] = []
        while spotter.is_ready(stream):
            spotter.decode_stream(stream)
            word = spotter.get_result(stream)
            if word:
                hits.append(word)
                # the spotter must start over after a hit, or it says the same word again
                spotter.reset_stream(stream)
        return hits


class FakeWake:
    """Tests: no model; hears her name once the stream has had `after` seconds of audio louder than a whisper."""

    def __init__(self, after: float = 1.0):
        self.after = after
        self.state = "off"
        self.error: str | None = None

    def start_loading(self) -> None:
        self.state = "ready"

    def create_stream(self, sensitivity: str):
        return {"loud": 0.0, "fired": False, "sensitivity": sensitivity}

    def feed(self, stream, samples: np.ndarray) -> list[str]:
        if samples.size and float(np.sqrt(np.mean(samples * samples))) > 0.01:
            stream["loud"] += samples.size / WAKE_RATE
        if not stream["fired"] and stream["loud"] >= self.after:
            stream["fired"] = True
            return [WAKE_NAME]
        return []


class WakeSessions:
    """One spotter stream per listener (the app has one; tests may have more), dropped when it stops."""

    def __init__(self, model):
        self.model = model
        self._streams: dict[str, tuple[str, object]] = {}
        self._lock = threading.Lock()

    def feed(self, session: str, sensitivity: str, samples: np.ndarray) -> dict:
        model = self.model
        if model.state == "off":
            model.start_loading()
        if model.state != "ready":
            return {"state": model.state, "error": model.error, "hits": []}
        with self._lock:
            current = self._streams.get(session)
            if current is None or current[0] != sensitivity:
                current = (sensitivity, model.create_stream(sensitivity))
                self._streams[session] = current
                # a few listeners at most: forget the oldest
                while len(self._streams) > 4:
                    self._streams.pop(next(iter(self._streams)))
            hits = model.feed(current[1], samples)
        return {"state": "ready", "error": None, "hits": hits}

    def reset(self, session: str) -> None:
        """The session starts over (a new stream on its next piece); after a failed download, try again."""
        with self._lock:
            self._streams.pop(session, None)
        if self.model.state == "error":
            self.model.start_loading()
