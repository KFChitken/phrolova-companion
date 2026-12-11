"""Speech synthesis engines.

GsvEngine runs Phrolova's GPT-SoVITS model through gsv-tts-lite. FakeEngine makes
tones with the same output shape and needs no models; tests and `serve --fake`
use it.

An engine streams Chunks: 16-bit mono PCM plus the subtitles whose timing became
final in that chunk. Subtitle times are seconds from the start of the stream.

GsvEngine splits the text into sentences, cuts each the way gsv-tts-lite would and
synthesises one segment per call. A segment the model ended too early is made again
before any of it is sent (see `_segment_clips`).
"""

from __future__ import annotations

import contextlib
import logging
import math
import re
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Iterator, Protocol

import numpy as np

from .assets import DEFAULT_EMOTION, Installed
from .visemes import load_english_dict, subtitle_viseme, text_visemes

log = logging.getLogger(__name__)

SAMPLE_RATE = 32000
MAX_TEXT = 500
CUT_MINLEN = 10  # gsv-tts-lite's own default: clauses are merged until this long
WARM_UP_TEXT = "你好，我在这里。"
# What she says to herself while loading, per language: a line, and a sound for each emotion's clip
WARM_UP = {"zh": (WARM_UP_TEXT, "嗯。"), "en": ("Hello, I'm here.", "Mm.")}

# Characters that carry sound: anything but punctuation, symbols and spaces.
_SPEAKABLE = re.compile(r"[\w㐀-䶿一-鿿]", re.UNICODE)
_HAN = re.compile(r"[㐀-䶿一-鿿]")
# Units of speech for the length check: each CJK character, each Latin word or number ("I'm" is one word).
_CJK_UNIT = re.compile(r"[぀-ヿ㐀-䶿一-鿿]")
_WORD = re.compile(r"[A-Za-z0-9]+(?:['’][A-Za-z]+)*")

# Sentence ends. Inside one segment the model tends to stop at the first of them
# ("下雪了？这么早？" came out as "下雪了"), so each Chinese sentence gets its own segment.
# A full stop ends a sentence only when a space follows it ("v1.2" does not).
_SENTENCE = re.compile(r"(?:[。！？!?…]|\.{2,}|\.(?=\s))+[”’」』）)】\]\"']*")

# The model sometimes ends a segment early: "我在这里等你。" comes out as a short "呵".
# A segment that arrives whole in its first clip (under a second of audio) can be judged
# before any of it is sent: with less speech than MIN_SPEECH_PER_UNIT per unit, one unit
# of slack allowed (a soft "好吧。" is short), it is made again, up to RETRIES times.
# A segment that streams on past its first clip goes out as it comes: holding it until
# it showed enough speech made her start half a second to a second later.
MIN_SPEECH_PER_UNIT = 0.12  # seconds per CJK character; she speaks about 0.2 s per character
MIN_SPEECH_PER_WORD = 0.2  # seconds per Latin word; in English she speaks about 0.3 s per word
MIN_SPEECH = 0.15
RETRIES = 2

# Inside one segment the model tends to stop at the first sentence end (see _SENTENCE). English
# sentences share segments (said alone, short ones came out garbled), and on the Mac (2026-12-11)
# "All right. I'll take my exit for now." came out as "All right." three times in a row. A segment
# that comes out short is made again with each sentence end inside it read as a comma (same
# length, so the subtitles still line up with the text).
_INNER_END = re.compile(r"(?<=[\w㐀-䶿一-鿿”’」』）)】\]\"'])(?:\.(?=[”’」』）)】\]\"']*\s)|[!?。！？](?![.!?。！？…]))")
_CLOSERS = " \t\n”’」』）)】]\"'"
_AS_COMMA = {".": ",", "!": ",", "?": ",", "。": "，", "！": "，", "？": "，"}


class Cancelled(Exception):
    pass


@dataclass
class Chunk:
    pcm: bytes  # int16 little-endian mono
    sample_rate: int
    subtitles: list[dict] = field(default_factory=list)

    @property
    def seconds(self) -> float:
        return len(self.pcm) / 2 / self.sample_rate


class Engine(Protocol):
    state: str  # "loading" | "ready" | "error"
    error: str | None

    def info(self) -> dict: ...

    def stream(
        self, text: str, emotion: str | None = None, speed: float = 1.0, cancel: threading.Event | None = None
    ) -> Iterator[Chunk]: ...


