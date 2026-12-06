"""Check Phrolova's voice without listening: speak lines in each emotion, transcribe them back, score.

Run on the Mac, from the repository root (a git worktree is fine):

    uv run --project voice-service --frozen --extra gsv --with funasr \
        python voice-service/bench/check_lines.py --out .voice-bench/check

The voice model is read (never written) from the app's voice dir. The reference clips
are fetched as phrolova_voice.assets describes them into <out>/voice/refs, so this tests
exactly the clips the app would use. To try another clip for an emotion:

    --ref "不悦=/path/clip.wav::exact transcript of the clip。"

Each line is spoken --runs times through GsvEngine (the same code the service runs) and
transcribed with SenseVoice-Small; a line passes when the transcript matches the text
closely enough. WAV files, results.md and results.json go to --out. Nothing is played.
"""

from __future__ import annotations

import argparse
import difflib
import json
import logging
import re
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from phrolova_voice import engine as engine_mod  # noqa: E402
from phrolova_voice.assets import Installed, fetch_reference_clips, load_installed  # noqa: E402
from phrolova_voice.paths import Layout, default_voice_dir  # noqa: E402

LINES: dict[str, list[str]] = {
    "平静": ["我在这里等你。", "下雪了？这么早？", "失败本身并不可怕，可怕的是习惯它。"],
    "微笑": ["你回来了，今天过得怎么样？", "嗯，这首曲子还不错。"],
    "轻笑": ["哈，你还真是一点都没变。", "这种事也值得高兴吗？好吧。"],
    "害羞": ["别一直盯着我看……", "这句话，我只说一次。"],
    "不悦": ["我在这里等你。", "这种安排毫无美感。", "别再提那件事了。", "你又熬夜了？"],
    "惊讶": ["下雪了？这么早？", "你说什么？", "原来你也会弹琴？"],
    "哀伤": ["有些旋律，再也听不到了。", "她走的那天，也下着雨。"],
    "思考": ["让我想想……也许换个调会更好。", "这个问题，我还没有答案。"],
}
PASS = 0.8


class RetryCounter(logging.Handler):
    def __init__(self):
        super().__init__(logging.WARNING)
        self.count = 0

    def emit(self, record):
        if "cut short" in record.getMessage():
            self.count += 1


def plain(text: str) -> str:
    return "".join(re.findall(r"[一-鿿A-Za-z0-9]", text)).lower()


def score(want: str, got: str) -> float:
    return round(difflib.SequenceMatcher(None, plain(want), plain(got)).ratio(), 2)


class Transcriber:
    def __init__(self):
        try:
            from funasr import AutoModel
            from funasr.utils.postprocess_utils import rich_transcription_postprocess
        except ImportError:
            print("funasr is not installed: skipping transcription (add --with funasr)")
            self.model = None
            return
        self.post = rich_transcription_postprocess
        self.model = AutoModel(model="iic/SenseVoiceSmall", device="cpu", disable_update=True)

    def __call__(self, wav: Path) -> str | None:
        if self.model is None:
            return None
        res = self.model.generate(input=str(wav), language="zh", use_itn=True)
        return self.post(res[0]["text"]) if res else ""


