"""GsvEngine's per-segment synthesis and its cut-short retry, against a scripted model."""

import threading
from pathlib import Path

import numpy as np

from phrolova_voice.assets import Installed
from phrolova_voice.engine import (
    GsvEngine,
    Segment,
    cut_short,
    locate_segments,
    shift_subtitles,
    speech_seconds,
    speech_units,
)

RATE = 32000


class Clip:
    def __init__(self, audio, subtitles):
        self.audio_data = audio
        self.samplerate = RATE
        self.subtitles = subtitles


def tone(seconds, level=0.3):
    x = np.arange(int(seconds * RATE)) / RATE
    return (level * np.sin(2 * np.pi * 220 * x)).astype(np.float32)


def quiet(seconds):
    return np.zeros(int(seconds * RATE), dtype=np.float32)


def char_subs(text, seconds, t0=0.0, open_last=False):
    step = seconds / len(text)
    subs = [{"text": ch, "start_s": t0 + k * step, "end_s": t0 + (k + 1) * step,
             "orig_idx_start": k, "orig_idx_end": k + 1} for k, ch in enumerate(text)]
    if open_last:
        subs[-1]["end_s"] = None
    return subs


def whole(text, speech):
    """A segment that arrives in one clip: `speech` seconds of voice, then a pause."""
    return [Clip(np.concatenate([tone(speech), quiet(0.4)]), char_subs(text, speech + 0.4))]


def streamed(text, speech):
    """A segment long enough to come in two clips."""
    half = len(text) // 2
    first = char_subs(text[: half + 1], speech / 2, open_last=True)
    rest = char_subs(text, speech + 0.4)[half:]
    return [Clip(tone(speech / 2), first), Clip(np.concatenate([tone(speech / 2), quiet(0.4)]), rest)]


class ScriptedTTS:
    """Plays back, for each text, the next scripted attempt (the last one repeats)."""

    def __init__(self, script):
        self.script = {k: list(v) for k, v in script.items()}
        self.calls = []

    def infer_stream(self, **kw):
        self.calls.append(kw)
        attempts = self.script[kw["text"]]
        clips = attempts.pop(0) if len(attempts) > 1 else attempts[0]
        yield from clips


def engine(script, cuts=None):
    installed = Installed(Path("gpt"), Path("sovits"), {"平静": (Path("calm.wav"), "平静的话。")})
    e = GsvEngine(Path("models"), installed)
    e._tts = ScriptedTTS(script)
    if cuts is not None:
        e._cut = lambda text: cuts
    e.state = "ready"
    return e


def test_speech_units_and_seconds():
    assert speech_units("下雪了？这么早？") == 6
    assert speech_units("OK，2026 年见") == 4
    audio = np.concatenate([tone(0.5), quiet(0.5), tone(0.02, level=0.005)])
    assert abs(speech_seconds(audio, RATE) - 0.5) < 0.03


def test_cut_short_only_judges_a_whole_first_clip():
    assert cut_short(whole("我在这里等你。", 0.2)[0], "我在这里等你。")
    assert not cut_short(whole("我在这里等你。", 1.3)[0], "我在这里等你。")
    assert not cut_short(streamed("我在这里等你。", 0.2)[0], "我在这里等你。")
    assert not cut_short(whole("嗯。", 0.3)[0], "嗯。")


def test_locate_segments_places_cuts_and_skips_silent_ones():
    text = "失败的次数足够多时，就会失去面对失败的情感。好。"
    cuts = ["失败的次数足够多时，就会失去面对失败的情感。", "好。", "……"]
    assert locate_segments(text, cuts) == [Segment(0, cuts[0]), Segment(22, "好。")]
    # the cutter may drop a space; the next cut is still found after the previous one
    assert locate_segments("你好。 再见。", ["你好。", "再见。"]) == [Segment(0, "你好。"), Segment(4, "再见。")]


def test_shift_subtitles_offsets_and_keeps_appended_dot_inside_its_segment():
    seg = Segment(5, "等你")
    subs = [{"text": "等", "start_s": 0.0, "end_s": 0.2, "orig_idx_start": 0, "orig_idx_end": 1},
            {"text": ".", "start_s": 0.2, "end_s": None, "orig_idx_start": 2, "orig_idx_end": 3}]
    out = shift_subtitles(subs, seg, 1.5)
    assert [(s["orig_idx_start"], s["orig_idx_end"]) for s in out] == [(5, 6), (6, 7)]
    assert out[0]["start_s"] == 1.5 and out[0]["end_s"] == 1.7 and out[1]["end_s"] is None


def test_stream_synthesises_each_segment_and_joins_the_timeline():
    a, b = "失败的次数足够多时，", "就会失去面对失败的情感。"
    e = engine({a: [whole(a, 2.0)], b: [streamed(b, 2.4)]}, cuts=[a, b])
    chunks = list(e.stream(a + b))
    assert [c["text"] for c in e._tts.calls] == [a, b]
    assert all(c["is_cut_text"] is False for c in e._tts.calls)
    subs = [s for c in chunks for s in c.subtitles]
    assert [s["index"] for s in subs] == list(range(len(a + b)))
    assert [s["seq"] for s in subs] == list(range(len(subs)))
    second = subs[len(a)]
    assert abs(second["start"] - 2.4) < 0.01  # after the first segment's 2.0 s + 0.4 s pause
    assert all(x["start"] <= y["start"] for x, y in zip(subs, subs[1:]))
    assert all(s["end"] is not None for s in subs)


def test_stream_makes_a_cut_short_segment_again():
    text = "我在这里等你。"
    e = engine({text: [whole(text, 0.25), whole(text, 1.4)]})
    chunks = list(e.stream(text))
    assert len(e._tts.calls) == 2
    assert abs(sum(c.seconds for c in chunks) - 1.8) < 0.01


def test_stream_keeps_the_fullest_attempt_when_every_one_is_short():
    text = "我在这里等你。"
    e = engine({text: [whole(text, 0.3), whole(text, 0.5), whole(text, 0.2)]})
    chunks = list(e.stream(text))
    assert len(e._tts.calls) == 3
    assert abs(sum(c.seconds for c in chunks) - 0.9) < 0.01


def test_stream_never_retries_a_segment_that_streamed():
    text = "我在这里等你，等雪停下来。"
    e = engine({text: [streamed(text, 0.6)]})
    list(e.stream(text))
    assert len(e._tts.calls) == 1


def test_stream_stops_when_cancelled_between_segments():
    a, b = "失败的次数足够多时，", "就会失去面对失败的情感。"
    e = engine({a: [whole(a, 2.0)], b: [whole(b, 2.4)]}, cuts=[a, b])
    cancel = threading.Event()
    got = []
    for chunk in e.stream(a + b, cancel=cancel):
        got.append(chunk)
        cancel.set()
    assert len(got) == 1 and [c["text"] for c in e._tts.calls] == [a]
    assert e._lock.acquire(blocking=False)
