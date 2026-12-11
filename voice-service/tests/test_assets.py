import json

import pytest

from phrolova_voice import assets
from phrolova_voice.paths import Layout


def make_install(tmp_path):
    layout = Layout.at(tmp_path)
    gpt = layout.voice_models / assets.VOICE_GPT
    sovits = layout.voice_models / assets.VOICE_SOVITS
    for p in (gpt, sovits):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"x")
    refs = {c.emotion: c for c in assets.REFERENCE_CLIPS}
    for c in refs.values():
        (layout.refs).mkdir(parents=True, exist_ok=True)
        (layout.refs / c.file).write_bytes(b"RIFF")
    return layout, gpt, sovits, refs


def test_installed_round_trip(tmp_path):
    layout, gpt, sovits, refs = make_install(tmp_path)
    assert assets.load_installed(layout) is None
    assets.write_installed(layout, gpt, sovits, refs)
    inst = assets.load_installed(layout)
    assert inst is not None and inst.gpt == gpt and inst.sovits == sovits
    clip, text = inst.ref_for("惊讶")
    assert clip.name == "surprised.wav" and text == "你的生日？今天？哦。"
    clip, text = inst.ref_for("没有这种情绪")  # unknown emotions fall back to calm
    assert clip.name == "calm.wav" and text.startswith("失败的次数")
    assert inst.timbre.name == "calm.wav"
    data = json.loads(layout.installed.read_text(encoding="utf-8"))
    assert data["gpt"] == "models/phrolova-zh/" + assets.VOICE_GPT


def test_installed_is_none_when_a_file_went_missing(tmp_path):
    layout, gpt, sovits, refs = make_install(tmp_path)
    assets.write_installed(layout, gpt, sovits, refs)
    sovits.unlink()
    assert assets.load_installed(layout) is None


def test_fetch_voice_model_skips_download_when_present(tmp_path):
    layout, gpt, sovits, _ = make_install(tmp_path)

    def boom(*a, **k):
        raise AssertionError("should not download")

    assert assets.fetch_voice_model(layout, downloader=boom) == (gpt, sovits)


def test_fetch_voice_model_falls_back_to_mirror(tmp_path):
    layout = Layout.at(tmp_path)
    calls = []

    def fake(repo, name, local_dir, endpoint):
        calls.append(endpoint)
        if endpoint is None:
            raise OSError("blocked")
        p = local_dir / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"w")
        return str(p)

    gpt, sovits = assets.fetch_voice_model(layout, downloader=fake)
    assert gpt.name.endswith(".ckpt") and sovits.name.endswith(".pth")
    assert calls == [None, "https://hf-mirror.com", "https://hf-mirror.com"]


def test_fetch_voice_model_reports_failure(tmp_path):
    def fail(*a, **k):
        raise OSError("offline")

    with pytest.raises(RuntimeError, match="could not download"):
        assets.fetch_voice_model(Layout.at(tmp_path), downloader=fail)


def test_fetch_reference_clips_downloads_missing_only(tmp_path):
    layout = Layout.at(tmp_path)
    got = []

    class Resp:
        content = b"RIFFdata"

        def raise_for_status(self):
            pass

    def get(url, timeout):
        got.append(url)
        return Resp()

    calm_only = assets.REFERENCE_CLIPS[:1]
    refs = assets.fetch_reference_clips(layout, get=get, clips=calm_only)
    assert set(refs) == {"平静"} and len(got) == 1
    assert (layout.refs / "calm.wav").read_bytes() == b"RIFFdata"
    assets.fetch_reference_clips(layout, get=get, clips=calm_only)
    assert len(got) == 1


def test_voice_dir_env(monkeypatch, tmp_path):
    monkeypatch.setenv("PHROLOVA_VOICE_DIR", str(tmp_path / "v"))
    assert Layout.at().root == (tmp_path / "v").resolve()


def wav_bytes(seconds=4.0, rate=48000, subtype="PCM_24"):
    import io

    import numpy as np
    import soundfile as sf

    t = np.arange(int(seconds * rate)) / rate
    out = io.BytesIO()
    sf.write(out, (0.2 * np.sin(2 * np.pi * 220 * t)).astype("float32"), rate, subtype=subtype, format="WAV")
    return out.getvalue()


def test_cut_wav_keeps_the_range_and_format():
    import io

    import soundfile as sf

    cut = assets.cut_wav(wav_bytes(4.0), 1.0, 2.5)
    with sf.SoundFile(io.BytesIO(cut)) as f:
        assert f.samplerate == 48000 and f.subtype == "PCM_24" and f.channels == 1
        assert f.frames == int(1.5 * 48000)
    with pytest.raises(ValueError):
        assets.cut_wav(wav_bytes(1.0), 0.9, 1.2)


