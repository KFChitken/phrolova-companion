"""Local HTTP API for the desktop pet.

Listens on 127.0.0.1 only. Every request must carry the X-Voice-Token header that
the app generated when it started this process.

    GET  /health      {"state": "loading"|"ready"|"error", "error", "engine", "device", "bert", ...}
    POST /tts/stream  {"text", "emotion"?, "speed"?} -> NDJSON, one object per line:
                      {"type": "audio", "sampleRate", "pcm": base64 int16 mono, "subtitles": [...]}
                      ... then {"type": "end", "audioSeconds", "firstAudioMs", "totalMs"}
                      or {"type": "error", "message"}
    POST /stt?rate=16000  raw 16-bit mono PCM -> {"text", "emotion", "event", "lang", "seconds", "ms", "raw",
                          "tone", "speaker", "emotion2"}
                          (names from words.txt spelt right in "text"; "raw" is what was recognised, if different;
                          tone = loudness/pitch/pauses (tone.py); speaker = {"score", "verdict"} once his voiceprint
                          is set; emotion2 = emotion2vec+'s guess when that model is on; each null when not known)
    POST /stt/warm        someone started talking: load the recogniser now (204)
    POST /speaker/embed?rate=16000  raw PCM -> {"embedding": [192 floats], "speech": seconds} (enrolment)
    POST /speaker/retry                 try the voiceprint model again after it failed (204)
    POST /speaker/profile {"embedding": [...] | null, "you"?, "other"?} his voiceprint, kept in memory only (204)
    POST /wake/feed?session=S&sensitivity=normal  raw 16 kHz 16-bit PCM (at most 2 s) -> {"state", "error", "hits"}
                      (「常开耳朵」: listens for her name only; the model loads the first time; nothing is kept)
    POST /wake/reset?session=S  forget that listener's stream (204)
    POST /presets/make    {"stem", "text", "emotion"?, "attempts"?, "check"?, "language"?} -> {"seconds", "attempts",
                          "heard", "score", "ok", "checked"}: says a pre-made line, listens to it (when the recogniser
                          is ready and "check" is on), tries again if it came out wrong, and writes the best take to
                          <voice dir>/presets/<stem>.flac (presets-en/ for the English voice; lossless, 32 kHz mono).
                          "language": the line's; 409 when this service speaks the other one. Closing the
                          connection stops it.

Closing the connection cancels synthesis; the app does that to interrupt her.
"""

from __future__ import annotations

import asyncio
import base64
import difflib
import hmac
import json
import logging
import os
import re
import threading
import time
from dataclasses import replace
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from . import __version__
from .emotion import EmotionModel
from .engine import MAX_TEXT, Engine, soften_sentence_ends
from .speaker import SpeakerJudge
from .stt import MAX_SECONDS, Stt, pcm16_to_float
from .terms import TermsFile, fix_terms
from .wake import MAX_FEED_SECONDS, WAKE_RATE, WakeSessions

log = logging.getLogger(__name__)

TOKEN_HEADER = "X-Voice-Token"


class ProfileRequest(BaseModel):
    embedding: list[float] | None = Field(default=None, max_length=1024)
    you: float | None = Field(default=None, ge=-1, le=1)
    other: float | None = Field(default=None, ge=-1, le=1)


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT)
    emotion: str | None = Field(default=None, max_length=16)
    speed: float = Field(default=1.0, ge=0.5, le=2.0)


class MakeRequest(BaseModel):
    stem: str = Field(pattern=r"^[0-9a-f]{12}$")
    text: str = Field(min_length=1, max_length=MAX_TEXT)
    emotion: str | None = Field(default=None, max_length=16)
    attempts: int = Field(default=3, ge=1, le=6)
    check: bool = True
    language: str | None = Field(default=None, pattern=r"^(zh|en)$")


# A take passes when the recogniser hears at least this much of the line
PASS_SCORE = 0.8
_PLAIN = re.compile(r"[^0-9A-Za-z\u3400-\u9fff]")


def plain(text: str) -> str:
    """Chinese characters, letters and digits only: what is compared between the line and what was heard"""
    return _PLAIN.sub("", text or "")


_HAN = re.compile(r"[\u3400-\u9fff]")
_WORD = re.compile(r"[0-9A-Za-z]+")
_CONTRACTIONS = (("won't", "will not"), ("can't", "can not"), ("n't", " not"), ("'re", " are"), ("'m", " am"),
                 ("'ll", " will"), ("'ve", " have"), ("'d", " would"), ("'s", " is"))


