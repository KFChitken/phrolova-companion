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
    clip, text = inst.ref_for("惊讶")  # no clip of its own yet: falls back to calm
    assert clip.name == "calm.wav" and text.startswith("失败的次数")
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

    refs = assets.fetch_reference_clips(layout, get=get)
    assert set(refs) == {"平静"} and len(got) == 1
    assert (layout.refs / "calm.wav").read_bytes() == b"RIFFdata"
    assets.fetch_reference_clips(layout, get=get)
    assert len(got) == 1


def test_voice_dir_env(monkeypatch, tmp_path):
    monkeypatch.setenv("PHROLOVA_VOICE_DIR", str(tmp_path / "v"))
    assert Layout.at().root == (tmp_path / "v").resolve()
