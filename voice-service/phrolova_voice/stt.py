"""Speech recognition: what Breeze said, and how it sounded.

SttEngine runs SenseVoice-Small (int8 ONNX) through sherpa-onnx: about 60 ms for a
sentence on the Mac's CPU, and besides the text it guesses the speaker's emotion. The
model is fetched on first start if missing, in the background, so her voice is never
held up by it. Loaded it takes about 600 MB of memory, so it is only loaded when
someone first talks to her (`warm()` is called as listening starts; loading takes half
a second, less than the sentence). FakeStt answers with a fixed text for tests and
`serve --fake`.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable, Protocol

import numpy as np

log = logging.getLogger(__name__)

STT_RATE = 16000
MAX_SECONDS = 60


@dataclass
class Heard:
    text: str
    emotion: str | None  # SenseVoice's tag: HAPPY, SAD, ANGRY, NEUTRAL, FEARFUL, DISGUSTED, SURPRISED
    event: str | None  # Speech, Laughter, Cough, BGM ...
    lang: str | None
    seconds: float
    ms: int  # recognition time
    raw: str | None = None  # what the recogniser wrote, when names in it were spelt right afterwards

    def to_json(self) -> dict:
        return asdict(self)


class Stt(Protocol):
    state: str  # "missing" | "downloading" | "ready" (usable; loaded on first use) | "error"
    error: str | None

    def warm(self) -> None: ...

    def transcribe(self, pcm: bytes, sample_rate: int = STT_RATE) -> Heard: ...


def _tag(value) -> str | None:
    """sherpa-onnx gives SenseVoice's tags as "<|HAPPY|>"."""
    if not value:
        return None
    tag = re.sub(r"[<|>]", "", str(value)).strip()
    return tag or None


def pcm16_to_float(pcm: bytes) -> np.ndarray:
    if len(pcm) % 2:
        pcm = pcm[:-1]
    return np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0


class SttEngine:
    def __init__(self, model_dir: Path, fetch: Callable[[], object] | None = None, threads: int = 2):
        self.model_dir = model_dir
        self.fetch = fetch
        self.threads = threads
        self.state = "missing"
        self.error: str | None = None
        self._rec = None
        self._lock = threading.Lock()

    def _files(self) -> tuple[Path, Path]:
        return self.model_dir / "model.int8.onnx", self.model_dir / "tokens.txt"

    def start_loading(self) -> threading.Thread:
        """Make sure the model is on disk (downloading it if needed); it is loaded on first use."""
        t = threading.Thread(target=self._prepare, name="stt-prepare", daemon=True)
        t.start()
        return t

    def _prepare(self) -> None:
        try:
            model, tokens = self._files()
            if not (model.is_file() and tokens.is_file()):
                if self.fetch is None:
                    self.state = "missing"
                    return
                self.state = "downloading"
                self.fetch()
            self.state = "ready"
        except Exception as err:  # surfaced through /health
            log.exception("speech recognition model could not be fetched")
            self.error = f"{type(err).__name__}: {err}"
            self.state = "error"

    def _recogniser(self):
        """Load the model the first time it is needed (call with the lock held)."""
        if self._rec is None:
            import sherpa_onnx

            model, tokens = self._files()
            t0 = time.perf_counter()
            self._rec = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                model=str(model), tokens=str(tokens), num_threads=self.threads, use_itn=True, language="auto"
            )
            log.info("speech recognition loaded in %.1f s", time.perf_counter() - t0)
        return self._rec

    def warm(self) -> None:
        """Someone is about to talk: load the model now, in the background."""
        if self.state != "ready" or self._rec is not None:
            return

        def load():
            try:
                with self._lock:
                    self._recogniser()
            except Exception as err:
                log.exception("speech recognition failed to load")
                self.error = f"{type(err).__name__}: {err}"
                self.state = "error"

        threading.Thread(target=load, name="stt-warm", daemon=True).start()

    def transcribe(self, pcm: bytes, sample_rate: int = STT_RATE) -> Heard:
        if self.state != "ready":
            raise RuntimeError(f"speech recognition is {self.state}")
        audio = pcm16_to_float(pcm)
        t0 = time.perf_counter()
        with self._lock:
            rec = self._recogniser()
            stream = rec.create_stream()
            stream.accept_waveform(sample_rate, audio)
            rec.decode_stream(stream)
            r = stream.result
        return Heard(
            text=str(r.text).strip(),
            emotion=_tag(getattr(r, "emotion", None)),
            event=_tag(getattr(r, "event", None)),
            lang=_tag(getattr(r, "lang", None)),
            seconds=round(len(audio) / sample_rate, 2),
            ms=round((time.perf_counter() - t0) * 1000),
        )


class FakeStt:
    """Hears `text` in anything with sound in it, and nothing in silence."""

    def __init__(self, text: str = "我回来了。", emotion: str = "HAPPY"):
        self.text = text
        self.emotion = emotion
        self.state = "ready"
        self.error: str | None = None
        self.calls: list[float] = []
        self.warmed = 0

    def warm(self) -> None:
        self.warmed += 1

    def transcribe(self, pcm: bytes, sample_rate: int = STT_RATE) -> Heard:
        audio = pcm16_to_float(pcm)
        seconds = round(len(audio) / sample_rate, 2)
        self.calls.append(seconds)
        loud = bool(audio.size) and float(np.sqrt(np.mean(audio**2))) > 0.005
        return Heard(self.text if loud else "", self.emotion if loud else None, "Speech" if loud else None,
                     "zh", seconds, 1)
