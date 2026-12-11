"""Download and describe the files the voice needs.

The voice models are Richopera's community Phrolova models: Chinese (voice actor 张琦)
and English (voice actor Rae Lim). Their license (Richopera Voice Model License v2.0)
allows personal, non-commercial local use and forbids redistributing the weights, so
they are fetched onto this machine only and never committed or bundled. Audio made
with them and shared must credit the voice actor and "Voice model trained by: Richopera".
"""

from __future__ import annotations

import json
import logging
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .paths import LANGUAGES, Layout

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
    text: str  # exact transcript of the kept part; GPT-SoVITS conditions on it
    start: float | None = None  # keep only [start, end) seconds of the source line
    end: float | None = None
    sha256: str | None = None  # of the downloaded source, when it may be replaced by another recording
    convert: bool = False  # not a WAV (or stereo): decode it, average the channels, save 24-bit WAV


# Official character voice lines from the Kuro BBS game wiki (dry, 48 kHz, 24-bit), one per
# emotion the chat core uses. Long lines are cut to one sentence or two (cut points sit in
# silences and were checked with speech recognition). Her timbre always comes from the calm
# clip; the emotion's clip only sets the delivery. Emotions without a clip fall back to calm.
# A replaced clip takes a new file name, so installs fetch it instead of keeping the old file.
_WIKI = "https://web-static.kurobbs.com/wiki_audio/"
REFERENCE_CLIPS: tuple[RefClip, ...] = (
    # 弗洛洛的烦恼
    RefClip("平静", "calm.wav", _WIKI + "1753324975375760242.wav",
            "失败的次数足够多时，就会失去面对失败的情感，也就不再拥有烦恼。"),
    # 入队 2
    RefClip("微笑", "smile.wav", _WIKI + "1753325550808933635.wav",
            "喏，没忘记指挥棒的手感吧？"),
    # 关于会长, its second half. (心声 4's last sentence opens with a laugh; lines starting
    # with 哈 then often came out garbled.)
    RefClip("轻笑", "chuckle-2.wav", _WIKI + "1753325292762204984.wav",
            "呵，在此基础上，心知肚明的互相利用，反而会让人心安，不是吗？", start=7.51, end=16.31),
    # 心声 5, its first two sentences
    RefClip("害羞", "shy.wav", _WIKI + "1753324765759507165.wav",
            "好了，全部说出来了……别想太多，这些话已经存在很久了。", start=1.54, end=10.59),
    # 关于伤痕, its first sentence (讨厌的食物 was tried first: its long pause made her drop words)
    RefClip("不悦", "displeased-2.wav", _WIKI + "1753325289374278836.wav",
            "不按常理出牌的疯子总是即兴的毫无美感，轻易毁掉精心编排好的一切。", start=0.0, end=7.79),
    # 生日祝福, its first part
    RefClip("惊讶", "surprised.wav", _WIKI + "1753325424693703056.wav",
            "你的生日？今天？哦。", start=1.30, end=6.83),
    # 突破 1, its first sentence
    RefClip("哀伤", "sad.wav", _WIKI + "1753325718119852328.wav",
            "温馨而伤感的第一乐章隐藏在暗夜中，孤独、寂寞。", start=0.0, end=8.07),
    # 喜欢的食物, its first sentence
    RefClip("思考", "thinking.wav", _WIKI + "1753324982859397770.wav",
            "红醋栗的味道……只有它在我脑海中留下了印象。", start=0.0, end=5.57),
)


