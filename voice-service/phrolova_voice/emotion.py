"""A second opinion on emotion: emotion2vec+ base (FunASR), only when 「更准地听情绪」 is on.

SenseVoice already guesses an emotion with every sentence, but it calls most calm, quiet speech
sad. emotion2vec+ is a model made only for this; the app tells her an emotion only when both
hear the same one. It needs PyTorch (already there for her voice) and the FunASR package (the
"emotion" extra), and its weights (about 1.1 GB, FunASR model license, fetched onto this machine
on first use, never bundled). Loaded it takes roughly a gigabyte of memory, so it is off unless
switched on, and loaded only when someone first talks to her.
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

EMOTION_REPO = "emotion2vec/emotion2vec_plus_base"
EMOTION_FILES = ("model.pt", "config.yaml", "configuration.json", "tokens.txt")
HF_ENDPOINTS: tuple[str | None, ...] = (None, "https://hf-mirror.com")
MIN_SECONDS = 0.8


@dataclass
class Emotion2:
    label: str  # angry, disgusted, fearful, happy, neutral, other, sad, surprised, unknown
    score: float

    def to_json(self) -> dict:
        return asdict(self)


def top_label(labels: list[str], scores: list[float]) -> Emotion2 | None:
    """FunASR labels look like "生气/angry"; keep the English part of the most likely one."""
    if not labels or len(labels) != len(scores):
        return None
    i = int(np.argmax(scores))
    label = str(labels[i]).split("/")[-1].strip().lower()
    if label in ("<unk>", ""):
        label = "unknown"
    return Emotion2(label, round(float(scores[i]), 3))


class EmotionModel(Protocol):
    state: str
    error: str | None

    def warm(self) -> None: ...

    def classify(self, audio: np.ndarray, sample_rate: int = 16000) -> Emotion2 | None: ...


def fetch_emotion_model(dest: Path, downloader: Callable[..., str] | None = None) -> Path:
    if all((dest / f).is_file() for f in EMOTION_FILES[:2]):
        return dest
    if downloader is None:
        from huggingface_hub import hf_hub_download

        downloader = hf_hub_download
    last: Exception | None = None
    for endpoint in HF_ENDPOINTS:
        try:
            for name in EMOTION_FILES:
                try:
                    downloader(EMOTION_REPO, name, local_dir=dest, endpoint=endpoint)
                except Exception:
                    if name in EMOTION_FILES[:2]:
                        raise
            return dest
        except Exception as err:
            log.warning("emotion model download from %s failed: %s", endpoint or "huggingface.co", err)
            last = err
    raise RuntimeError(f"could not download {EMOTION_REPO}: {last}")


class Emotion2Vec:
    def __init__(self, model_dir: Path, fetch: Callable[[], object] | None = None):
        self.model_dir = model_dir
        self.fetch = fetch
        self.state = "missing"
        self.error: str | None = None
        self._model = None
        self._lock = threading.Lock()

    def start_loading(self) -> threading.Thread:
        self.state = "loading"  # not "missing" while the thread starts: the app keeps watching until it settles
        t = threading.Thread(target=self._prepare, name="emotion-prepare", daemon=True)
        t.start()
        return t

    def _prepare(self) -> None:
        try:
            if not (self.model_dir / "model.pt").is_file():
                if self.fetch is None:
                    self.state = "missing"
                    return
                self.state = "downloading"
                self.fetch()
            import funasr  # noqa: F401  (installed with the "emotion" extra)

            self.state = "ready"
        except Exception as err:
            log.exception("emotion model could not be prepared")
            self.error = f"{type(err).__name__}: {err}"
            self.state = "error"

    def _load(self):
        if self._model is None:
            from funasr import AutoModel

            t0 = time.perf_counter()
            self._model = AutoModel(model=str(self.model_dir), disable_update=True, disable_pbar=True, device="cpu")
            log.info("emotion model loaded in %.1f s", time.perf_counter() - t0)
        return self._model

    def warm(self) -> None:
        if self.state != "ready" or self._model is not None:
            return

        def load():
            try:
                with self._lock:
                    self._load()
            except Exception as err:
                log.exception("emotion model failed to load")
                self.error = f"{type(err).__name__}: {err}"
                self.state = "error"

        threading.Thread(target=load, name="emotion-warm", daemon=True).start()

    def classify(self, audio: np.ndarray, sample_rate: int = 16000) -> Emotion2 | None:
        if self.state != "ready" or sample_rate != 16000 or audio.size < sample_rate * MIN_SECONDS:
            return None
        with self._lock:
            model = self._load()
            res = model.generate(np.asarray(audio, dtype=np.float32), granularity="utterance", extract_embedding=False,
                                 disable_pbar=True)
        if not res:
            return None
        first = res[0]
        return top_label(list(first.get("labels", [])), [float(s) for s in first.get("scores", [])])


class FakeEmotion:
    def __init__(self, label: str = "happy", score: float = 0.8):
        self.label = label
        self.score = score
        self.state = "ready"
        self.error: str | None = None
        self.warmed = 0

    def warm(self) -> None:
        self.warmed += 1

    def classify(self, audio: np.ndarray, sample_rate: int = 16000) -> Emotion2 | None:
        if audio.size < sample_rate * MIN_SECONDS:
            return None
        return Emotion2(self.label, self.score)