def english_words(text: str) -> list[str]:
    """Lower-case words with contractions spelt out, so "you're" and "you are" match"""
    text = (text or "").lower().replace("’", "'")
    for short, full in _CONTRACTIONS:
        text = text.replace(short, full)
    return _WORD.findall(text)


def score(text: str, heard: str) -> float:
    if not _HAN.search(text or "") and _WORD.search(text or ""):
        # an English line: compared word by word (the recogniser spells contractions its own way)
        want, got = english_words(text), english_words(heard)
        return round(difflib.SequenceMatcher(None, want, got).ratio(), 3) if want else 1.0
    a, b = plain(text), plain(heard)
    if not a:
        return 1.0
    return round(difflib.SequenceMatcher(None, a, b).ratio(), 3)


def expected_seconds(text: str) -> float:
    """About how long she takes to say it: 0.25 s a Chinese character, 0.3 s an English word"""
    han = len(_HAN.findall(text or ""))
    words = len(_WORD.findall(_HAN.sub(" ", text or "")))
    return 0.25 * han + 0.3 * words


def length_ok(text: str, seconds: float) -> bool:
    """Not cut off, and not trailing on (a take that runs past three times its length went wrong)"""
    return 0.4 <= seconds <= 3 * (expected_seconds(text) + 0.6)


