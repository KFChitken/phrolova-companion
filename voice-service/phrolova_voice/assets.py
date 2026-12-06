"""Download and describe the files the voice needs.

The voice model is Richopera's community Phrolova model. Its license (Richopera
Voice Model License v2.0) allows personal, non-commercial local use and forbids
redistributing the weights, so they are fetched onto this machine only and never
committed or bundled.
"""

from __future__ import annotations

import json
import logging
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .paths import Layout

log = logging.getLogger(__name__)

VOICE_REPO = "Richopera/Phrolova-zh-gpt-sovits-v2proplus"
VOICE_GPT = "弗洛洛pro/弗洛洛pro-e15.ckpt"
VOICE_SOVITS = "弗洛洛pro/弗洛洛pro_e8_s1720.pth"
HF_ENDPOINTS: tuple[str | None, ...] = (None, "https://hf-mirror.com")

INSTALLED_VERSION = 1

# The eight emotions the chat core tags each sentence with.
EMOTIONS = ("平静", "微笑", "轻笑", "害羞", "不悦", "惊讶", "哀伤", "思考")
DEFAULT_EMOTION = "平静"


@dataclass(frozen=True)
class RefClip:
    emotion: str
    file: str  # file name under refs/
    url: str
    text: str  # exact transcript; GPT-SoVITS conditions on it


# Official character voice lines from the Kuro BBS game wiki (dry, 48 kHz).
# Only the calm clip for now; one clip per emotion comes in a later step, and any
# emotion without its own clip falls back to the calm one.
REFERENCE_CLIPS: tuple[RefClip, ...] = (
    RefClip(
        emotion="平静",
        file="calm.wav",
        url="https://web-static.kurobbs.com/wiki_audio/1753324975375760242.wav",
        text="失败的次数足够多时，就会失去面对失败的情感，也就不再拥有烦恼。",
    ),
)


@dataclass(frozen=True)
class Installed:
    """What `setup` put on disk, as absolute paths."""

    gpt: Path
    sovits: Path
    refs: dict[str, tuple[Path, str]]  # emotion -> (clip, transcript)

    def ref_for(self, emotion: str | None) -> tuple[Path, str]:
        if emotion and emotion in self.refs:
            return self.refs[emotion]
        return self.refs[DEFAULT_EMOTION]


def load_installed(layout: Layout) -> Installed | None:
    """Read installed.json; None if setup has not finished or files went missing."""
    try:
        data = json.loads(layout.installed.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if data.get("version") != INSTALLED_VERSION:
        return None
    try:
        gpt = layout.root / data["gpt"]
        sovits = layout.root / data["sovits"]
        refs = {e: (layout.root / r["file"], r["text"]) for e, r in data["refs"].items()}
    except (KeyError, TypeError):
        return None
    if not gpt.is_file() or not sovits.is_file() or DEFAULT_EMOTION not in refs:
        return None
    if not all(p.is_file() for p, _ in refs.values()):
        return None
    return Installed(gpt=gpt, sovits=sovits, refs=refs)


def write_installed(layout: Layout, gpt: Path, sovits: Path, refs: dict[str, RefClip]) -> None:
    data = {
        "version": INSTALLED_VERSION,
        "voiceRepo": VOICE_REPO,
        "gpt": gpt.relative_to(layout.root).as_posix(),
        "sovits": sovits.relative_to(layout.root).as_posix(),
        "refs": {e: {"file": f"refs/{c.file}", "text": c.text} for e, c in refs.items()},
    }
    _atomic_write(layout.installed, json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"))


def fetch_voice_model(layout: Layout, downloader: Callable[..., str] | None = None) -> tuple[Path, Path]:
    """Download Phrolova's GPT and SoVITS weights unless they are already there."""
    dest = layout.voice_models
    wanted = [dest / VOICE_GPT, dest / VOICE_SOVITS]
    if all(p.is_file() and p.stat().st_size > 0 for p in wanted):
        log.info("voice model already present in %s", dest)
        return wanted[0], wanted[1]

    if downloader is None:
        from huggingface_hub import hf_hub_download

        downloader = hf_hub_download

    last_err: Exception | None = None
    for endpoint in HF_ENDPOINTS:
        try:
            paths = [
                Path(downloader(VOICE_REPO, name, local_dir=dest, endpoint=endpoint))
                for name in (VOICE_GPT, VOICE_SOVITS)
            ]
            return paths[0], paths[1]
        except Exception as err:  # network or mirror failure: try the next endpoint
            log.warning("download from %s failed: %s", endpoint or "huggingface.co", err)
            last_err = err
    raise RuntimeError(f"could not download {VOICE_REPO}: {last_err}")


def fetch_reference_clips(layout: Layout, get: Callable[..., object] | None = None) -> dict[str, RefClip]:
    """Download the reference clips that are not on disk yet."""
    if get is None:
        import requests

        get = requests.get

    layout.refs.mkdir(parents=True, exist_ok=True)
    done: dict[str, RefClip] = {}
    for clip in REFERENCE_CLIPS:
        path = layout.refs / clip.file
        if not (path.is_file() and path.stat().st_size > 0):
            log.info("downloading reference clip %s", clip.url)
            resp = get(clip.url, timeout=60)
            resp.raise_for_status()  # type: ignore[attr-defined]
            _atomic_write(path, resp.content)  # type: ignore[attr-defined]
        done[clip.emotion] = clip
    return done


def fetch_base_models(layout: Layout, device: str, bert: bool) -> None:
    """Download gsv-tts-lite's shared models (HuBERT, G2P, speaker model, BERT)."""
    from gsv_tts import Download

    models = layout.gsv_models
    models.mkdir(parents=True, exist_ok=True)
    Download.check_pretrained_models(str(models))
    if bert:
        roberta = models / "chinese-roberta-wwm-ext-large"
        if device == "cpu":
            if not (roberta / "cnroberta_int8_dynamic.onnx").exists():
                Download.download_cnroberta_int8(dir=roberta)
        elif not roberta.exists():
            Download.download_model(filename="chinese-roberta.zip", dir=str(models))


def _atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
