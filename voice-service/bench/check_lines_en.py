"""Try Phrolova's English voice (Rae Lim, Richopera's community model) before it goes into the app.

Run on the Mac with the app's own Python environment, read only:

    PY="$HOME/Library/Application Support/phrolova-companion/voice/venv/bin/python"
    PYTHONDONTWRITEBYTECODE=1 "$PY" check_lines_en.py --trial ~/phrolova-companion/.voice-bench/en-trial

The trial folder holds what the first phase fetched:

    model/        the English GPT (*.ckpt) and SoVITS (*.pth) weights, found by searching
    gsv-models/   gsv-tts-lite's base models: a copy of g2p/ (its English dictionary writes a
                  cache file next to itself) and links to the app's other base models
    refs/refs.tsv one reference clip per emotion: emotion, file, start, end, seconds, transcript, ...

Every line is spoken --runs times (CPU, no BERT: BERT only helps Chinese), heard back with
SenseVoice (read from the app's voice dir) and scored by words. WAVs, results.json and
results.md go to --out; the best lines of each emotion and the game's own clips are copied to
--listen for Breeze. Nothing is played, and the app's voice dir is never written.
"""

from __future__ import annotations

import argparse
import contextlib
import csv
import difflib
import json
import re
import shutil
import time
from pathlib import Path

import numpy as np

LINES: dict[str, list[str]] = {
    "平静": [
        "I'm here. Take your time.",
        "It's snowing already? That's early.",
        "Failure itself isn't frightening. Getting used to it is.",
        "The night is quiet. I prefer it this way.",
        "Breeze, you should drink some water.",
        "Every melody ends. That's what makes it worth hearing.",
        "I finished reading the score you left on the desk.",
        "It's half past eleven. You said you'd sleep at eleven.",
    ],
    "微笑": [
        "You're back. How was your day?",
        "Mm, this piece isn't bad at all.",
        "You remembered. I'm a little impressed.",
        "Come, sit with me for a while.",
        "Good morning, Breeze. The light suits you today.",
        "That's a better answer than I expected.",
        "Shall we listen to something together?",
        "I saved you the seat by the window.",
    ],
    "轻笑": [
        "Ha, you really haven't changed one bit.",
        "Is that worth celebrating? Fine, then.",
        "You call that a plan? How charming.",
        "Oh? So you do listen when I talk.",
        "Careful. You're starting to sound like me.",
        "Hm, I'll pretend I didn't see that.",
        "You lost to a cat? Again?",
    ],
    "害羞": [
        "Stop staring at me like that...",
        "I'll only say this once.",
        "It's not that I missed you. The room was just too quiet.",
        "Don't read too much into it.",
        "...Thank you. For staying.",
        "You're standing a little too close.",
        "If you tell anyone about this, I'll deny it.",
    ],
    "不悦": [
        "I'm here, waiting for you.",
        "This arrangement has no grace at all.",
        "Don't bring that up again.",
        "You stayed up late again?",
        "Stop poking me. I'm busy.",
        "That was careless, and you know it.",
        "If you're going to ignore me, at least do it quietly.",
        "Enough. Put the phone down.",
    ],
    "惊讶": [
        "It's snowing? Already?",
        "What did you just say?",
        "You play the piano too?",
        "Wait, today is your birthday?",
        "Oh. You're home early.",
        "Three hours? You've been working for three hours straight?",
        "That's... not what I expected.",
    ],
    "哀伤": [
        "Some melodies can never be heard again.",
        "It was raining the day she left, too.",
        "Memories fade, but the silence they leave behind doesn't.",
        "I used to play this for someone. A long time ago.",
        "Even the brightest stage goes dark in the end.",
        "Don't worry about me. I'm used to being alone.",
        "Everything I loved turned into an echo.",
    ],
    "思考": [
        "Let me think... maybe a different key would be better.",
        "I don't have an answer to that yet.",
        "Hmm. If the tempo were slower, the ending might land.",
        "Why would anyone build a city on the edge of the sea?",
        "There's a pattern here. I just can't see it yet.",
        "Perhaps the question itself is wrong.",
        "Give me a moment. I'm counting the beats.",
        "What would you do, if you could start over?",
    ],
}
EMOTION_NAMES = {"平静": "calm", "微笑": "smile", "轻笑": "chuckle", "害羞": "shy",
                 "不悦": "displeased", "惊讶": "surprised", "哀伤": "sad", "思考": "thinking"}
CALM = "平静"
PASS = 0.8
SAMPLE_RATE = 32000
RETRIES = 2
CUT_MINLEN = 10
MIN_SPEECH_PER_WORD = 0.15  # seconds; she speaks about 0.3 s per word
MIN_SPEECH = 0.15

