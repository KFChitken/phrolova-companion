"""Command line for the voice service.

    phrolova-voice setup  [--voice-dir D] [--device cpu|mps] [--bert/--no-bert] [--language zh|en]
    phrolova-voice serve  --port N [--voice-dir D] [--device cpu|mps|auto] [--bert/--no-bert] [--language zh|en]
                          [--parent-pid P] [--fake] [--no-stt] [--emotion-model]   (token in PHROLOVA_VOICE_TOKEN)
    phrolova-voice status [--voice-dir D] [--language zh|en]
    phrolova-voice say    TEXT --out file.wav [--emotion 平静] [--device ...] [--bert/--no-bert] [--language zh|en]

--language picks her voice: zh (张琦, the default) or en (Rae Lim). Each has its own model, reference
clips and pre-made lines; listening is the same for both.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import secrets
import sys
import threading
import time
from pathlib import Path

from . import __version__
from .assets import (
    fetch_base_models,
    fetch_reference_clips,
    fetch_speaker_model,
    fetch_stt_model,
    fetch_voice_model,
    load_installed,
    refresh_reference_clips,
    write_installed,
)
from .paths import LANGUAGES, Layout

log = logging.getLogger("phrolova_voice")


def _setup_logging(verbose: bool = False) -> None:
    logging.basicConfig(
        level=logging.DEBUG if verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        stream=sys.stderr,
        force=True,
    )


def cmd_setup(args) -> int:
    layout = Layout.at(args.voice_dir)
    layout.root.mkdir(parents=True, exist_ok=True)
    lang = args.language
    print(f"[1/4] Phrolova's voice model ({lang}) -> {layout.voice_models_for(lang)}", flush=True)
    gpt, sovits = fetch_voice_model(layout, language=lang)
    print(f"[2/4] reference clips -> {layout.refs_for(lang)}", flush=True)
    refs = fetch_reference_clips(layout, language=lang)
    print(f"[3/4] base models ({args.device}, BERT {'on' if args.bert else 'off'}) -> {layout.gsv_models}", flush=True)
    fetch_base_models(layout, args.device, args.bert)
    write_installed(layout, gpt, sovits, refs, lang)
    print(f"[4/4] speech recognition -> {layout.stt_models}", flush=True)
    try:
        fetch_stt_model(layout)
    except Exception as err:  # she can speak without it; `serve` tries again
        print(f"speech recognition not downloaded ({err}); it is fetched again on the next start", flush=True)
    print("done", flush=True)
    return 0


def cmd_status(args) -> int:
    layout = Layout.at(args.voice_dir)
    inst = load_installed(layout, args.language)
    print(json.dumps({
        "voiceDir": str(layout.root),
        "language": args.language,
        "installed": inst is not None,
        "emotions": sorted(inst.refs) if inst else [],
    }, ensure_ascii=False))
    return 0 if inst else 1


def _make_engine(args):
    if getattr(args, "fake", False):
        from .engine import FakeEngine

        return FakeEngine(language=args.language)
    from .engine import GsvEngine

    layout = Layout.at(args.voice_dir)
    inst = load_installed(layout, args.language)
    if inst is None:
        raise SystemExit(f"{args.language} voice files are not installed in {layout.root}; "
                         f"run `phrolova-voice setup --language {args.language}` first")
    # clips added in a newer version of the app are fetched while the model loads
    return GsvEngine(layout.gsv_models, inst, device=args.device, bert=args.bert,
                     prepare=lambda i: refresh_reference_clips(layout, i))


def _make_stt(args):
    if getattr(args, "no_stt", False):
        return None
    if getattr(args, "fake", False):
        from .stt import FakeStt

        return FakeStt(os.environ.get("PHROLOVA_STT_FAKE_TEXT") or "我回来了。")
    from .stt import SttEngine

    layout = Layout.at(args.voice_dir)
    stt = SttEngine(layout.stt_models, fetch=lambda: fetch_stt_model(layout))
    stt.start_loading()
    return stt


def _make_speaker(args):
    """Voiceprints go with listening: no speech recognition, no voiceprint."""
    from .speaker import SpeakerJudge

    if getattr(args, "no_stt", False):
        return None
    if getattr(args, "fake", False):
        from .speaker import FakeSpeaker

        return SpeakerJudge(FakeSpeaker())
    from .speaker import SpeakerModel

    layout = Layout.at(args.voice_dir)
    model = SpeakerModel(layout.speaker_model, fetch=lambda: fetch_speaker_model(layout))
    model.start_loading()
    return SpeakerJudge(model)


def _make_wake(args):
    """Her name as a wake word goes with listening; the model loads only once the app feeds it."""
    if getattr(args, "no_stt", False):
        return None
    from .wake import FakeWake, WakeModel, WakeSessions, fetch_wake_model

    if getattr(args, "fake", False):
        return WakeSessions(FakeWake(float(os.environ.get("PHROLOVA_WAKE_FAKE_AFTER") or 1.0)))
    layout = Layout.at(args.voice_dir)
    return WakeSessions(WakeModel(layout.wake_models, fetch=lambda: fetch_wake_model(layout.wake_models)))


def _make_emotion(args):
    if getattr(args, "no_stt", False) or not getattr(args, "emotion_model", False):
        return None
    if getattr(args, "fake", False):
        from .emotion import FakeEmotion

        return FakeEmotion(os.environ.get("PHROLOVA_EMOTION_FAKE") or "happy")
    from .emotion import Emotion2Vec, fetch_emotion_model

    layout = Layout.at(args.voice_dir)
    model = Emotion2Vec(layout.emotion_models, fetch=lambda: fetch_emotion_model(layout.emotion_models))
    model.start_loading()
    return model


def _watch_parent(pid: int) -> None:
    """Exit when the app that started us is gone, so no orphan keeps the model in memory."""

    def loop():
        while True:
            time.sleep(2)
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                log.info("parent %d is gone; exiting", pid)
                os._exit(0)
            except PermissionError:
                pass  # exists but not ours to signal; still alive

    threading.Thread(target=loop, name="parent-watch", daemon=True).start()


def cmd_serve(args) -> int:
    import uvicorn

    from .server import create_app

    token = os.environ.get("PHROLOVA_VOICE_TOKEN") or ""
    if not token:
        token = secrets.token_urlsafe(24)
        print(f"PHROLOVA_VOICE_TOKEN not set; using {token}", file=sys.stderr, flush=True)
    if args.parent_pid:
        _watch_parent(args.parent_pid)
    engine = _make_engine(args)
    if hasattr(engine, "start_loading") and engine.state == "loading":
        engine.start_loading()
    from .terms import TermsFile

    layout = Layout.at(args.voice_dir)
    app = create_app(engine, token, _make_stt(args), TermsFile(layout.stt_words),
                     speaker=_make_speaker(args), emotion=_make_emotion(args), wake=_make_wake(args),
                     presets_dir=layout.presets_for(args.language))
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning", access_log=False)
    return 0


def cmd_say(args) -> int:
    import numpy as np
    import soundfile as sf

    engine = _make_engine(args)
    if engine.state == "loading":
        engine._load()  # load synchronously; the CLI has nothing else to do meanwhile
    if engine.state != "ready":
        raise SystemExit(f"voice failed to load: {engine.error}")
    t0 = time.perf_counter()
    first = None
    pcm = bytearray()
    subs = []
    rate = 32000
    for chunk in engine.stream(args.text, emotion=args.emotion, speed=args.speed):
        if first is None and chunk.pcm:
            first = time.perf_counter() - t0
        pcm += chunk.pcm
        subs += chunk.subtitles
        rate = chunk.sample_rate
    total = time.perf_counter() - t0
    audio = np.frombuffer(bytes(pcm), dtype="<i2")
    sf.write(args.out, audio, rate)
    Path(args.out).with_suffix(".json").write_text(json.dumps(subs, ensure_ascii=False, indent=1), encoding="utf-8")
    secs = len(audio) / rate
    print(json.dumps({"firstAudioS": round(first or total, 3), "totalS": round(total, 3), "audioS": round(secs, 3),
                      "subtitles": len(subs)}, ensure_ascii=False))
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="phrolova-voice", description="Local voice service for Phrolova")
    ap.add_argument("--version", action="version", version=__version__)
    ap.add_argument("-v", "--verbose", action="store_true")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def language_opt(p):
        p.add_argument("--language", choices=list(LANGUAGES), default="zh", help="her voice: zh (张琦) or en (Rae Lim)")

    def engine_opts(p, device_default="cpu"):
        p.add_argument("--voice-dir", type=Path, default=None)
        p.add_argument("--device", choices=["cpu", "mps", "auto"], default=device_default)
        p.add_argument("--bert", action=argparse.BooleanOptionalAction, default=True)
        language_opt(p)

    p = sub.add_parser("setup", help="download the voice model, reference clips and base models")
    engine_opts(p)
    p.set_defaults(func=cmd_setup)

    p = sub.add_parser("status", help="print whether setup has finished")
    p.add_argument("--voice-dir", type=Path, default=None)
    language_opt(p)
    p.set_defaults(func=cmd_status)

    p = sub.add_parser("serve", help="run the local HTTP service")
    engine_opts(p)
    p.add_argument("--port", type=int, required=True)
    p.add_argument("--parent-pid", type=int, default=0)
    p.add_argument("--fake", action="store_true", help="tones instead of her voice (no models needed)")
    p.add_argument("--no-stt", action="store_true", help="no speech recognition")
    p.add_argument("--emotion-model", action="store_true",
                   help="a second opinion on emotion from emotion2vec+ (needs the emotion extra)")
    p.set_defaults(func=cmd_serve)

    p = sub.add_parser("say", help="synthesise one line to a WAV file (for testing)")
    engine_opts(p)
    p.add_argument("text")
    p.add_argument("--out", required=True)
    p.add_argument("--emotion", default=None)
    p.add_argument("--speed", type=float, default=1.0)
    p.add_argument("--fake", action="store_true")
    p.set_defaults(func=cmd_say)
    return ap


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    _setup_logging(args.verbose)
    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
    if getattr(args, "device", None) == "auto" and args.cmd == "setup":
        args.device = "mps" if sys.platform == "darwin" else "cpu"
    return int(args.func(args) or 0)


if __name__ == "__main__":
    sys.exit(main())