class FakeResp:
    def __init__(self, content):
        self.content = content

    def raise_for_status(self):
        pass


def test_fetch_cuts_clips_with_a_range_and_skips_failures_when_not_strict(tmp_path):
    layout = Layout.at(tmp_path)
    clips = (
        assets.RefClip("惊讶", "surprised.wav", "https://x/a.wav", "你的生日？", start=0.5, end=2.0),
        assets.RefClip("哀伤", "sad.wav", "https://x/b.wav", "孤独。"),
    )

    def get(url, timeout):
        if url.endswith("b.wav"):
            raise OSError("timed out")
        return FakeResp(wav_bytes(3.0))

    got = assets.fetch_reference_clips(layout, get=get, clips=clips, strict=False)
    assert set(got) == {"惊讶"}
    import soundfile as sf

    assert abs(sf.info(str(layout.refs / "surprised.wav")).duration - 1.5) < 0.01
    with pytest.raises(OSError):
        assets.fetch_reference_clips(layout, get=get, clips=clips, strict=True)


def test_download_retries_then_succeeds():
    calls = []

    def get(url, timeout):
        calls.append(url)
        if len(calls) < 3:
            raise OSError("timed out")
        return FakeResp(b"ok")

    assert assets._download(get, "https://x/a.wav") == b"ok" and len(calls) == 3


def test_every_emotion_has_a_clip_with_a_sane_cut():
    assert [c.emotion for c in assets.REFERENCE_CLIPS] == list(assets.EMOTIONS)
    assert len({c.file for c in assets.REFERENCE_CLIPS}) == len(assets.REFERENCE_CLIPS)
    for c in assets.REFERENCE_CLIPS:
        if c.end is not None:
            assert 3.0 <= c.end - (c.start or 0.0) <= 10.0, c
        assert c.text.endswith(("。", "？", "！")), c


def test_refresh_adds_new_emotions_to_an_older_install(tmp_path, monkeypatch):
    layout, gpt, sovits, refs = make_install(tmp_path)
    calm = refs["平静"]
    assets.write_installed(layout, gpt, sovits, {"平静": calm})  # an install from before the emotion clips
    new = assets.RefClip("微笑", "smile.wav", "https://x/s.wav", "喏，没忘记指挥棒的手感吧？")
    monkeypatch.setattr(assets, "REFERENCE_CLIPS", (calm, new))
    monkeypatch.setattr(assets, "fetch_reference_clips",
                        lambda layout, clips, strict, **kw: (layout.refs / "smile.wav").write_bytes(b"RIFF") and {"微笑": new})
    inst = assets.refresh_reference_clips(layout, assets.load_installed(layout))
    assert set(inst.refs) == {"平静", "微笑"}
    assert inst.ref_for("微笑")[0].name == "smile.wav"
    assert inst.timbre.name == "calm.wav"
    assert set(assets.load_installed(layout).refs) == {"平静", "微笑"}


def test_refresh_replaces_a_changed_clip_and_keeps_the_old_one_if_the_new_one_fails(tmp_path, monkeypatch):
    layout, gpt, sovits, refs = make_install(tmp_path)
    calm = refs["平静"]
    old = assets.RefClip("不悦", "displeased.wav", "https://x/d.wav", "旧的话。")
    (layout.refs / "displeased.wav").write_bytes(b"RIFF")
    assets.write_installed(layout, gpt, sovits, {"平静": calm, "不悦": old})
    new = assets.RefClip("不悦", "displeased-2.wav", "https://x/d2.wav", "新的话。")
    monkeypatch.setattr(assets, "REFERENCE_CLIPS", (calm, new))

    monkeypatch.setattr(assets, "fetch_reference_clips", lambda layout, clips, strict, **kw: {})
    inst = assets.refresh_reference_clips(layout, assets.load_installed(layout))
    assert inst.ref_for("不悦") == (layout.refs / "displeased.wav", "旧的话。")

    asked = []

    def fetch(layout, clips, strict, **kw):
        asked.extend(c.emotion for c in clips)
        (layout.refs / "displeased-2.wav").write_bytes(b"RIFF")
        return {"不悦": new}

    monkeypatch.setattr(assets, "fetch_reference_clips", fetch)
    inst = assets.refresh_reference_clips(layout, assets.load_installed(layout))
    assert asked == ["不悦"]
    assert inst.ref_for("不悦") == (layout.refs / "displeased-2.wav", "新的话。")
    assert inst.timbre.name == "calm.wav"
    assert (layout.refs / "displeased.wav").exists()