_SENTENCE = re.compile(r"(?:[.!?…]+)[\"'”’)\]]*(?=\s|$)")
_WORD = re.compile(r"[A-Za-z0-9]+(?:'[A-Za-z]+)?")


def sentences(text: str) -> list[str]:
    """Split after . ! ? or … followed by a space; the pieces join back into the text."""
    out, pos = [], 0
    for m in _SENTENCE.finditer(text):
        out.append(text[pos:m.end()])
        pos = m.end()
    if pos < len(text):
        out.append(text[pos:])
    merged: list[str] = []
    for piece in out:
        if merged and not _WORD.search(piece):
            merged[-1] += piece
        elif merged and not _WORD.search(merged[-1]):
            merged[-1] += piece
        else:
            merged.append(piece)
    return [p.strip() for p in merged if p.strip()]


_CONTRACTIONS = (("won't", "will not"), ("can't", "can not"), ("n't", " not"), ("'re", " are"), ("'m", " am"),
                 ("'ll", " will"), ("'ve", " have"), ("'d", " would"), ("'s", " is"))


def words(text: str) -> list[str]:
    """Lower-case words with contractions spelt out, so "you're" and "you are" match."""
    text = text.lower().replace("’", "'")
    for short, full in _CONTRACTIONS:
        text = text.replace(short, full)
    return _WORD.findall(text)


def score(want: str, got: str) -> float:
    return round(difflib.SequenceMatcher(None, words(want), words(got)).ratio(), 2)