def parse_refs(items: list[str]) -> dict[str, tuple[Path, str]]:
    out = {}
    for item in items:
        emotion, _, rest = item.partition("=")
        path, _, text = rest.partition("::")
        if not (emotion and path and text):
            raise SystemExit(f"--ref wants EMOTION=FILE::TRANSCRIPT, got {item!r}")
        out[emotion] = (Path(path).expanduser().resolve(), text)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--voice-dir", default=str(default_voice_dir()), help="the app's voice dir (read only)")
    ap.add_argument("--out", default=".voice-bench/check")
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--emotions", default=",".join(LINES), help="comma-separated")
    ap.add_argument("--line", action="append", default=[], help="EMOTION=TEXT, replaces that emotion's lines")
    ap.add_argument("--ref", action="append", default=[], help="EMOTION=FILE::TRANSCRIPT")
    ap.add_argument("--device", default="cpu", choices=["cpu", "mps"])
    ap.add_argument("--no-bert", action="store_true")
    ap.add_argument("--no-retry", action="store_true", help="turn the cut-short retry off, to compare")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    out = Path(args.out).resolve()
    live = load_installed(Layout.at(args.voice_dir))
    if live is None:
        raise SystemExit(f"no finished voice setup in {args.voice_dir}")
    mine = Layout(out / "voice")
    clips = fetch_reference_clips(mine)
    refs = {e: (mine.refs / c.file, c.text) for e, c in clips.items()}
    refs.update(parse_refs(args.ref))
    installed = Installed(gpt=live.gpt, sovits=live.sovits, refs=refs)

    lines = {e: list(v) for e, v in LINES.items()}
    custom: dict[str, list[str]] = {}
    for item in args.line:
        emotion, _, text = item.partition("=")
        custom.setdefault(emotion, []).append(text)
    lines.update(custom)
    emotions = [e for e in args.emotions.split(",") if e]

    if args.no_retry:
        engine_mod.RETRIES = 0
    counter = RetryCounter()
    logging.getLogger("phrolova_voice.engine").addHandler(counter)
    eng = engine_mod.GsvEngine(Layout.at(args.voice_dir).gsv_models, installed, device=args.device,
                               bert=not args.no_bert)
    eng._load()
    if eng.state != "ready":
        raise SystemExit(f"voice failed to load: {eng.error}")
    hear = Transcriber()

    import soundfile as sf

    results = []
    for emotion in emotions:
        for n, text in enumerate(lines.get(emotion, [])):
            for run in range(args.runs):
                before = counter.count
                t0 = time.perf_counter()
                first = None
                first_speech = None
                clips = 0
                pcm = bytearray()
                for chunk in eng.stream(text, emotion=emotion):
                    if chunk.pcm:
                        clips += 1
                        if first is None:
                            first = time.perf_counter() - t0
                            part = np.frombuffer(chunk.pcm, dtype="<i2").astype(np.float32) / 32767.0
                            first_speech = engine_mod.speech_seconds(part, chunk.sample_rate)
                    pcm += chunk.pcm
                synth = time.perf_counter() - t0
                audio = np.frombuffer(bytes(pcm), dtype="<i2").astype(np.float32) / 32767.0
                wav = out / "wav" / emotion / f"{n + 1}-{run + 1}.wav"
                wav.parent.mkdir(parents=True, exist_ok=True)
                sf.write(wav, audio, engine_mod.SAMPLE_RATE, subtype="PCM_16")
                heard = hear(wav)
                row = {
                    "emotion": emotion, "text": text, "run": run + 1, "wav": str(wav.relative_to(out)),
                    "firstAudio": None if first is None else round(first, 2),
                    "synthSeconds": round(synth, 2),
                    "seconds": round(len(audio) / engine_mod.SAMPLE_RATE, 2),
                    "clips": clips,
                    "firstSpeech": None if first_speech is None else round(first_speech, 2),
                    "speech": round(engine_mod.speech_seconds(audio, engine_mod.SAMPLE_RATE), 2),
                    "retries": counter.count - before,
                    "heard": heard,
                    "score": None if heard is None else score(text, heard),
                }
                row["ok"] = None if row["score"] is None else row["score"] >= PASS
                results.append(row)
                print(json.dumps(row, ensure_ascii=False), flush=True)

    out.mkdir(parents=True, exist_ok=True)
    (out / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    md = [f"# Voice check ({args.device}, BERT {'off' if args.no_bert else 'on'}, "
          f"retry {'off' if args.no_retry else 'on'})", "",
          "| emotion | passed | retries |", "|---|---|---|"]
    for emotion in emotions:
        rows = [r for r in results if r["emotion"] == emotion]
        passed = sum(1 for r in rows if r["ok"])
        md.append(f"| {emotion} | {passed}/{len(rows)} | {sum(r['retries'] for r in rows)} |")
    firsts = sorted(r["firstAudio"] for r in results if r["firstAudio"] is not None)
    rtfs = sorted(r["synthSeconds"] / r["seconds"] for r in results if r["seconds"])
    if firsts:
        md += ["", f"First audio: median {firsts[len(firsts) // 2]} s, max {firsts[-1]} s. "
                   f"Synthesis time / audio length: median {rtfs[len(rtfs) // 2]:.2f}, max {rtfs[-1]:.2f}."]
    md += ["", "| emotion | text | run | score | heard | first audio | synth | seconds | clips | first speech "
               "| retries | wav |",
           "|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for r in results:
        md.append(f"| {r['emotion']} | {r['text']} | {r['run']} | {r['score']} | {r['heard']} | "
                  f"{r['firstAudio']} | {r['synthSeconds']} | {r['seconds']} | {r['clips']} | "
                  f"{r['firstSpeech']} | {r['retries']} | {r['wav']} |")
    (out / "results.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"results in {out / 'results.md'}")


if __name__ == "__main__":
    main()
