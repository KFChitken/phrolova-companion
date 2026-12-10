"""Where the voice service keeps its downloaded files.

Everything lives under one "voice dir" inside the app's user data folder, so it is
never part of the repository (the community voice model may not be redistributed).

    <voice dir>/
        models/gsv/             gsv-tts-lite base models (HuBERT, G2P, SV, BERT)
        models/phrolova-zh/     Phrolova's GPT and SoVITS weights (Richopera)
        models/sensevoice/      speech recognition (SenseVoice-Small, int8, for sherpa-onnx)
        models/voiceprint/      the voiceprint model (3D-Speaker CAM++); never his voiceprint itself
        models/emotion2vec/     emotion2vec+ base, only when 「更准地听语气」 is on
        refs/                   reference clips, one per emotion
        installed.json          written by `phrolova-voice setup` when done
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

DEFAULT_VOICE_DIR = Path.home() / "Library" / "Application Support" / "phrolova-companion" / "voice"


def default_voice_dir() -> Path:
    env = os.environ.get("PHROLOVA_VOICE_DIR")
    return Path(env).expanduser() if env else DEFAULT_VOICE_DIR


@dataclass(frozen=True)
class Layout:
    root: Path

    @classmethod
    def at(cls, root: Path | str | None = None) -> "Layout":
        return cls(Path(root).expanduser().resolve() if root else default_voice_dir().resolve())

    @property
    def gsv_models(self) -> Path:
        return self.root / "models" / "gsv"

    @property
    def voice_models(self) -> Path:
        return self.root / "models" / "phrolova-zh"

    @property
    def stt_models(self) -> Path:
        return self.root / "models" / "sensevoice"

    @property
    def speaker_model(self) -> Path:
        return self.root / "models" / "voiceprint" / "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx"

    @property
    def wake_models(self) -> Path:
        return self.root / "models" / "wake"

    @property
    def emotion_models(self) -> Path:
        return self.root / "models" / "emotion2vec"

    @property
    def stt_words(self) -> Path:
        """Names to spell right in what was heard; written by the app from its settings (see terms.py)"""
        return self.root / "words.txt"

    @property
    def refs(self) -> Path:
        return self.root / "refs"

    @property
    def installed(self) -> Path:
        return self.root / "installed.json"