# Her English voice: the same lines from the game's English dub (Rae Lim), as the Wuthering Waves
# Fandom wiki hosts them (the Kuro BBS wiki has no English voice lines for her yet). Stereo Ogg
# Vorbis, 48 kHz: averaged to mono and cut where the trial on the Mac cut them (2026-12-11; the cuts
# sit in silences and were checked with speech recognition). Fandom serves the newest upload of a
# file, so the download is checked against the one the cuts were made on. The English dub pauses
# longer between sentences; 不悦 takes only the first sentence of 「About Scar」, because the
# two-sentence clip (with a 1.3 s pause) made her drop the start of lines.
_FANDOM = "https://static.wikia.nocookie.net/wutheringwaves/images/"
REFERENCE_CLIPS_EN: tuple[RefClip, ...] = (
    RefClip("平静", "calm.wav", _FANDOM + "5/56/Phrolova_Trouble.ogg/revision/latest?cb=20260725163334",
            "After enough failures, the sting fades, and with it, the burden of worry.", start=0.03, end=6.75,
            sha256="96eb02ad036877b27686c5248e3d938fbe80a776dd5df9292b48d7722fa32055", convert=True),
    RefClip("微笑", "smile.wav", _FANDOM + "d/dc/Phrolova_Join_Team_II.ogg/revision/latest?cb=20260725162553",
            "See? I haven't lost my touch.", start=0.0, end=None,
            sha256="347f54ccb8abff3aaffa1a49a88753e9f39c76a9b1a7089648ea0b7b19b92f0e", convert=True),
    RefClip("轻笑", "chuckle.wav",
            _FANDOM + "9/98/Phrolova_About_the_Grand_Architect.ogg/revision/latest?cb=20260724162907",
            "Heh, given all this, isn't it comforting to openly acknowledge that he and I are both using each "
            "other for our own ends?", start=8.25, end=None,
            sha256="7ab3856d803878a6a96a845a718275d8498ccb2005d0dc146491890ca0286c6e", convert=True),
    RefClip("害羞", "shy.wav", _FANDOM + "e/e5/Phrolova_Thoughts_V.ogg/revision/latest?cb=20260725163329",
            "I've said it all now... Don't overthink it. These words have been waiting to be spoken for a long "
            "time.", start=0.09, end=9.81,
            sha256="491ff63f09a12f703c6fbcbe9cdbe95336331b64f3702690fda56b11b5f63a03", convert=True),
    RefClip("不悦", "displeased.wav", _FANDOM + "f/fa/Phrolova_About_Scar.ogg/revision/latest?cb=20260725161703",
            "Madmen who don't play by the rules lack elegance.", start=0.0, end=3.63,
            sha256="20d5f568619bdd802a9dbd9fcdcacd80eb16e40633d196f3bf8c0e108ec9bb5a", convert=True),
    RefClip("惊讶", "surprised.wav", _FANDOM + "e/ea/Phrolova_Birthday_Wishes.ogg/revision/latest?cb=20260725161748",
            "Your birthday? Today, you say? Oh.", start=0.03, end=4.83,
            sha256="ff1bf100ba1410cbf85b0e60fd8d96771b406bcae7f8ab8028b42c749b4a5399", convert=True),
    RefClip("哀伤", "sad.wav", _FANDOM + "8/84/Phrolova_Ascension_I.ogg/revision/latest?cb=20260725161708",
            "The warm yet bittersweet first movement is hidden in the dark night, alone and forlorn.",
            start=0.0, end=7.07,
            sha256="2e2cd4ba8554f6ff3fe82298e70ee4f75455980927d373e58a04e02ed5428991", convert=True),
    RefClip("思考", "thinking.wav", _FANDOM + "b/b5/Phrolova_Favorite_Food.ogg/revision/latest?cb=20260725161844",
            "The taste of redcurrants... the only thing that has left an impression on me.", start=0.01, end=5.69,
            sha256="7d19fac44d3ba7c5cdc59937e9f9fb3e1b8854624b3d94ee72e21d3b3bfc892c", convert=True),
)


@dataclass(frozen=True)
class VoiceSpec:
    """One of her voices: where its weights come from and which clips set its emotions."""

    language: str  # "zh" | "en"
    repo: str
    gpt: str  # file names inside the repository
    sovits: str
    clips: tuple[RefClip, ...]


# Rae Lim, 733 lines (47 min 50 s) of the English dub. Epoch 15 GPT and epoch 8 SoVITS, as the model
# card recommends; they passed 44 of 60 test lines read back by speech recognition, most misses
# being the recogniser's (contractions, numbers, "Breeze").
VOICE_REPO_EN = "Richopera/phrolova-en-gpt-sovits-v2proplus"
VOICE_GPT_EN = "弗洛洛英pro-e15.ckpt"
VOICE_SOVITS_EN = "弗洛洛英pro_e8_s1472.pth"


