"""Record a batch of pre-made lines on the Mac, through a voice service of its own (the app's stays untouched).

    PY="$HOME/Library/Application Support/phrolova-companion/voice/venv/bin/python"
    PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=SRC/voice-service "$PY" record_presets.py \
        --language en --lines SRC/src/main/presets/lines-step1-en.json SRC/src/main/presets/lines-step2-en.json \
        --listen ~/Desktop/弗洛洛英文预设语音

It starts `phrolova-voice serve --language LANG` on --port with the app's voice dir (the voice must be set up for
that language: `phrolova-voice setup --language en` once), and asks it to make each line that has no recording
yet (POST /presets/make: say it, hear it back, up to 3 tries, keep the best take). The recordings go where the app
looks for them (voice/presets for Chinese, voice/presets-en for English); what the check heard goes to
manifest-<name>.json next to them, after every line, so a stopped run carries on where it was. Lines that share a
recording (same emotion and text) are made once.

--redo-below SCORE makes again the recordings whose check scored below SCORE (after a fix in the voice, say). The
earlier take is copied to --backup first, and put back when the new one scores lower.

It stops by itself when the Mac runs on battery below --min-battery percent. Nothing is played. A copy of each
recording goes to --listen (one folder per kind of line, named "<id> <text>.flac") with 说明.txt listing the lines
the check was unsure of.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_VOICE_DIR = Path.home() / "Library" / "Application Support" / "phrolova-companion" / "voice"
CATS = {"poke": "点她", "sensitive": "敏感部位", "sensitive_again": "敏感部位", "sensitive_third": "敏感部位",
        "poke_repeat": "连着点", "hold": "按住盯着", "drag": "拖甩放下", "hide": "藏起来", "show": "叫回来",
        "outfit": "换衣服", "greet": "见面", "arrive": "进门", "leave": "离开", "unreachable": "走不过去",
        "focus_start": "专注", "focus_end": "专注", "focus_stop": "专注", "focus_done_open": "专注",
        "break_end": "专注", "back": "你回来了", "sit": "坐太久了", "bedtime": "催睡", "snooze": "催睡",
        "tonight_off": "催睡", "bed_poke": "床上", "woken": "床上", "sight": "观景台", "mumble": "嘀咕",
        "music": "放歌", "game": "鸣潮"}


def battery() -> tuple[int | None, bool]:
    """(percent, on battery) from pmset; (None, False) when it can't tell."""
    try:
        out = subprocess.run(["pmset", "-g", "batt"], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return None, False
    m = re.search(r"(\d+)%", out)
    return (int(m.group(1)) if m else None), "Battery Power" in out


def request(url: str, token: str, body: dict | None = None, timeout: float = 600) -> tuple[int, dict]:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method="POST" if body is not None else "GET",
                                 headers={"X-Voice-Token": token, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, json.loads(res.read() or b"{}")
    except urllib.error.HTTPError as err:
        return err.code, {"detail": err.read().decode(errors="replace")}


def write_json(path: Path, data) -> None:
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def safe(text: str) -> str:
    return re.sub(r'[/\\:*?"<>|\n]', "", text).strip()[:80].rstrip(". ")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--language", choices=["zh", "en"], required=True)
    ap.add_argument("--lines", nargs="+", type=Path, required=True)
    ap.add_argument("--voice-dir", type=Path, default=DEFAULT_VOICE_DIR)
    ap.add_argument("--port", type=int, default=18767)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--manifest", default=None, help="manifest name (default: manifest-<language>.json)")
    ap.add_argument("--listen", type=Path, default=None, help="copy the recordings here for listening")
    ap.add_argument("--min-battery", type=int, default=20)
    ap.add_argument("--limit", type=int, default=0, help="make at most this many (0: all)")
    ap.add_argument("--redo-below", type=float, default=None, help="make again the recordings that scored below this")
    ap.add_argument("--backup", type=Path, default=Path("before-redo"), help="where earlier takes go before a redo")
    ap.add_argument("--fake", action="store_true", help="tones instead of her voice, no recogniser (to try the script)")
    args = ap.parse_args()

    folder = args.voice_dir / ("presets" if args.language == "zh" else f"presets-{args.language}")
    folder.mkdir(parents=True, exist_ok=True)
    manifest_path = folder / (args.manifest or f"manifest-{args.language}.json")
    manifest: dict = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}

    lines = []
    for f in args.lines:
        lines += [l for l in json.loads(f.read_text(encoding="utf-8"))["lines"] if (l.get("lang") or "zh") == args.language]
    todo, seen = [], set()
    for l in lines:
        if l["audio"] in seen:
            continue
        seen.add(l["audio"])
        if not (folder / f"{l['audio']}.flac").exists():
            todo.append(l)
        elif args.redo_below is not None and manifest.get(l["audio"], {}).get("score", 1) < args.redo_below:
            todo.append(l)
    print(f"{len(lines)} lines, {len(seen)} recordings, {len(todo)} to make -> {folder}", flush=True)

    token = secrets.token_urlsafe(24)
    env = {**os.environ, "PHROLOVA_VOICE_TOKEN": token}
    log = open(folder.parent / f"record-{args.language}.log", "a", encoding="utf-8")
    service = subprocess.Popen([sys.executable, "-c", "import sys; from phrolova_voice.cli import main; sys.exit(main())", "serve", "--voice-dir", str(args.voice_dir),
                                "--language", args.language, "--device", args.device, "--port", str(args.port),
                                "--parent-pid", str(os.getpid()), *(["--fake", "--no-stt"] if args.fake else [])],
                               env=env, stdout=log, stderr=subprocess.STDOUT)
    url = f"http://127.0.0.1:{args.port}"
    made = failed = 0
    started = time.time()
    try:
        for _ in range(600):
            if service.poll() is not None:
                print(f"the voice service stopped (exit {service.returncode}); see {log.name}", flush=True)
                return 1
            try:
                code, health = request(f"{url}/health", token, timeout=5)
            except OSError:
                code, health = 0, {}
            if code == 200 and health.get("state") == "ready":
                stt = health.get("stt")
                if stt == "ready":
                    break
                if stt in ("off", "error"):
                    print(f"speech recognition is {stt} ({health.get('sttError')}): takes are judged by length only",
                          flush=True)
                    break
                # the recogniser loads on first use: ask for it now, so every take is heard back
                request(f"{url}/stt/warm", token, {}, timeout=5)
            if code == 200 and health.get("state") == "error":
                print(f"the voice failed to load: {health.get('error')}", flush=True)
                return 1
            time.sleep(1)
        else:
            print("the voice service did not get ready in 10 minutes", flush=True)
            return 1
        print(f"voice ready ({health.get('language')}, {health.get('device')}) after {time.time() - started:.0f} s", flush=True)

        for i, l in enumerate(todo[: args.limit or None]):
            if i % 20 == 0:
                pct, on_battery = battery()
                if on_battery and pct is not None and pct < args.min_battery:
                    print(f"stopping: on battery at {pct}%", flush=True)
                    break
            t0 = time.time()
            final = folder / f"{l['audio']}.flac"
            before = manifest.get(l["audio"]) if final.exists() else None
            if before is not None:
                args.backup.mkdir(parents=True, exist_ok=True)
                shutil.copy2(final, args.backup / final.name)
            code, r = request(f"{url}/presets/make", token, {"stem": l["audio"], "text": l["text"], "emotion": l["emotion"],
                                                              "attempts": 3, "check": True, "language": args.language})
            if code != 200:
                failed += 1
                print(f"[{i + 1}/{len(todo)}] FAILED {l['id']} {code} {r.get('detail')}", flush=True)
                if failed >= 5 and made == 0:
                    return 1
                continue
            made += 1
            kept = before is not None and r.get("score", 0) < before.get("score", 0)
            if kept:  # the earlier take was better: put it back
                tmp = folder / f".{final.name}.tmp"
                shutil.copy2(args.backup / final.name, tmp)
                os.replace(tmp, final)
            else:
                manifest[l["audio"]] = {"id": l["id"], "text": l["text"], "emotion": l["emotion"], **r}
                write_json(manifest_path, manifest)
            was = f" (was {before.get('score', 0):.2f}{', kept it' if kept else ''})" if before is not None else ""
            print(f"[{i + 1}/{len(todo)}] {r['score']:.2f} {'ok ' if r['ok'] else 'NO '} x{r['attempts']} "
                  f"{r['seconds']:.1f}s in {time.time() - t0:.1f}s{was}  {l['text']}  | heard: {r['heard']}", flush=True)
    finally:
        service.send_signal(signal.SIGTERM)
        try:
            service.wait(timeout=20)
        except subprocess.TimeoutExpired:
            service.kill()
        log.close()

    print(f"made {made}, failed {failed}, in {(time.time() - started) / 60:.1f} min", flush=True)
    if args.listen:
        args.listen.mkdir(parents=True, exist_ok=True)
        unsure = []
        for l in lines:
            src = folder / f"{l['audio']}.flac"
            if not src.exists():
                continue
            sub = args.listen / CATS.get(l["cat"], l["cat"])
            sub.mkdir(exist_ok=True)
            shutil.copy2(src, sub / f"{l['id']} {safe(l['text'])}.flac")
            m = manifest.get(l["audio"])
            if m and m.get("score", 1) < 0.8:
                unsure.append(f"{m['score']:.2f}  {l['id']}  {l['text']}\n      听成：{m.get('heard', '')}")
        note = [f"{len(lines)} 句，录好 {sum((folder / (l['audio'] + '.flac')).exists() for l in lines)} 句。",
                "按情况分文件夹，文件名是「编号 台词」。下面这些自动回听觉得不太像原文（分数低于 0.8，常常只是识别器听写差别）：",
                "", *unsure]
        (args.listen / "说明.txt").write_text("\n".join(note) + "\n", encoding="utf-8")
        print(f"copies in {args.listen} ({len(unsure)} unsure)", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
