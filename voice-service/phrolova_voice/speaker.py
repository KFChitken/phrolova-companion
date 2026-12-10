"""Whose voice it is: Breeze's, or someone else's.

A speaker embedding model (3D-Speaker CAM++, Chinese, about 28 MB, through sherpa-onnx, which
speech recognition already uses) turns a sentence into 192 numbers that describe the voice, not
the words. The app records Breeze reading a few sentences, averages their numbers into his
voiceprint, keeps it encrypted, and hands it to this service when it starts (`/speaker/profile`).
Each sentence heard afterwards is compared with it: "you", "other" or "unsure". Only his
voiceprint is ever kept; anyone else is just "not him". The audio itself is never stored.

Short sentences (under a second of speech) are not judged: a "嗯" says too little about a voice.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable, Protocol

import numpy as np

log = logging.getLogger(__name__)

EMBED_RATE = 16000
MIN_SPEECH_S = 1.0
# When the app gives no thresholds of its own (it sets them from how alike his enrolment sentences were)
DEFAULT_YOU = 0.5
DEFAULT_OTHER = 0.3


@dataclass
class SpeakerCheck:
    score: float  # cosine similarity with his voiceprint, -1..1
    verdict: str  # "you" | "other" | "unsure"

    def to_json(self) -> dict:
        return asdict(self)


@dataclass
class Profile:
    embedding: np.ndarray  # unit length
    you: float = DEFAULT_YOU  # at or above: him
    other: float = DEFAULT_OTHER  # below: someone else; between: unsure


def unit(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, dtype=np.float32).reshape(-1)
    n = float(np.linalg.norm(v))
    return v / n if n > 0 else v


def judge(embedding: np.ndarray, profile: Profile) -> SpeakerCheck:
    score = float(np.dot(unit(embedding), profile.embedding))
    verdict = "you" if score >= profile.you else "other" if score < profile.other else "unsure"
    return SpeakerCheck(round(score, 3), verdict)


class Speaker(Protocol):
    state: str  # "missing" | "downloading" | "ready" | "error"
    error: str | None

    def embed(self, audio: np.ndarray, sample_rate: int = EMBED_RATE) -> np.ndarray: ...


class SpeakerModel:
    """sherpa-onnx's speaker embedding extractor, loaded on first use."""

    def __init__(self, model: Path, fetch: Callable[[], object] | None = None, threads: int = 1):
        self.model = model
        self.fetch = fetch
        self.threads = threads
        self.state = "missing"
        self.error: str | None = None
        self._ex = None
        self._lock = threading.Lock()

    def start_loading(self) -> threading.Thread:
        self.state = "loading"  # not "missing" while the thread starts: the app keeps watching until it settles
        t = threading.Thread(target=self._prepare, name="speaker-prepare", daemon=True)
        t.start()
        return t

    def retry(self) -> bool:
        """After an error (a failed download, a damaged file): try again. False if it wasn't in error."""
        if self.state != "error":
            return False
        self.error = None
        self.start_loading()
        return True

    def _prepare(self) -> None:
        try:
            if not (self.model.is_file() and self.model.stat().st_size > 0):
                if self.fetch is None:
                    self.state = "missing"
                    return
                self.state = "downloading"
                self.fetch()
            self.state = "loading"
            with self._lock:
                try:
                    self._extractor()
                except ImportError:
                    raise  # sherpa-onnx itself is missing: the file is fine
                except Exception:
                    # A file that does not load (cut short, say) would fail the same way every
                    # time: drop it, so that trying again downloads it afresh.
                    self.model.unlink(missing_ok=True)
                    raise
            self.state = "ready"
        except Exception as err:
            log.exception("the voiceprint model is not usable")
            self.error = f"{type(err).__name__}: {err}"
            self.state = "error"

    def _extractor(self):
        if self._ex is None:
            import sherpa_onnx

            t0 = time.perf_counter()
            config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(self.model), num_threads=self.threads)
            if not config.validate():
                raise RuntimeError(f"bad voiceprint model config: {config}")
            self._ex = sherpa_onnx.SpeakerEmbeddingExtractor(config)
            log.info("voiceprint model loaded in %.1f s", time.perf_counter() - t0)
        return self._ex

    def embed(self, audio: np.ndarray, sample_rate: int = EMBED_RATE) -> np.ndarray:
        if self.state != "ready":
            raise RuntimeError(f"voiceprint model is {self.state}")
        with self._lock:
            ex = self._extractor()
            stream = ex.create_stream()
            stream.accept_waveform(sample_rate=sample_rate, waveform=np.asarray(audio, dtype=np.float32))
            stream.input_finished()
            if not ex.is_ready(stream):
                raise ValueError("too little audio for a voiceprint")
            return unit(np.array(ex.compute(stream), dtype=np.float32))


class FakeSpeaker:
    """For tests and `serve --fake`: a "voice" is the audio's pitch, so a tone at one pitch is one
    person and a tone at a very different pitch is another."""

    def __init__(self):
        self.state = "ready"
        self.error: str | None = None
        self.calls = 0

    def embed(self, audio: np.ndarray, sample_rate: int = EMBED_RATE) -> np.ndarray:
        from .tone import measure

        self.calls += 1
        tone = measure(np.asarray(audio, dtype=np.float32), sample_rate)
        if tone is None or tone.pitch is None:
            raise ValueError("too little audio for a voiceprint")
        angle = (np.log2(tone.pitch / 100.0)) * np.pi / 2  # 100 Hz and 200 Hz are 90 degrees apart
        v = np.zeros(192, dtype=np.float32)
        v[0], v[1] = np.cos(angle), np.sin(angle)
        return v


class SpeakerJudge:
    """Holds his voiceprint (in memory only) and judges sentences against it."""

    def __init__(self, model: Speaker | None):
        self.model = model
        self.profile: Profile | None = None

    @property
    def state(self) -> str:
        return self.model.state if self.model else "off"

    def set_profile(self, embedding: list[float] | None, you: float | None = None, other: float | None = None) -> None:
        if embedding is None:
            self.profile = None
            return
        v = unit(np.array(embedding, dtype=np.float32))
        if v.size < 16 or not np.all(np.isfinite(v)):
            raise ValueError("not a voiceprint")
        y = DEFAULT_YOU if you is None else float(you)
        o = DEFAULT_OTHER if other is None else float(other)
        if not -1 <= o <= y <= 1:
            raise ValueError("thresholds must satisfy -1 <= other <= you <= 1")
        self.profile = Profile(v, y, o)

    def check(self, audio: np.ndarray, speech_seconds: float | None, sample_rate: int = EMBED_RATE) -> SpeakerCheck | None:
        """None when there is no voiceprint, the model is not ready, or there was too little speech."""
        if self.profile is None or self.model is None or self.model.state != "ready":
            return None
        if speech_seconds is not None and speech_seconds < MIN_SPEECH_S:
            return None
        try:
            return judge(self.model.embed(audio, sample_rate), self.profile)
        except Exception as err:
            log.warning("voiceprint check failed: %s", err)
            return None