def voice_spec(language: str) -> VoiceSpec:
    if language == "zh":
        return VoiceSpec("zh", VOICE_REPO, VOICE_GPT, VOICE_SOVITS, REFERENCE_CLIPS)
    if language == "en":
        return VoiceSpec("en", VOICE_REPO_EN, VOICE_GPT_EN, VOICE_SOVITS_EN, REFERENCE_CLIPS_EN)
    raise ValueError(f"no voice for language {language!r} (have {', '.join(LANGUAGES)})")


@dataclass(frozen=True)
class Installed:
    """What `setup` put on disk, as absolute paths."""

    gpt: Path
    sovits: Path
    refs: dict[str, tuple[Path, str]]  # emotion -> (clip, transcript)
    language: str = "zh"

    def ref_for(self, emotion: str | None) -> tuple[Path, str]:
        if emotion and emotion in self.refs:
            return self.refs[emotion]
        return self.refs[DEFAULT_EMOTION]

    @property
    def timbre(self) -> Path:
        """The calm clip: her voice's timbre comes from it for every emotion, so it never drifts."""
        return self.refs[DEFAULT_EMOTION][0]


def load_installed(layout: Layout, language: str = "zh") -> Installed | None:
    """Read installed.json (installed-en.json …); None if setup has not finished or files went missing."""
    try:
        data = json.loads(layout.installed_for(language).read_text(encoding="utf-8"))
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
    return Installed(gpt=gpt, sovits=sovits, refs=refs, language=language)


def write_installed(layout: Layout, gpt: Path, sovits: Path, refs: dict[str, RefClip], language: str = "zh") -> None:
    refs_dir = layout.refs_for(language).relative_to(layout.root).as_posix()
    data = {
        "version": INSTALLED_VERSION,
        "language": language,
        "voiceRepo": voice_spec(language).repo,
        "gpt": gpt.relative_to(layout.root).as_posix(),
        "sovits": sovits.relative_to(layout.root).as_posix(),
        "refs": {e: {"file": f"{refs_dir}/{c.file}", "text": c.text} for e, c in refs.items()},
    }
    _atomic_write(layout.installed_for(language), json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"))


def fetch_voice_model(layout: Layout, downloader: Callable[..., str] | None = None,
                      language: str = "zh") -> tuple[Path, Path]:
    """Download Phrolova's GPT and SoVITS weights (for that language) unless they are already there."""
    spec = voice_spec(language)
    dest = layout.voice_models_for(language)
    wanted = [dest / spec.gpt, dest / spec.sovits]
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
                Path(downloader(spec.repo, name, local_dir=dest, endpoint=endpoint))
                for name in (spec.gpt, spec.sovits)
            ]
            return paths[0], paths[1]
        except Exception as err:  # network or mirror failure: try the next endpoint
            log.warning("download from %s failed: %s", endpoint or "huggingface.co", err)
            last_err = err
    raise RuntimeError(f"could not download {spec.repo}: {last_err}")


def fetch_reference_clips(
    layout: Layout,
    get: Callable[..., object] | None = None,
    clips: tuple[RefClip, ...] | None = None,
    strict: bool = True,
    language: str = "zh",
) -> dict[str, RefClip]:
    """Download (and cut) the reference clips that are not on disk yet.

    strict=False skips clips that fail to download instead of raising, so the
    service can still start with the ones it has (missing emotions fall back to calm).
    """
    if get is None:
        import requests

        get = requests.get

    if clips is None:
        clips = voice_spec(language).clips
    refs_dir = layout.refs_for(language)
    refs_dir.mkdir(parents=True, exist_ok=True)
    done: dict[str, RefClip] = {}
    for clip in clips:
        path = refs_dir / clip.file
        if not (path.is_file() and path.stat().st_size > 0):
            try:
                log.info("downloading reference clip for %s: %s", clip.emotion, clip.url)
                data = _download(get, clip.url)
                if clip.sha256 is not None:
                    import hashlib

                    if hashlib.sha256(data).hexdigest() != clip.sha256:
                        raise ValueError("the source recording changed since the clip was cut from it")
                if clip.convert or clip.start is not None or clip.end is not None:
                    data = cut_wav(data, clip.start, clip.end, mono=clip.convert)
                _atomic_write(path, data)
            except Exception as err:
                if strict:
                    raise
                log.warning("reference clip for %s unavailable: %s", clip.emotion, err)
                continue
        done[clip.emotion] = clip
    return done