def _line(obj: dict) -> bytes:
    return (json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")


# no word file: only the built-in names
_NO_FILE = TermsFile(None)


def listen_more(heard: dict, pcm: bytes, rate: int, speaker: SpeakerJudge | None, emotion: EmotionModel | None) -> dict:
    """What else the sentence says besides its words: how it sounded, whose voice, which emotion."""
    from .tone import measure

    audio = pcm16_to_float(pcm)
    try:
        tone = measure(audio, rate)
    except Exception:
        log.exception("measuring the tone failed")
        tone = None
    heard["tone"] = tone.to_json() if tone else None
    check = speaker.check(audio, tone.speech if tone else 0.0, rate) if speaker and rate == 16000 else None
    heard["speaker"] = check.to_json() if check else None
    guess = None
    if emotion is not None and heard.get("text"):
        try:
            guess = emotion.classify(audio, rate)
        except Exception:
            log.exception("the emotion model failed")
    heard["emotion2"] = guess.to_json() if guess else None
    return heard


def create_app(engine: Engine, token: str, stt: Stt | None = None, terms: TermsFile | None = None,
               speaker: SpeakerJudge | None = None, emotion: EmotionModel | None = None,
               wake: WakeSessions | None = None, presets_dir: Path | None = None) -> FastAPI:
    if not token:
        raise ValueError("a token is required")
    app = FastAPI(title="phrolova-voice", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)
    expected = token.encode("utf-8")

    @app.middleware("http")
    async def check_token(request: Request, call_next):
        given = request.headers.get(TOKEN_HEADER, "").encode("utf-8")
        if not hmac.compare_digest(given, expected):
            return JSONResponse({"detail": "bad token"}, status_code=401)
        return await call_next(request)

    # The renderer page (file:// or the dev server) calls us directly. CORS is added
    # after the token check so it wraps it: preflights pass, real calls need the token.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["GET", "POST"],
        allow_headers=[TOKEN_HEADER, "Content-Type"],
    )

    @app.get("/health")
    def health() -> dict:
        return {
            "state": engine.state,
            "error": engine.error,
            "version": __version__,
            **engine.info(),
            "stt": stt.state if stt else "off",
            "sttError": stt.error if stt else None,
            "speaker": speaker.state if speaker else "off",
            "speakerError": speaker.model.error if speaker and speaker.model else None,
            "voiceprint": bool(speaker and speaker.profile),
            "emotion2": emotion.state if emotion else "off",
            "emotion2Error": emotion.error if emotion else None,
            "wake": wake.model.state if wake else "off",
            "wakeError": wake.model.error if wake else None,
        }

    @app.post("/stt/warm", status_code=204)
    def warm() -> None:
        if stt is not None:
            stt.warm()
        if emotion is not None:
            emotion.warm()

    @app.post("/speaker/profile", status_code=204)
    def set_profile(req: ProfileRequest) -> None:
        if speaker is None:
            raise HTTPException(status_code=503, detail="voiceprints are off")
        try:
            speaker.set_profile(req.embedding, req.you, req.other)
        except ValueError as err:
            raise HTTPException(status_code=400, detail=str(err)) from err

    @app.post("/speaker/retry", status_code=204)
    def retry_speaker() -> None:
        """After the voiceprint model failed to download or load: try again (no-op otherwise)"""
        model = speaker.model if speaker else None
        if model is not None and hasattr(model, "retry"):
            model.retry()

    @app.post("/speaker/embed")
    async def embed(request: Request, rate: int = 16000):
        if speaker is None or speaker.model is None or speaker.state != "ready":
            raise HTTPException(status_code=503, detail=f"the voiceprint model is {speaker.state if speaker else 'off'}")
        if rate != 16000:
            raise HTTPException(status_code=400, detail="rate must be 16000")
        pcm = await request.body()
        if len(pcm) > rate * 2 * MAX_SECONDS:
            raise HTTPException(status_code=413, detail=f"at most {MAX_SECONDS} s of audio")
        from .tone import measure

        audio = pcm16_to_float(pcm)
        tone = measure(audio, rate)
        if tone is None or tone.speech < 1.0:
            raise HTTPException(status_code=422, detail="too little speech")
        loop = asyncio.get_running_loop()
        try:
            vec = await loop.run_in_executor(None, speaker.model.embed, audio, rate)
        except ValueError as err:
            raise HTTPException(status_code=422, detail=str(err)) from err
        except Exception as err:
            log.exception("voiceprint failed")
            raise HTTPException(status_code=500, detail=f"{type(err).__name__}: {err}") from err
        return {"embedding": [round(float(x), 6) for x in vec], "speech": tone.speech}

    @app.post("/wake/feed")
    async def wake_feed(request: Request, session: str = "app", sensitivity: str = "normal"):
        if wake is None:
            raise HTTPException(status_code=503, detail="the wake word is off")
        if not 1 <= len(session) <= 40:
            raise HTTPException(status_code=400, detail="bad session")
        pcm = await request.body()
        if len(pcm) > WAKE_RATE * 2 * MAX_FEED_SECONDS or len(pcm) % 2:
            raise HTTPException(status_code=413, detail=f"at most {MAX_FEED_SECONDS} s of 16-bit audio at a time")
        samples = pcm16_to_float(pcm)
        loop = asyncio.get_running_loop()
        try:
            return await loop.run_in_executor(None, wake.feed, session, sensitivity, samples)
        except Exception as err:
            log.exception("wake word failed")
            raise HTTPException(status_code=500, detail=f"{type(err).__name__}: {err}") from err

    @app.post("/wake/reset", status_code=204)
    def wake_reset(session: str = "app") -> None:
        if wake is not None:
            wake.reset(session)

    @app.post("/stt")
    async def recognise(request: Request, rate: int = 16000):
        if stt is None or stt.state != "ready":
            raise HTTPException(status_code=503, detail=f"speech recognition is {stt.state if stt else 'off'}")
        if not 8000 <= rate <= 48000:
            raise HTTPException(status_code=400, detail="rate must be 8000-48000")
        pcm = await request.body()
        if len(pcm) > rate * 2 * MAX_SECONDS:
            raise HTTPException(status_code=413, detail=f"at most {MAX_SECONDS} s of audio")
        loop = asyncio.get_running_loop()
        try:
            heard = await loop.run_in_executor(None, stt.transcribe, pcm, rate)
        except Exception as err:
            log.exception("recognition failed")
            raise HTTPException(status_code=500, detail=f"{type(err).__name__}: {err}") from err
        fixed = fix_terms(heard.text, (terms or _NO_FILE).get())
        if fixed != heard.text:
            heard = replace(heard, text=fixed, raw=heard.text)
        return await loop.run_in_executor(None, listen_more, heard.to_json(), pcm, rate, speaker, emotion)

    @app.post("/tts/stream")
    async def tts_stream(req: SpeakRequest):
        if engine.state != "ready":
            raise HTTPException(status_code=503, detail=f"voice is {engine.state}")

        loop = asyncio.get_running_loop()
        queue: asyncio.Queue = asyncio.Queue()
        cancel = threading.Event()

        def put(item) -> None:
            try:
                loop.call_soon_threadsafe(queue.put_nowait, item)
            except RuntimeError:  # loop closed: the server is shutting down
                cancel.set()

        def work() -> None:
            try:
                for chunk in engine.stream(req.text, emotion=req.emotion, speed=req.speed, cancel=cancel):
                    if cancel.is_set():
                        break
                    put(("chunk", chunk))
                put(("end", None))
            except Exception as err:
                log.exception("synthesis failed")
                put(("error", f"{type(err).__name__}: {err}"))

        async def body():
            t0 = time.perf_counter()
            first_ms = None
            audio_s = 0.0
            worker = loop.run_in_executor(None, work)
            try:
                while True:
                    kind, item = await queue.get()
                    if kind == "chunk":
                        if first_ms is None and item.pcm:
                            first_ms = round((time.perf_counter() - t0) * 1000)
                        audio_s += item.seconds
                        yield _line({
                            "type": "audio",
                            "sampleRate": item.sample_rate,
                            "pcm": base64.b64encode(item.pcm).decode("ascii"),
                            "subtitles": item.subtitles,
                        })
                    elif kind == "end":
                        yield _line({
                            "type": "end",
                            "audioSeconds": round(audio_s, 3),
                            "firstAudioMs": first_ms,
                            "totalMs": round((time.perf_counter() - t0) * 1000),
                        })
                        break
                    else:
                        yield _line({"type": "error", "message": item})
                        break
            finally:
                cancel.set()  # client went away or we are done: stop synthesising
                worker.add_done_callback(lambda f: f.exception())  # never leave it unobserved

        return StreamingResponse(body(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})

    @app.post("/presets/make")
    async def presets_make(req: MakeRequest, request: Request):
        if presets_dir is None:
            raise HTTPException(status_code=501, detail="no folder for pre-made lines")
        if engine.state != "ready":
            raise HTTPException(status_code=503, detail=f"voice is {engine.state}")
        speaks = engine.info().get("language", "zh")
        if req.language is not None and req.language != speaks:
            raise HTTPException(status_code=409, detail=f"this voice speaks {speaks}, not {req.language}")
        try:
            import numpy as np
            import soundfile as sf
        except ImportError as err:
            raise HTTPException(status_code=501, detail=f"cannot write FLAC: {err}") from err

        cancel = threading.Event()
        checking = req.check and stt is not None and stt.state == "ready"

        def take(text: str) -> tuple[bytes, int]:
            pcm = bytearray()
            rate = 32000
            for chunk in engine.stream(text, emotion=req.emotion, speed=1.0, cancel=cancel):
                if cancel.is_set():
                    break
                pcm += chunk.pcm
                rate = chunk.sample_rate
            return bytes(pcm), rate

        def work() -> dict | None:
            best: dict | None = None
            tries = 0
            for _ in range(req.attempts):
                if cancel.is_set():
                    return None
                tries += 1
                # The model tends to stop at a sentence end inside the line, sometimes with the rest of
                # the take silent ("All right. I'll take my exit for now." came out as "All right." in
                # every take): later takes read those sentence ends as commas.
                pcm, rate = take(req.text if tries == 1 else soften_sentence_ends(req.text))
                if cancel.is_set():
                    return None
                seconds = len(pcm) / 2 / rate
                heard = ""
                if checking:
                    try:
                        heard = stt.transcribe(pcm, rate).text
                    except Exception:  # can't listen to it: judge it by its length only
                        log.exception("checking a pre-made line failed")
                s = score(req.text, heard) if checking else 1.0
                good = length_ok(req.text, seconds) and s >= PASS_SCORE
                rank = (good, s, -abs(seconds - expected_seconds(req.text)))
                if best is None or rank > best["rank"]:
                    best = {"rank": rank, "pcm": pcm, "rate": rate, "seconds": seconds, "heard": heard, "score": s, "ok": good}
                if good:
                    break
            if best is None or not best["pcm"]:
                raise RuntimeError("nothing was said")
            presets_dir.mkdir(parents=True, exist_ok=True)
            final = presets_dir / f"{req.stem}.flac"
            tmp = presets_dir / f".{req.stem}.flac.tmp"
            samples = np.frombuffer(best["pcm"], dtype="<i2")
            sf.write(str(tmp), samples, best["rate"], format="FLAC", subtype="PCM_16")
            os.replace(tmp, final)
            return {"seconds": round(best["seconds"], 3), "attempts": tries, "heard": best["heard"],
                    "score": best["score"], "ok": best["ok"], "checked": checking}

        loop = asyncio.get_running_loop()
        job = loop.run_in_executor(None, work)
        try:
            while not job.done():
                await asyncio.wait({job}, timeout=0.2)
                if not job.done() and await request.is_disconnected():
                    cancel.set()
            result = job.result()
        except Exception as err:
            log.exception("making a pre-made line failed")
            raise HTTPException(status_code=500, detail=f"{type(err).__name__}: {err}") from err
        finally:
            cancel.set()
        if result is None:
            raise HTTPException(status_code=499, detail="cancelled")
        return result

    return app