def speech_seconds(audio: np.ndarray, sample_rate: int, threshold: float = 0.02) -> float:
    audio = np.asarray(audio, dtype=np.float32).reshape(-1)
    frame = max(1, sample_rate // 50)
    n = len(audio) // frame
    if n == 0:
        return 0.0
    rms = np.sqrt(np.mean(audio[: n * frame].reshape(n, frame) ** 2, axis=1))
    return float(np.count_nonzero(rms > threshold)) * frame / sample_rate


def needed_speech(text: str) -> float:
    return max(MIN_SPEECH, MIN_SPEECH_PER_WORD * (len(words(text)) - 1))


def find_one(folder: Path, pattern: str) -> Path:
    found = sorted(folder.rglob(pattern))
    if len(found) != 1:
        raise SystemExit(f"expected one {pattern} under {folder}, found {[str(p) for p in found]}")
    return found[0]


def transcript_column(header: list[str]) -> str:
    """The column with the clip's exact words, not what speech recognition heard."""
    for name in header:
        low = name.lower()
        if ("transcript" in low or "english" in low or low in ("text", "en", "en_text")) and not any(
                k in low for k in ("sense", "asr", "heard", "recogn", "stt")):
            return name
    raise SystemExit(f"refs.tsv has no transcript column: {header}")


def read_refs(trial: Path, overrides: list[str]) -> dict[str, tuple[Path, str]]:
    refs: dict[str, tuple[Path, str]] = {}
    with open(trial / "refs" / "refs.tsv", encoding="utf-8") as f:
        reader = csv.DictReader(f, delimiter="\t")
        column = transcript_column(list(reader.fieldnames or []))
        for row in reader:
            emotion = (row.get("emotion") or "").strip()
            file = (row.get("file") or "").strip()
            text = (row.get(column) or "").strip()
            if not (emotion and file and text):
                continue
            path = Path(file) if Path(file).is_absolute() else trial / "refs" / Path(file).name
            if path.is_file():
                refs[emotion] = (path, text)
    for item in overrides:  # EMOTION=FILE::TRANSCRIPT, FILE relative to <trial>/refs
        emotion, _, rest = item.partition("=")
        file, _, text = rest.partition("::")
        path = Path(file).expanduser()
        path = path if path.is_absolute() else trial / "refs" / path
        if not (emotion and text and path.is_file()):
            raise SystemExit(f"--ref wants EMOTION=FILE::TRANSCRIPT with an existing file, got {item!r}")
        refs[emotion] = (path, text)
    if CALM not in refs:
        raise SystemExit(f"no calm (平静) clip in {trial / 'refs' / 'refs.tsv'}")
    return refs


class Voice:
    def __init__(self, trial: Path, refs: dict[str, tuple[Path, str]], device: str):
        from gsv_tts import TTS, cut_text

        self.refs = refs
        self.cut_text = cut_text
        self.tts = TTS(models_dir=str(trial / "gsv-models"), device=device, use_bert=False)
        self.tts.load_gpt_model(str(find_one(trial / "model", "*.ckpt")))
        self.tts.load_sovits_model(str(find_one(trial / "model", "*.pth")))
        for emotion in refs:  # each clip is analysed on first use
            self.say("Mm.", emotion)

    def _clips(self, text: str, emotion: str, speed: float):
        ref, ref_text = self.refs.get(emotion, self.refs[CALM])
        gen = self.tts.infer_stream(
            spk_audio_path=str(self.refs[CALM][0]),  # timbre always from the calm clip
            prompt_audio_path=str(ref),
            prompt_audio_text=ref_text,
            text=text,
            text_language="en",
            prompt_language="en",
            return_subtitles=True,
            is_cut_text=False,
            speed=speed,
            debug=False,
        )
        with contextlib.closing(gen):
            yield from gen

    def _segment(self, text: str, emotion: str, speed: float) -> tuple[list, int]:
        """A segment's clips, made again when it comes out cut short; returns (clips, retries)."""
        need = needed_speech(text)
        best, best_speech = [], -1.0
        for attempt in range(RETRIES + 1):
            clips = list(self._clips(text, emotion, speed))
            speech = sum(speech_seconds(c.audio_data, int(c.samplerate)) for c in clips)
            if speech >= need:
                return clips, attempt
            if speech > best_speech:
                best, best_speech = clips, speech
        return best, RETRIES + 1

    def say(self, text: str, emotion: str, speed: float = 1.0) -> dict:
        t0 = time.perf_counter()
        first = None
        audio: list[np.ndarray] = []
        subtitles: list[dict] = []
        retries = 0
        offset = 0.0
        segments = [c for s in sentences(text) for c in self.cut_text(s, CUT_MINLEN)]
        for segment in segments:
            clips, tries = self._segment(segment, emotion, speed)
            retries += tries
            for clip in clips:
                if first is None:
                    first = time.perf_counter() - t0
                data = np.asarray(clip.audio_data, dtype=np.float32).reshape(-1)
                for sub in clip.subtitles or []:
                    subtitles.append({"text": sub.get("text"),
                                      "start": None if sub.get("start_s") is None else round(sub["start_s"] + offset, 2),
                                      "end": None if sub.get("end_s") is None else round(sub["end_s"] + offset, 2)})
                audio.append(data)
                offset += len(data) / SAMPLE_RATE
        joined = np.concatenate(audio) if audio else np.zeros(0, dtype=np.float32)
        return {"audio": joined, "first": first, "synth": time.perf_counter() - t0, "retries": retries,
                "segments": segments, "subtitles": subtitles}


class Ears:
    def __init__(self, voice_dir: Path):
        import sherpa_onnx

        model = voice_dir / "models" / "sensevoice"
        self.rec = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(model / "model.int8.onnx"), tokens=str(model / "tokens.txt"),
            num_threads=2, use_itn=True, language="en")

    def __call__(self, audio: np.ndarray, sample_rate: int) -> str:
        audio = np.asarray(audio, dtype=np.float32)
        if sample_rate == 32000:  # SenseVoice wants 16 kHz: average pairs (good enough to transcribe)
            audio = audio[: len(audio) // 2 * 2].reshape(-1, 2).mean(axis=1)
            sample_rate = 16000
        stream = self.rec.create_stream()
        stream.accept_waveform(sample_rate, audio)
        self.rec.decode_stream(stream)
        return str(stream.result.text).strip()


def safe_name(text: str, limit: int = 60) -> str:
    name = re.sub(r"[/:\\\0]", " ", text).strip()
    return name[:limit].rstrip(" .")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--trial", default=".voice-bench/en-trial")
    ap.add_argument("--voice-dir", default=str(Path.home() / "Library/Application Support/phrolova-companion/voice"),
                    help="the app's voice dir, read only (for SenseVoice)")
    ap.add_argument("--out", default=None, help="default: <trial>/check")
    ap.add_argument("--listen", default=str(Path.home() / "Desktop" / "弗洛洛英文配音-试听"),
                    help="where to copy the best lines for Breeze; empty to skip")
    ap.add_argument("--per-emotion", type=int, default=2, help="lines per emotion copied to --listen")
    ap.add_argument("--runs", type=int, default=1)
    ap.add_argument("--emotions", default=",".join(LINES))
    ap.add_argument("--device", default="cpu", choices=["cpu", "mps"])
    ap.add_argument("--ref", action="append", default=[], help="EMOTION=FILE::TRANSCRIPT, replaces that emotion's clip")
    args = ap.parse_args()

    import soundfile as sf

    trial = Path(args.trial).expanduser().resolve()
    out = Path(args.out).expanduser().resolve() if args.out else trial / "check"
    refs = read_refs(trial, args.ref)
    print("refs:", {e: (p.name, t) for e, (p, t) in refs.items()}, flush=True)
    t0 = time.perf_counter()
    voice = Voice(trial, refs, args.device)
    load_seconds = round(time.perf_counter() - t0, 1)
    print(f"voice loaded in {load_seconds} s", flush=True)
    hear = Ears(Path(args.voice_dir).expanduser())

    results = []
    for emotion in [e for e in args.emotions.split(",") if e]:
        for n, text in enumerate(LINES.get(emotion, [])):
            for run in range(args.runs):
                said = voice.say(text, emotion)
                audio = said["audio"]
                wav = out / "wav" / EMOTION_NAMES.get(emotion, emotion) / f"{n + 1}-{run + 1}.wav"
                wav.parent.mkdir(parents=True, exist_ok=True)
                sf.write(wav, audio, SAMPLE_RATE, subtype="PCM_16")
                heard = hear(audio, SAMPLE_RATE)
                seconds = len(audio) / SAMPLE_RATE
                row = {
                    "emotion": emotion, "n": n + 1, "text": text, "run": run + 1,
                    "wav": str(wav.relative_to(out)), "heard": heard, "score": score(text, heard),
                    "firstAudio": None if said["first"] is None else round(said["first"], 2),
                    "synthSeconds": round(said["synth"], 2), "seconds": round(seconds, 2),
                    "speech": round(speech_seconds(audio, SAMPLE_RATE), 2), "retries": said["retries"],
                    "segments": said["segments"], "subtitles": said["subtitles"],
                }
                row["ok"] = row["score"] >= PASS
                results.append(row)
                print(json.dumps({k: v for k, v in row.items() if k != "subtitles"}, ensure_ascii=False), flush=True)

    out.mkdir(parents=True, exist_ok=True)
    (out / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    passed = sum(1 for r in results if r["ok"])
    firsts = sorted(r["firstAudio"] for r in results if r["firstAudio"] is not None)
    rtfs = sorted(r["synthSeconds"] / r["seconds"] for r in results if r["seconds"])
    md = [f"# English voice check ({args.device}, no BERT)", "",
          f"Loaded in {load_seconds} s. Passed {passed}/{len(results)} (score ≥ {PASS}).", ""]
    if firsts:
        md.append(f"First audio: median {firsts[len(firsts) // 2]} s, max {firsts[-1]} s. "
                  f"Synthesis time / audio length: median {rtfs[len(rtfs) // 2]:.2f}, max {rtfs[-1]:.2f}.")
    md += ["", "| emotion | passed | retries |", "|---|---|---|"]
    for emotion in LINES:
        rows = [r for r in results if r["emotion"] == emotion]
        if rows:
            md.append(f"| {emotion} | {sum(1 for r in rows if r['ok'])}/{len(rows)} | "
                      f"{sum(r['retries'] for r in rows)} |")
    md += ["", "| emotion | text | run | score | heard | first audio | synth | seconds | retries | wav |",
           "|---|---|---|---|---|---|---|---|---|---|"]
    for r in results:
        md.append(f"| {r['emotion']} | {r['text']} | {r['run']} | {r['score']} | {r['heard']} | {r['firstAudio']} | "
                  f"{r['synthSeconds']} | {r['seconds']} | {r['retries']} | {r['wav']} |")
    (out / "results.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"results in {out / 'results.md'}", flush=True)

    if not args.listen:
        return
    listen = Path(args.listen).expanduser()
    (listen / "游戏原声").mkdir(parents=True, exist_ok=True)
    notes = ["弗洛洛英文配音试听（英文声优 Rae Lim；社区模型 Richopera，仅个人使用，不要发出去）", "",
             "「游戏原声」是游戏里她的英文语音，当参考音用；其余是模型念的新句子。", ""]
    for i, (emotion, (path, text)) in enumerate(refs.items(), 1):
        dest = listen / "游戏原声" / f"{i} {emotion}{path.suffix}"
        shutil.copyfile(path, dest)
        notes.append(f"游戏原声/{dest.name}：{text}")
    notes.append("")
    k = 0
    for emotion in LINES:
        rows = [r for r in results if r["emotion"] == emotion]
        rows.sort(key=lambda r: (-r["score"], r["retries"], r["n"]))
        for r in rows[: args.per_emotion]:
            k += 1
            dest = listen / f"{k:02d} {emotion} {safe_name(r['text'])}.wav"
            shutil.copyfile(out / r["wav"], dest)
            notes.append(f"{dest.name}：{r['text']}")
    (listen / "说明.txt").write_text("\n".join(notes) + "\n", encoding="utf-8")
    print(f"listening copies in {listen}", flush=True)


if __name__ == "__main__":
    main()