def _download(get: Callable[..., object], url: str, tries: int = 3) -> bytes:
    """The wiki CDN sometimes times out; try a few times."""
    for attempt in range(tries):
        try:
            resp = get(url, timeout=30)
            resp.raise_for_status()  # type: ignore[attr-defined]
            return resp.content  # type: ignore[attr-defined]
        except Exception:
            if attempt == tries - 1:
                raise
    raise AssertionError("unreachable")


def cut_wav(data: bytes, start: float | None, end: float | None, mono: bool = False) -> bytes:
    """Keep [start, end) seconds of an audio file as WAV, same sample rate.

    A WAV keeps its sample format; anything else (Ogg Vorbis) becomes 24-bit. mono=True averages
    the channels.
    """
    import io

    import soundfile as sf

    with sf.SoundFile(io.BytesIO(data)) as f:
        rate, subtype = f.samplerate, f.subtype
        if f.format != "WAV" or not subtype.startswith(("PCM_", "FLOAT", "DOUBLE")):
            subtype = "PCM_24"
        first = int(round((start or 0.0) * rate))
        last = f.frames if end is None else min(f.frames, int(round(end * rate)))
        if last - first < rate // 2:
            raise ValueError(f"cut {start}-{end} s leaves less than half a second")
        f.seek(first)
        audio = f.read(last - first, always_2d=True)
    if mono and audio.shape[1] > 1:
        audio = audio.mean(axis=1, keepdims=True)
    out = io.BytesIO()
    sf.write(out, audio, rate, subtype=subtype, format="WAV")
    return out.getvalue()


def refresh_reference_clips(layout: Layout, installed: Installed) -> Installed:
    """Fetch clips added or replaced since setup ran (best effort) and record them in installed.json.

    A replaced clip gets a new file name, so the old one is never overwritten; if the new
    one cannot be fetched, the old one stays in use.
    """

    language = installed.language
    refs_dir = layout.refs_for(language)

    def current(clip: RefClip) -> bool:
        return installed.refs.get(clip.emotion) == (refs_dir / clip.file, clip.text)

    wanted = tuple(c for c in voice_spec(language).clips if not current(c))
    if not wanted:
        return installed
    got = fetch_reference_clips(layout, clips=wanted, strict=False, language=language)
    if not got:
        return installed
    refs = {e: RefClip(e, path.name, "", text) for e, (path, text) in installed.refs.items()}
    refs.update(got)
    write_installed(layout, installed.gpt, installed.sovits, refs, language)
    return load_installed(layout, language) or installed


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


# Speech recognition: SenseVoice-Small (FunAudioLLM, FunASR model license: use with attribution),
# converted to int8 ONNX by the sherpa-onnx project. Downloaded at runtime, never bundled.
STT_PACKAGE_URL = (
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/"
    "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2"
)
STT_PACKAGE_SHA256 = "7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e"
STT_FILES = ("model.int8.onnx", "tokens.txt")


def stt_installed(layout: Layout) -> bool:
    return all((layout.stt_models / f).is_file() and (layout.stt_models / f).stat().st_size > 0 for f in STT_FILES)


