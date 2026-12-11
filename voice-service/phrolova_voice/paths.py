"""Where the voice service keeps its downloaded files.

Everything lives under one "voice dir" inside the app's user data folder, so it is
never part of the repository (the community voice model may not be redistributed).

    <voice dir>/
        models/gsv/             gsv-tts-lite base models (HuBERT, G2P, SV, BERT)
        models/phrolova-zh/     Phrolova's GPT and SoVITS weights (Richopera), Chinese voice (张琦)
        models/phrolova-en/     the same for her English voice (Rae Lim), only once English is chosen
        models/sensevoice/      speech recognition (SenseVoice-Small, int8, for sherpa-onnx)
        models/voiceprint/      the voiceprint model (3D-Speaker CAM++); never his voiceprint itself
        models/emotion2vec/     emotion2vec+ base, only when 「更准地听语气」 is on
        refs/                   reference clips, one per emotion (refs-en/ for English)
        installed.json          written by `phrolova-voice setup` when done (installed-en.json for English)
        presets/                pre-made lines, recorded by the app (presets-en/ for English)
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

# The languages she can speak in, each with its own voice model: "zh" (Chinese, the first) and "en".
LANGUAGES = ("zh", "en")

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
        return self.voice_models_for("zh")

    def voice_models_for(self, language: str) -> Path:
        return self.root / "models" / f"phrolova-{language}"

    def refs_for(self, language: str) -> Path:
        return self.refs if language == "zh" else self.root / f"refs-{language}"

    def installed_for(self, language: str) -> Path:
        return self.installed if language == "zh" else self.root / f"installed-{language}.json"

    def presets_for(self, language: str) -> Path:
        return self.root / ("presets" if language == "zh" else f"presets-{language}")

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
