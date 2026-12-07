"""Spelling names right in what was heard (terms.py)."""

import os
import time

import numpy as np
from fastapi.testclient import TestClient

from phrolova_voice.engine import FakeEngine
from phrolova_voice.server import TOKEN_HEADER, create_app
from phrolova_voice.stt import FakeStt
from phrolova_voice.terms import BUILT_IN, MAX_TERMS, TermsFile, fix_terms, parse_terms

AUTH = {TOKEN_HEADER: "t"}
BUILT = parse_terms("")


def speech(seconds=1.0):
    x = np.arange(int(seconds * 16000)) / 16000
    return (0.3 * np.sin(2 * np.pi * 220 * x) * 32767).astype("<i2").tobytes()


def test_her_name_by_its_sound():
    for heard in ("福罗罗，你在吗？", "芙洛洛你在吗？", "佛洛洛你在吗？", "弗罗洛你在吗？", "胡罗罗你在吗？"):
        assert fix_terms(heard, BUILT) == "弗洛洛" + heard[3:], heard
    assert fix_terms("弗洛洛。", BUILT) == "弗洛洛。"


def test_everyday_words_are_left_alone():
    for text in ("他啰啰嗦嗦的。", "明朝的事。", "常理来说是这样。", "我漂泊着。", "福气。", "罗罗。"):
        assert fix_terms(text, BUILT) == text


def test_names_around_her():
    assert fix_terms("残星汇和黑海岸。", BUILT) == "残星会和黑海岸。"
    assert fix_terms("卡提西亚、坎特雷拉和柯莱塔。", BUILT) == "卡提希娅、坎特蕾拉和珂莱塔。"


def test_english_names_by_case():
    assert fix_terms("你好breeze。", BUILT) == "你好Breeze。"
    assert fix_terms("BREEZE说的。", BUILT) == "Breeze说的。"
    assert fix_terms("breezes。", BUILT) == "breezes。"  # part of another word


def test_two_syllable_words_need_the_same_sound():
    terms = parse_terms("今汐\n长离")
    assert fix_terms("金溪在吗？", terms) == "今汐在吗？"  # same sound
    assert fix_terms("长篱。", terms) == "长离。"
    assert fix_terms("经济在吗？", terms) == "经济在吗？"  # jing ji: only near
    assert fix_terms("长", terms) == "长"


def test_spellings_to_replace_as_they_are():
    terms = parse_terms("布里兹=Breeze，不理智→Breeze；B站")
    assert ("布里兹", "Breeze") in terms.spellings and ("不理智", "Breeze") in terms.spellings
    assert "B站" in terms.words
    assert fix_terms("布里兹，你好。不理智。", terms) == "Breeze，你好。Breeze。"


def test_the_list_as_typed():
    terms = parse_terms(" 今汐 ,今汐、\n\n长离；", built_in=())
    assert terms.words == ("今汐", "长离")
    assert all(w in parse_terms("").words for w in BUILT_IN)
    many = parse_terms("\n".join(f"词{i}" for i in range(1000)), built_in=())
    assert len(many.words) <= MAX_TERMS
    assert len(parse_terms("一" * 100, built_in=()).words[0]) == 24


def test_the_word_file_is_read_again_when_it_changes(tmp_path):
    path = tmp_path / "words.txt"
    words = TermsFile(path)
    assert "弗洛洛" in words.get().words  # no file yet: built-in names
    path.write_text("今汐", encoding="utf-8")
    assert "今汐" in words.get().words
    path.write_text("长离", encoding="utf-8")
    os.utime(path, ns=(time.time_ns(), time.time_ns() + 10**9))
    got = words.get().words
    assert "长离" in got and "今汐" not in got
    path.unlink()
    assert "长离" not in words.get().words


def test_stt_spells_names_right_and_keeps_what_was_heard(tmp_path):
    (tmp_path / "words.txt").write_text("今汐", encoding="utf-8")
    c = TestClient(create_app(FakeEngine(), "t", FakeStt("福罗罗，金溪来了。"), TermsFile(tmp_path / "words.txt")))
    body = c.post("/stt", content=speech(), headers=AUTH).json()
    assert body["text"] == "弗洛洛，今汐来了。" and body["raw"] == "福罗罗，金溪来了。"
    plain = TestClient(create_app(FakeEngine(), "t", FakeStt("你好。"))).post("/stt", content=speech(), headers=AUTH).json()
    assert plain["text"] == "你好。" and plain["raw"] is None