def text_language(voice: str, text: str) -> str:
    """The language to read text in: the voice's own, except Chinese words in an English line
    ("auto" lets gsv-tts-lite read those parts as Chinese instead of dropping them)."""
    if voice == "en" and _HAN.search(text):
        return "auto"
    return voice


def clean_text(text: str) -> str:
    """Collapse whitespace; the TTS splits sentences itself."""
    return re.sub(r"\s+", " ", text).strip()[:MAX_TEXT]


def is_speakable(text: str) -> bool:
    return bool(_SPEAKABLE.search(text))


def to_pcm16(audio: np.ndarray) -> bytes:
    return (np.clip(audio, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()


def speech_units(text: str) -> int:
    return len(_CJK_UNIT.findall(text)) + len(_WORD.findall(text))


def speech_seconds(audio: np.ndarray, sample_rate: int, threshold: float = 0.02) -> float:
    """Seconds of audio louder than a whisper, measured in 20 ms frames."""
    audio = np.asarray(audio, dtype=np.float32).reshape(-1)
    frame = max(1, sample_rate // 50)
    n = len(audio) // frame
    if n == 0:
        return 0.0
    rms = np.sqrt(np.mean(audio[: n * frame].reshape(n, frame) ** 2, axis=1))
    return float(np.count_nonzero(rms > threshold)) * frame / sample_rate


def is_whole(clip) -> bool:
    """True when the clip ends its segment: gsv-tts-lite leaves the last subtitle open otherwise."""
    subs = list(clip.subtitles or [])
    return bool(subs) and subs[-1].get("end_s") is not None


def needed_speech(text: str) -> float:
    """The least speech a segment of this text should have; less means the model stopped early."""
    chars, words = len(_CJK_UNIT.findall(text)), len(_WORD.findall(text))
    slack = MIN_SPEECH_PER_UNIT if chars else MIN_SPEECH_PER_WORD  # one unit of slack
    return max(MIN_SPEECH, MIN_SPEECH_PER_UNIT * chars + MIN_SPEECH_PER_WORD * words - slack)


def soften_sentence_ends(text: str) -> str:
    """The text with each single sentence end inside it (not the last) as a comma, length kept."""
    out = list(text)
    for m in _INNER_END.finditer(text):
        if text[m.end():].strip(_CLOSERS):
            out[m.start()] = _AS_COMMA[text[m.start()]]
    return "".join(out)


def split_sentences(text: str) -> list[str]:
    """Split after each run of sentence-ending punctuation (closing quotes stay with it).

    The pieces join back into the text. A piece with nothing to say ("……" at the start)
    goes with its neighbour.
    """
    pieces: list[str] = []
    pos = 0
    for m in _SENTENCE.finditer(text):
        pieces.append(text[pos : m.end()])
        pos = m.end()
    if pos < len(text):
        pieces.append(text[pos:])
    out: list[str] = []
    for piece in pieces:
        if out and (not is_speakable(piece) or not is_speakable(out[-1])):
            out[-1] += piece
        else:
            out.append(piece)
    return out


@dataclass(frozen=True)
class Segment:
    start: int  # index of its first character in the whole text
    text: str


def locate_segments(text: str, cuts: list[str]) -> list[Segment]:
    """Place each cut in the text it came from (the cutter may drop spaces)."""
    out: list[Segment] = []
    pos = 0
    for cut in cuts:
        if not cut or not is_speakable(cut):
            continue
        at = text.find(cut, pos)
        if at < 0:
            at = min(pos, max(len(text) - 1, 0))
        out.append(Segment(at, cut))
        pos = at + len(cut)
    return out


def shift_subtitles(subs: list[dict], segment: Segment, seconds: float) -> list[dict]:
    """Move a segment's subtitles to their place in the whole text and stream.

    Indices are kept inside the segment first: gsv-tts-lite appends "." to text without
    final punctuation, and that entry must not point at the next segment's first character.
    """
    n = len(segment.text)
    out = []
    for sub in subs:
        start = min(max(int(sub.get("orig_idx_start", 0) or 0), 0), max(n - 1, 0))
        end = min(max(int(sub.get("orig_idx_end", start + 1) or start + 1), start + 1), n)
        end_s = sub.get("end_s")
        out.append({
            **sub,
            "orig_idx_start": segment.start + start,
            "orig_idx_end": segment.start + end,
            "start_s": float(sub.get("start_s") or 0.0) + seconds,
            "end_s": None if end_s is None else float(end_s) + seconds,
        })
    return out


class SubtitleMerger:
    """Turns gsv-tts-lite's per-chunk subtitles into one final entry per spoken unit.

    gsv-tts-lite leaves the last subtitle of a non-final chunk open (end_s None) and
    sends it again, finished, at the head of the next chunk. Open entries are held
    back here and released once their end is known, so each unit is emitted once.
    Emitted entries: {seq, index, endIndex, text, start, end, viseme, closeFirst}.
    """

    def __init__(self, text: str):
        self.text = text
        self.sentence = text_visemes(text)
        self.held: dict | None = None
        self.seq = 0

    def _entry(self, sub: dict) -> dict:
        n = len(self.text)
        start_idx = int(sub.get("orig_idx_start", 0) or 0)
        end_idx = int(sub.get("orig_idx_end", start_idx + 1) or start_idx + 1)
        index = min(max(start_idx, 0), max(n - 1, 0))
        end_index = min(max(end_idx, index + 1), n) if n else 0
        unit = str(sub.get("text", ""))
        vis = subtitle_viseme(unit, index, self.text, self.sentence, end_index)
        end = sub.get("end_s")
        return {
            "index": index,
            "endIndex": end_index,
            "text": unit,
            "start": round(max(float(sub.get("start_s") or 0.0), 0.0), 3),
            "end": None if end is None else round(float(end), 3),
            "viseme": vis.shape,
            "closeFirst": vis.close_first,
        }

    def _emit(self, entry: dict) -> dict:
        entry = {"seq": self.seq, **entry}
        self.seq += 1
        return entry

    def feed(self, subtitles: list[dict]) -> list[dict]:
        out: list[dict] = []
        entries = [self._entry(s) for s in subtitles]
        if self.held is not None and entries:
            first = entries[0]
            if first["index"] == self.held["index"] and first["text"] == self.held["text"]:
                self.held = None  # the same unit again, now (maybe) finished
            else:
                held, self.held = self.held, None
                held["end"] = max(held["start"], first["start"])
                out.append(self._emit(held))
        for e in entries:
            if e["end"] is None:
                self.held = e  # only ever the last entry of a chunk
            else:
                out.append(self._emit(e))
        return out

    def finish(self, total_seconds: float) -> list[dict]:
        if self.held is None:
            return []
        held, self.held = self.held, None
        held["end"] = round(max(held["start"], total_seconds), 3)
        return [self._emit(held)]


class GsvEngine:
    """Phrolova's voice via gsv-tts-lite. Loads in the background; one synthesis at a time."""

    def __init__(self, models_dir: Path, installed: Installed, device: str = "cpu", bert: bool = True,
                 prepare: Callable[[Installed], Installed] | None = None):
        self.models_dir = models_dir
        self.installed = installed
        # "zh" or "en": the language of the model, its clips and the text she is given
        self.language = installed.language
        self.prepare = prepare
        self.device = device
        self.bert = bert
        self.state = "loading"
        self.error: str | None = None
        self.load_seconds: float | None = None
        self._tts = None
        self._cut: Callable[[str], list[str]] = split_sentences  # with gsv-tts-lite's cutter once loaded
        self._lock = threading.Lock()

    def info(self) -> dict:
        return {"engine": "gsv", "language": self.language, "device": self.device, "bert": self.bert,
                "loadSeconds": self.load_seconds}

    def start_loading(self) -> threading.Thread:
        t = threading.Thread(target=self._load, name="voice-load", daemon=True)
        t.start()
        return t

    def _resolve_device(self) -> str:
        import torch

        if self.device in ("auto", "mps"):
            if torch.backends.mps.is_available():
                return "mps"
            if self.device == "mps":
                log.warning("MPS is not available; using the CPU")
            return "cpu"
        return "cpu"

    def _load(self) -> None:
        t0 = time.perf_counter()
        try:
            from gsv_tts import TTS, cut_text
            from gsv_tts.LangSegment import LangSegment

            # py3langid sometimes labels plain Chinese as another language ("也许换个调会更好"
            # comes out as Wu Chinese) and LangSegment then drops that text, because only
            # zh/en/ja/ko pass its filter. With text_language="zh" every part that is not
            # English is read as Chinese anyway, so let every part through.
            LangSegment.Langfilters = ["*"]
            if self.language == "en":
                # English: gsv-tts-lite's own cutter, which joins short sentences ("Oh. You're home
                # early.") into one segment. Said alone, one- and two-word sentences often came out
                # garbled (trial on the Mac, 2026-12-11); a segment that stops early is made again.
                self._cut = lambda text: cut_text(text, CUT_MINLEN)
                known = load_english_dict([self.models_dir / "g2p" / "en" / name
                                           for name in ("engdict-hot.rep", "cmudict.rep", "cmudict-fast.rep")])
                log.info("English mouth shapes: %d words known", known)
            else:
                self._cut = lambda text: [c for s in split_sentences(text) for c in cut_text(s, CUT_MINLEN)]
            self.device = self._resolve_device()
            # BERT only helps Chinese text (English gets zeros), so it is not loaded for English
            bert = self.bert and self.language == "zh"
            log.info("loading %s voice on %s (BERT %s)", self.language, self.device, "on" if bert else "off")
            tts = TTS(models_dir=str(self.models_dir), device=self.device, use_bert=bert)
            tts.load_gpt_model(str(self.installed.gpt))
            tts.load_sovits_model(str(self.installed.sovits))
            self._tts = tts
            line, hum = WARM_UP.get(self.language, WARM_UP["zh"])
            for _ in self._synth(line, None, 1.0, None):
                pass
            # each emotion's clip is analysed on first use; do it now rather than in the middle of a reply
            for emotion in self.installed.refs:
                if emotion != DEFAULT_EMOTION:
                    for _ in self._synth(hum, emotion, 1.0, None):
                        pass
            self.load_seconds = round(time.perf_counter() - t0, 1)
            self.state = "ready"
            log.info("voice ready in %.1f s", self.load_seconds)
        except Exception as err:  # surfaced through /health
            log.exception("voice failed to load")
            self.error = f"{type(err).__name__}: {err}"
            self.state = "error"
            return
        self.refresh()

    def refresh(self) -> None:
        """Take in reference clips added or replaced since setup, once she can already speak.

        The wiki CDN can take minutes, so this runs after loading: until a clip arrives its
        emotion keeps the clip it had (or falls back to calm).
        """
        if self.prepare is None:
            return
        try:
            new = self.prepare(self.installed)
        except Exception:
            log.exception("could not refresh reference clips; using the ones on disk")
            return
        changed = [e for e, ref in new.refs.items() if self.installed.refs.get(e) != ref]
        if not changed:
            return
        with self._lock:
            self.installed = new
        for emotion in changed:
            try:
                with self._lock:  # one at a time, between whatever she is saying
                    for _ in self._synth(WARM_UP.get(self.language, WARM_UP["zh"])[1], emotion, 1.0, None):
                        pass
            except Exception:
                log.exception("new reference clip for %s did not warm up", emotion)
        log.info("reference clips updated: %s", ", ".join(changed))

    def _synth(self, text: str, emotion: str | None, speed: float, cancel: threading.Event | None):
        # timbre from the calm clip, delivery (emotion) from the emotion's own clip
        ref, ref_text = self.installed.ref_for(emotion)
        gen = self._tts.infer_stream(
            spk_audio_path=str(self.installed.timbre),
            prompt_audio_path=str(ref),
            prompt_audio_text=ref_text,
            text=text,
            text_language=text_language(self.language, text),
            prompt_language=self.language,
            return_subtitles=True,
            is_cut_text=False,  # stream() hands it one segment at a time
            speed=speed,
            debug=False,
        )
        with contextlib.closing(gen):
            for clip in gen:
                if cancel is not None and cancel.is_set():
                    raise Cancelled()
                yield clip

    def _segment_clips(self, text: str, emotion, speed: float, cancel):
        """One segment's clips, made again (at most RETRIES times) when it comes out cut short."""
        need = needed_speech(text)
        soft = soften_sentence_ends(text)
        best: list = []
        best_speech = -1.0
        for attempt in range(RETRIES + 1):
            if cancel is not None and cancel.is_set():
                raise Cancelled()
            # again after a short take: with no sentence end inside for the model to stop at
            said = soft if attempt else text
            with contextlib.closing(self._synth(said, emotion, speed, cancel)) as gen:
                held: list = []
                speech = 0.0
                for clip in gen:
                    held.append(clip)
                    speech += speech_seconds(clip.audio_data, int(clip.samplerate))
                    if not is_whole(clip):
                        # still going after its first clip: long enough to trust, stream it
                        yield from held
                        yield from gen
                        return
            if speech >= need:
                yield from held
                return
            log.warning("segment came out cut short (attempt %d, %.2f of %.2f s speech): %r%s",
                        attempt + 1, speech, need, text[:20],
                        "; again with its inner sentence ends as commas" if soft != text and attempt < RETRIES else "")
            if speech > best_speech:
                best, best_speech = held, speech
        yield from best  # every attempt was short: send the fullest one

    def stream(self, text, emotion=None, speed=1.0, cancel=None):
        if self.state != "ready":
            raise RuntimeError(f"voice is {self.state}")
        text = clean_text(text)
        if not is_speakable(text):
            return
        while not self._lock.acquire(timeout=0.1):
            if cancel is not None and cancel.is_set():
                return
        try:
            merger = SubtitleMerger(text)
            total = 0.0
            for segment in locate_segments(text, self._cut(text)):
                offset = total
                try:
                    for clip in self._segment_clips(segment.text, emotion, speed, cancel):
                        pcm = to_pcm16(np.asarray(clip.audio_data, dtype=np.float32))
                        subs = shift_subtitles(list(clip.subtitles or []), segment, offset)
                        chunk = Chunk(pcm, int(clip.samplerate), merger.feed(subs))
                        total += chunk.seconds
                        yield chunk
                except Cancelled:
                    return
                tail = merger.finish(total)
                if tail:
                    yield Chunk(b"", SAMPLE_RATE, tail)
        finally:
            self._lock.release()


class FakeEngine:
    """Tones instead of a voice: same stream shape as GsvEngine, no models needed."""

    def __init__(self, seconds_per_char: float = 0.15, chars_per_chunk: int = 6, chunk_delay: float = 0.0,
                 load_delay: float = 0.0, language: str = "zh"):
        self.language = language
        self.seconds_per_char = seconds_per_char
        self.chars_per_chunk = chars_per_chunk
        self.chunk_delay = chunk_delay
        self.load_delay = load_delay
        self.state = "loading" if load_delay > 0 else "ready"
        self.error: str | None = None
        self.calls: list[dict] = []

    def info(self) -> dict:
        return {"engine": "fake", "device": "none", "bert": False, "language": self.language,
                "loadSeconds": self.load_delay}

    def start_loading(self) -> threading.Thread:
        def load():
            time.sleep(self.load_delay)
            self.state = "ready"

        t = threading.Thread(target=load, daemon=True)
        t.start()
        return t

    def stream(self, text, emotion=None, speed=1.0, cancel=None):
        if self.state != "ready":
            raise RuntimeError(f"voice is {self.state}")
        text = clean_text(text)
        self.calls.append({"text": text, "emotion": emotion, "speed": speed})
        if not is_speakable(text):
            return
        merger = SubtitleMerger(text)
        step = self.seconds_per_char / max(speed, 0.1)
        t = 0.0
        for c0 in range(0, len(text), self.chars_per_chunk):
            if cancel is not None and cancel.is_set():
                return
            if self.chunk_delay:
                time.sleep(self.chunk_delay)
            part = text[c0 : c0 + self.chars_per_chunk]
            subs, waves = [], []
            for k, ch in enumerate(part):
                n = int(step * SAMPLE_RATE)
                speakable = is_speakable(ch)
                freq = 220.0 + 40.0 * (ord(ch) % 7)
                x = np.arange(n) / SAMPLE_RATE
                waves.append(0.3 * np.sin(2 * math.pi * freq * x) if speakable else np.zeros(n))
                subs.append({"text": ch, "start_s": t, "end_s": t + step,
                             "orig_idx_start": c0 + k, "orig_idx_end": c0 + k + 1})
                t += step
            yield Chunk(to_pcm16(np.concatenate(waves).astype(np.float32)), SAMPLE_RATE, merger.feed(subs))
