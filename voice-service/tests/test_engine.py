import numpy as np

from phrolova_voice.engine import FakeEngine, SubtitleMerger, clean_text, is_speakable, to_pcm16


def sub(text, start, end, i):
    return {"text": text, "start_s": start, "end_s": end, "orig_idx_start": i, "orig_idx_end": i + 1}


def test_merger_holds_open_entry_until_next_chunk():
    m = SubtitleMerger("你来了。")
    out1 = m.feed([sub("你", 0.0, 0.2, 0), sub("来", 0.2, None, 1)])
    assert [e["text"] for e in out1] == ["你"]
    out2 = m.feed([sub("来", 0.2, 0.45, 1), sub("了", 0.45, 0.7, 2), sub("。", 0.7, 1.1, 3)])
    assert [e["text"] for e in out2] == ["来", "了", "。"]
    assert out2[0]["end"] == 0.45
    assert [e["seq"] for e in out1 + out2] == [0, 1, 2, 3]
    assert m.finish(1.1) == []


def test_merger_closes_held_entry_when_next_chunk_starts_elsewhere():
    m = SubtitleMerger("你来了")
    m.feed([sub("你", 0.0, None, 0)])
    out = m.feed([sub("来", 0.3, 0.5, 1)])
    assert [(e["text"], e["end"]) for e in out] == [("你", 0.3), ("来", 0.5)]


def test_merger_finish_flushes_held_entry():
    m = SubtitleMerger("你")
    assert m.feed([sub("你", 0.0, None, 0)]) == []
    out = m.finish(0.8)
    assert out[0]["end"] == 0.8 and out[0]["seq"] == 0


def test_merger_clamps_indices_and_adds_visemes():
    m = SubtitleMerger("吧")
    # gsv appends "." to text without final punctuation; its index is past the end.
    out = m.feed([sub("吧", 0.0, 0.2, 0), sub(".", 0.2, 0.6, 1)])
    assert out[0]["viseme"] == "a" and out[0]["closeFirst"] is True
    assert out[1]["index"] == 0 and out[1]["viseme"] is None


def test_clean_text_and_speakable():
    assert clean_text("  你好\n\n 呀 ") == "你好 呀"
    assert is_speakable("……嗯") and not is_speakable("……！？")


def test_pcm16_clips():
    pcm = to_pcm16(np.array([0.0, 2.0, -2.0], dtype=np.float32))
    assert np.frombuffer(pcm, dtype="<i2").tolist() == [0, 32767, -32767]


def test_fake_engine_stream_covers_every_character():
    e = FakeEngine(seconds_per_char=0.1, chars_per_chunk=3)
    chunks = list(e.stream("你来了，好。", emotion="微笑"))
    subs = [s for c in chunks for s in c.subtitles]
    assert [s["index"] for s in subs] == [0, 1, 2, 3, 4, 5]
    assert abs(sum(c.seconds for c in chunks) - 0.6) < 0.01
    assert e.calls[-1]["emotion"] == "微笑"


def test_fake_engine_skips_unspeakable_text():
    assert list(FakeEngine().stream("……")) == []
