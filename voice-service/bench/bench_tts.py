# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = [
#   "gsv-tts-lite==0.4.8",
#   "torch>=2.11",
#   "torchaudio>=2.11",
#   "huggingface_hub>=0.24",
#   "psutil",
#   "soundfile",
#   "numpy",
# ]
# ///
"""Speed benchmark for Phrolova's voice on this Mac.

Runs the community Phrolova Chinese GPT-SoVITS v2ProPlus model (Richopera, "pro"
generation) through gsv-tts-lite in streaming mode and measures, per sentence:
time to first audio, real-time factor (synthesis time / audio length) and memory.
Each configuration (device x BERT on/off) runs in its own subprocess so a crash
or memory growth in one does not affect the others. The fastest configuration
that passes is then run continuously for a while to catch thermal throttling
(the MacBook Air has no fan).

Usage:
    uv run --python 3.11 voice-service/bench/bench_tts.py \
        --ref-audio ref.wav --ref-text "exact transcript of ref.wav"

Results go to --out (default: ./.voice-bench/out): results.md, results.json and
one folder of WAV files per configuration, so the voice can be listened to.

The voice model is downloaded to this Mac only (its license allows personal,
non-commercial local use and forbids redistributing the weights).
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import subprocess
import sys
import time
from pathlib import Path

VOICE_REPO = "Richopera/Phrolova-zh-gpt-sovits-v2proplus"
VOICE_FILES = ("弗洛洛pro/弗洛洛pro-e15.ckpt", "弗洛洛pro/弗洛洛pro_e8_s1720.pth")
HF_ENDPOINTS = (None, "https://hf-mirror.com")

DEFAULT_VOICE_DIR = Path.home() / "Library" / "Application Support" / "phrolova-companion" / "voice"

# Pass lines from the approved plan.
MAX_FIRST_AUDIO_S = 1.0
MAX_RTF = 0.5
MAX_MEMORY_GB = 3.0

# Lines in her register, short to long, so latency is measured on realistic input.
SENTENCES = [
    "你来了。",
    "嗯，我在听。",
    "别急，这一乐章还没有结束。",
    "今天的天气不错，适合安静地听一首曲子。",
    "你又熬夜了吧？眼睛下面都是阴影。",
    "指挥棒可不是用来戳的。",
    "如果你愿意，我可以给你讲讲那首没写完的曲子。",
    "有些旋律，只有在寂静里才听得清。",
    "你说得对，是我想多了。",
    "嗯……让我想一想。",
    "我记得你上次说过，你喜欢下雨天。",
    "外面那么吵，你还能专心做事，真厉害。",
    "累了就休息一会儿吧，我会在这里等你。",
    "这个问题有点难，不过我们可以一起想办法。",
    "呵，你还真是有趣。",
    "每一个音符都有它该去的地方，人也一样。",
    "晚安，明天见。",
    "你今天的节拍，有点乱呢。",
    "等这件事做完，陪我去看看海，好吗？",
    "我不太擅长说这些话，但是……谢谢你。",
]

CONFIGS = [
    {"name": "mps-bert", "device": "mps", "bert": True},
    {"name": "mps-nobert", "device": "mps", "bert": False},
    {"name": "cpu-bert", "device": "cpu", "bert": True},
    {"name": "cpu-nobert", "device": "cpu", "bert": False},
]


# ---------------------------------------------------------------- download


def fetch_voice(voice_dir: Path) -> tuple[Path, Path]:
    """Download the two Phrolova weight files (skipped when already present)."""
    from huggingface_hub import hf_hub_download

    dest = voice_dir / "models" / "phrolova-zh"
    last_err: Exception | None = None
    for endpoint in HF_ENDPOINTS:
        try:
            paths = [Path(hf_hub_download(VOICE_REPO, f, local_dir=dest, endpoint=endpoint)) for f in VOICE_FILES]
            return paths[0], paths[1]
        except Exception as err:  # network or mirror failure: try the next endpoint
            print(f"[download] {endpoint or 'huggingface.co'} failed: {err}", file=sys.stderr)
            last_err = err
    raise SystemExit(f"Could not download {VOICE_REPO}: {last_err}")


def audio_seconds(path: Path) -> float:
    import av

    with av.open(str(path)) as f:
        stream = f.streams.audio[0]
        if stream.duration is not None and stream.time_base is not None:
            return float(stream.duration * stream.time_base)
        return float(f.duration or 0) / 1_000_000


# ---------------------------------------------------------------- worker


def synth(tts, ref_audio: str, ref_text: str, text: str):
    """Stream one sentence; return (first_audio_s, total_s, audio, samplerate, subtitles)."""
    import numpy as np

    t0 = time.perf_counter()
    first = None
    chunks = []
    subtitles = []
    rate = 32000
    for clip in tts.infer_stream(
        spk_audio_path=ref_audio,
        prompt_audio_path=ref_audio,
        prompt_audio_text=ref_text,
        text=text,
        text_language="zh",
        prompt_language="zh",
        return_subtitles=True,
        debug=False,
    ):
        if first is None:
            first = time.perf_counter() - t0
        chunks.append(clip.audio_data)
        subtitles.extend(clip.subtitles or [])
        rate = clip.samplerate
    total = time.perf_counter() - t0
    audio = np.concatenate(chunks) if chunks else np.zeros(0, dtype="float32")
    return first if first is not None else total, total, audio, rate, subtitles


def memory_gb(proc) -> dict:
    import torch

    out = {"rss_gb": proc.memory_info().rss / 1e9}
    if torch.backends.mps.is_available():
        out["mps_driver_gb"] = torch.mps.driver_allocated_memory() / 1e9
    return out


def worker(cfg: dict) -> dict:
    import numpy as np
    import psutil
    import soundfile as sf
    import torch
    from gsv_tts import TTS

    if cfg["device"] == "mps" and not torch.backends.mps.is_available():
        return {"name": cfg["name"], "skipped": "MPS not available"}

    proc = psutil.Process()
    out_dir = Path(cfg["out"]) / cfg["name"]
    out_dir.mkdir(parents=True, exist_ok=True)

    t0 = time.perf_counter()
    tts = TTS(models_dir=cfg["models_dir"], device=cfg["device"], use_bert=cfg["bert"])
    tts.load_gpt_model(cfg["gpt"])
    tts.load_sovits_model(cfg["sovits"])
    synth(tts, cfg["ref_audio"], cfg["ref_text"], "你好，我在这里。")  # warm-up, not counted
    load_s = time.perf_counter() - t0

    peak = memory_gb(proc)
    rows = []
    for i, text in enumerate(cfg["sentences"]):
        first, total, audio, rate, subs = synth(tts, cfg["ref_audio"], cfg["ref_text"], text)
        dur = len(audio) / rate if rate else 0.0
        sf.write(out_dir / f"{i + 1:02d}.wav", audio, rate)
        rows.append({
            "text": text,
            "first_audio_s": round(first, 3),
            "total_s": round(total, 3),
            "audio_s": round(dur, 3),
            "rtf": round(total / dur, 3) if dur else None,
            "subtitles": subs,
        })
        now = memory_gb(proc)
        peak = {k: max(v, peak.get(k, 0.0)) for k, v in now.items()}

    soak = None
    if cfg.get("soak_minutes", 0) > 0:
        soak = {"minutes": cfg["soak_minutes"], "samples": []}
        start = time.perf_counter()
        n = 0
        while time.perf_counter() - start < cfg["soak_minutes"] * 60:
            text = cfg["sentences"][n % len(cfg["sentences"])]
            first, total, audio, rate, _ = synth(tts, cfg["ref_audio"], cfg["ref_text"], text)
            dur = len(audio) / rate if rate else 0.0
            soak["samples"].append({
                "t_min": round((time.perf_counter() - start) / 60, 2),
                "first_audio_s": round(first, 3),
                "rtf": round(total / dur, 3) if dur else None,
            })
            now = memory_gb(proc)
            peak = {k: max(v, peak.get(k, 0.0)) for k, v in now.items()}
            n += 1

    firsts = [r["first_audio_s"] for r in rows]
    rtfs = [r["rtf"] for r in rows if r["rtf"]]
    return {
        "name": cfg["name"],
        "device": cfg["device"],
        "bert": cfg["bert"],
        "load_s": round(load_s, 1),
        "first_audio_median_s": round(statistics.median(firsts), 3),
        "first_audio_max_s": round(max(firsts), 3),
        "rtf_median": round(statistics.median(rtfs), 3) if rtfs else None,
        "rtf_max": round(max(rtfs), 3) if rtfs else None,
        "peak_memory": {k: round(v, 2) for k, v in peak.items()},
        "torch": torch.__version__,
        "rows": rows,
        "soak": soak,
    }


def run_worker(cfg: dict, timeout_s: int) -> dict:
    """Run one configuration in a fresh process and read back its JSON result."""
    result_path = Path(cfg["out"]) / f"{cfg['name']}.json"
    result_path.unlink(missing_ok=True)
    cmd = [sys.executable, __file__, "--worker", json.dumps(cfg, ensure_ascii=False), "--result", str(result_path)]
    print(f"\n=== {cfg['name']} ===", flush=True)
    try:
        proc = subprocess.run(cmd, timeout=timeout_s)
    except subprocess.TimeoutExpired:
        return {"name": cfg["name"], "error": f"timed out after {timeout_s} s"}
    if proc.returncode != 0 or not result_path.exists():
        return {"name": cfg["name"], "error": f"exit code {proc.returncode} (see the log above)"}
    return json.loads(result_path.read_text(encoding="utf-8"))


# ---------------------------------------------------------------- report


def passes(r: dict) -> bool:
    mem = r.get("peak_memory", {})
    mem_gb = mem.get("rss_gb", 0) + mem.get("mps_driver_gb", 0)
    return (
        "error" not in r
        and "skipped" not in r
        and r["first_audio_median_s"] <= MAX_FIRST_AUDIO_S
        and (r["rtf_median"] or 99) <= MAX_RTF
        and mem_gb <= MAX_MEMORY_GB
    )


def pick_soak_config(results: list[dict]) -> dict | None:
    """Fastest passing config; prefer BERT (better Chinese prosody) when within 0.15 s."""
    ok = [r for r in results if passes(r)]
    if not ok:
        ok = [r for r in results if "error" not in r and "skipped" not in r]
    if not ok:
        return None
    best = min(ok, key=lambda r: r["first_audio_median_s"])
    with_bert = [r for r in ok if r["bert"] and r["first_audio_median_s"] <= best["first_audio_median_s"] + 0.15]
    return min(with_bert, key=lambda r: r["first_audio_median_s"]) if with_bert else best


def soak_summary(soak: dict) -> str:
    samples = [s for s in soak["samples"] if s["rtf"]]
    if not samples:
        return "no samples"
    by_minute: dict[int, list[float]] = {}
    for s in samples:
        by_minute.setdefault(int(s["t_min"]), []).append(s["rtf"])
    medians = {m: statistics.median(v) for m, v in sorted(by_minute.items())}
    first, last = medians[min(medians)], medians[max(medians)]
    parts = ", ".join(f"{m + 1}: {v:.2f}" for m, v in medians.items())
    return f"median RTF per minute: {parts}; last/first = {last / first:.2f}; worst first audio {max(s['first_audio_s'] for s in samples):.2f} s"


def write_report(out: Path, meta: dict, results: list[dict], soak: dict | None) -> str:
    lines = [
        "# Phrolova voice speed test",
        "",
        f"- Machine: {meta['machine']}",
        f"- Reference clip: {meta['ref_seconds']:.1f} s",
        f"- Pass lines: first audio <= {MAX_FIRST_AUDIO_S} s, RTF <= {MAX_RTF}, memory <= {MAX_MEMORY_GB} GB",
        "",
        "| Config | Load (s) | First audio median / max (s) | RTF median / max | Peak memory (GB) | Pass |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for r in results:
        if "error" in r or "skipped" in r:
            lines.append(f"| {r['name']} | {r.get('error') or r.get('skipped')} | | | | no |")
            continue
        mem = ", ".join(f"{k} {v}" for k, v in r["peak_memory"].items())
        lines.append(
            f"| {r['name']} | {r['load_s']} | {r['first_audio_median_s']} / {r['first_audio_max_s']} | "
            f"{r['rtf_median']} / {r['rtf_max']} | {mem} | {'yes' if passes(r) else 'no'} |"
        )
    if soak and soak.get("soak"):
        lines += ["", f"Soak ({soak['name']}, {soak['soak']['minutes']} min): {soak_summary(soak['soak'])}"]
    elif soak:
        lines += ["", f"Soak ({soak['name']}): {soak.get('error', 'not run')}"]
    lines += ["", f"WAV files: {out}/<config>/NN.wav (sentence order as in bench_tts.py)"]
    text = "\n".join(lines) + "\n"
    (out / "results.md").write_text(text, encoding="utf-8")
    return text


# ---------------------------------------------------------------- main


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ref-audio", type=Path, help="3-10 s clean clip of Phrolova (wav/mp3/ogg)")
    ap.add_argument("--ref-text", help="exact transcript of the reference clip")
    ap.add_argument("--voice-dir", type=Path, default=DEFAULT_VOICE_DIR)
    ap.add_argument("--out", type=Path, default=Path(".voice-bench") / "out")
    ap.add_argument("--configs", default=",".join(c["name"] for c in CONFIGS))
    ap.add_argument("--soak-minutes", type=float, default=10.0)
    ap.add_argument("--timeout-minutes", type=float, default=30.0, help="per configuration")
    ap.add_argument("--worker", help=argparse.SUPPRESS)
    ap.add_argument("--result", help=argparse.SUPPRESS)
    args = ap.parse_args()

    if args.worker:
        result = worker(json.loads(args.worker))
        Path(args.result).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        return

    if not args.ref_audio or not args.ref_text:
        ap.error("--ref-audio and --ref-text are required")
    ref_audio = args.ref_audio.expanduser().resolve()
    if not ref_audio.exists():
        ap.error(f"reference clip not found: {ref_audio}")
    ref_seconds = audio_seconds(ref_audio)
    if not 3.0 <= ref_seconds <= 10.0:
        print(f"[warn] reference clip is {ref_seconds:.1f} s; GPT-SoVITS expects 3-10 s", file=sys.stderr)

    wanted = {n.strip() for n in args.configs.split(",") if n.strip()}
    configs = [c for c in CONFIGS if c["name"] in wanted]
    if not configs:
        ap.error(f"no known configs in --configs; choose from {[c['name'] for c in CONFIGS]}")

    out = args.out.expanduser().resolve()
    out.mkdir(parents=True, exist_ok=True)
    voice_dir = args.voice_dir.expanduser().resolve()
    gpt, sovits = fetch_voice(voice_dir)

    base = {
        "models_dir": str(voice_dir / "models" / "gsv"),
        "gpt": str(gpt),
        "sovits": str(sovits),
        "ref_audio": str(ref_audio),
        "ref_text": args.ref_text,
        "sentences": SENTENCES,
        "out": str(out),
    }
    timeout_s = int(args.timeout_minutes * 60)
    results = [run_worker({**base, **c, "soak_minutes": 0}, timeout_s) for c in configs]

    soak = None
    chosen = pick_soak_config(results)
    if chosen and args.soak_minutes > 0:
        cfg = next(c for c in CONFIGS if c["name"] == chosen["name"])
        soak_cfg = {**base, **cfg, "name": f"{cfg['name']}-soak", "sentences": SENTENCES, "soak_minutes": args.soak_minutes}
        soak = run_worker(soak_cfg, timeout_s + int(args.soak_minutes * 60))

    machine = subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True, text=True).stdout.strip()
    meta = {"machine": machine or sys.platform, "ref_seconds": ref_seconds}
    (out / "results.json").write_text(
        json.dumps({"meta": meta, "results": results, "soak": soak}, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("\n" + write_report(out, meta, results, soak))


if __name__ == "__main__":
    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
    main()