# Voiceprints: 3D-Speaker's CAM++ (Chinese, 16 kHz; Apache-2.0), as converted to ONNX by sherpa-onnx.
# sherpa-onnx publishes it in two places, as two slightly different files, so each has its own
# checksum. Its GitHub release comes first: speech recognition downloads from GitHub too, so if
# listening works, this download will. (The GitHub file was checked to load and give 192 numbers.)
# ("recongition" is how the release tag is spelled.)
SPEAKER_MODEL_FILE = "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx"
SPEAKER_MODEL_SOURCES: tuple[tuple[str, str], ...] = (
    (
        f"https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/{SPEAKER_MODEL_FILE}",
        "e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25",
    ),
    *(
        (
            f"{endpoint or 'https://huggingface.co'}/csukuangfj/speaker-embedding-models/resolve/main/{SPEAKER_MODEL_FILE}",
            "f682b514c05d947ee3fa91cd6ec6c5c7543479a128373fa29b1faedccd21fd11",
        )
        for endpoint in HF_ENDPOINTS
    ),
)


def _host(url: str) -> str:
    return url.split("/")[2]


def fetch_speaker_model(layout: Layout, get: Callable[..., object] | None = None,
                        sources: tuple[tuple[str, str], ...] = SPEAKER_MODEL_SOURCES) -> Path:
    """Download the voiceprint model (about 28 MB) unless it is already there, trying each
    (url, sha256) in turn."""
    import hashlib

    dest = layout.speaker_model
    if dest.is_file() and dest.stat().st_size > 0:
        return dest
    if get is None:
        import requests

        get = requests.get
    dest.parent.mkdir(parents=True, exist_ok=True)
    failures: list[str] = []
    for url, sha256 in sources:
        fd, tmp = tempfile.mkstemp(dir=dest.parent, prefix=".model.", suffix=".onnx")
        try:
            digest = hashlib.sha256()
            log.info("downloading the voiceprint model: %s", url)
            with os.fdopen(fd, "wb") as f:
                resp = get(url, timeout=60, stream=True)
                resp.raise_for_status()  # type: ignore[attr-defined]
                for block in resp.iter_content(1 << 20):  # type: ignore[attr-defined]
                    digest.update(block)
                    f.write(block)
            if digest.hexdigest() != sha256:
                raise ValueError("the download is damaged (checksum mismatch)")
            os.replace(tmp, dest)
            return dest
        except Exception as err:
            log.warning("voiceprint model download from %s failed: %s: %s", _host(url), type(err).__name__, err)
            failures.append(f"{_host(url)}: {type(err).__name__}: {err}")
        finally:
            Path(tmp).unlink(missing_ok=True)
    raise RuntimeError("could not download the voiceprint model (" + "; ".join(failures) + ")")


def fetch_stt_model(layout: Layout, get: Callable[..., object] | None = None, url: str = STT_PACKAGE_URL,
                    sha256: str = STT_PACKAGE_SHA256) -> Path:
    """Download the speech recognition model (about 160 MB) unless it is already there."""
    import hashlib
    import tarfile

    dest = layout.stt_models
    if stt_installed(layout):
        return dest
    if get is None:
        import requests

        get = requests.get
    dest.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=dest, prefix=".package.", suffix=".tar.bz2")
    try:
        digest = hashlib.sha256()
        log.info("downloading the speech recognition model: %s", url)
        with os.fdopen(fd, "wb") as f:
            resp = get(url, timeout=60, stream=True)
            resp.raise_for_status()  # type: ignore[attr-defined]
            for block in resp.iter_content(1 << 20):  # type: ignore[attr-defined]
                digest.update(block)
                f.write(block)
        if digest.hexdigest() != sha256:
            raise ValueError("the speech recognition model download is damaged (checksum mismatch)")
        with tarfile.open(tmp, "r:bz2") as tar:
            for member in tar.getmembers():
                name = member.name.rsplit("/", 1)[-1]
                if name in STT_FILES and member.isfile():
                    src = tar.extractfile(member)
                    if src is not None:
                        _atomic_copy(src, dest / name)
        if not stt_installed(layout):
            raise ValueError("the speech recognition package did not contain the model")
        return dest
    finally:
        Path(tmp).unlink(missing_ok=True)


def _atomic_copy(src, path: Path) -> None:
    """Stream a file object to `path` (the model is too big to hold in memory twice)."""
    import shutil

    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
    try:
        with os.fdopen(fd, "wb") as f:
            shutil.copyfileobj(src, f, 1 << 20)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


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
