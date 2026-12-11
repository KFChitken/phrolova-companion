"""Mouth shapes for lip sync.

Each spoken unit (one Chinese character, or one non-Chinese word) gets one of the
five MMD vowel morphs a/i/u/e/o, or "n" for a closed hum (嗯), or None for silence
(punctuation). Characters that start with b/p/m also close the lips briefly first.
The renderer multiplies the shape by the audio loudness, so exact phonetics matter
less than getting open/round/spread roughly right.

English words take the vowel of their stressed syllable from the CMU pronouncing
dictionary that gsv-tts-lite ships (load_english_dict, when she speaks English), or
a guess from the spelling for words it lacks.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from pypinyin import Style, lazy_pinyin, pinyin

# Pinyin finals (non-strict, so 学 -> "ue", 女 -> "v", 云 -> "un") to MMD vowels.
FINAL_TO_VISEME: dict[str, str] = {}
for _v, _finals in {
    "a": "a ia ua ai uai ao iao an uan ang iang uang",
    "e": "e ie ve ue ei ui en eng er ian van uen ueng",
    "i": "i in ing",
    "o": "o uo ou iu io",
    "u": "u v un vn ong iong",
    "n": "n ng m",
}.items():
    for _f in _finals.split():
        FINAL_TO_VISEME[_f] = _v

BILABIALS = frozenset({"b", "p", "m"})
LETTER_TO_VISEME = {"a": "a", "e": "e", "i": "i", "o": "o", "u": "u", "y": "i", "w": "u"}

# ARPAbet vowels (the CMU dictionary's, without the stress digit) to MMD vowels.
ARPABET_TO_VISEME = {
    "AA": "a", "AE": "a", "AH": "a", "AW": "a", "AY": "a",
    "AO": "o", "OW": "o", "OY": "o",
    "EH": "e", "EY": "e",
    "IH": "i", "IY": "i",
    "UH": "u", "UW": "u", "ER": "u",
}
ARPABET_BILABIALS = frozenset({"M", "B", "P"})
# Spellings that say more than their first vowel letter does
_DIGRAPHS = (("ee", "i"), ("ea", "i"), ("ie", "i"), ("oo", "u"), ("ou", "a"), ("ow", "o"), ("oa", "o"),
             ("ai", "e"), ("ay", "e"), ("ey", "e"), ("au", "o"), ("aw", "o"), ("igh", "a"))
_HUM = re.compile(r"h?m+|h?mm+|u?h?m+")
_ENTRY = re.compile(r"^([A-Za-z][A-Za-z'.\-]*)(?:\(\d+\))?\s+([A-Z]{1,2}[0-2]?(?:\s+[A-Z]{1,2}[0-2]?)*)\s*$")

log = logging.getLogger(__name__)
_english: dict[str, list[str]] = {}


@dataclass(frozen=True)
class Viseme:
    shape: str | None  # "a" "i" "u" "e" "o" "n" or None (mouth at rest)
    close_first: bool = False  # b/p/m: lips meet at the start of the character


SILENT = Viseme(None)


def is_han(ch: str) -> bool:
    return "一" <= ch <= "鿿" or "㐀" <= ch <= "䶿" or "豈" <= ch <= "﫿"


def _from_pinyin(final: str | None, initial: str | None) -> Viseme:
    shape = FINAL_TO_VISEME.get(final or "")
    if shape is None:
        return SILENT
    return Viseme(shape, (initial or "") in BILABIALS)


def _from_word(word: str) -> Viseme:
    """Rough shape for a non-Chinese word: its first vowel sound, guessed from the spelling."""
    lower = word.lower()
    close = bool(lower) and lower[0] in BILABIALS
    for i, ch in enumerate(lower):
        for spelling, shape in _DIGRAPHS:
            if lower.startswith(spelling, i):
                return Viseme(shape, close)
        if ch in LETTER_TO_VISEME:
            return Viseme(LETTER_TO_VISEME[ch], close)
    return Viseme("e", close) if any(ch.isalnum() for ch in lower) else SILENT


def load_english_dict(files: Iterable[Path]) -> int:
    """Read CMU dictionary files ("WORD  AH0 B AW1 T" per line; the first entry of a word wins).

    Returns how many words are known. Missing files are skipped.
    """
    words: dict[str, list[str]] = {}
    for path in files:
        try:
            with open(path, encoding="utf-8", errors="ignore") as f:
                for line in f:
                    m = _ENTRY.match(line.strip())
                    if m:
                        words.setdefault(m.group(1).lower(), m.group(2).split())
        except OSError:
            log.info("no English dictionary at %s", path)
    _english.clear()
    _english.update(words)
    return len(_english)


def english_viseme(word: str) -> Viseme:
    """Shape for an English word: the vowel of its stressed syllable; lips closed first for m/b/p."""
    w = word.lower().replace("’", "'").strip("'")
    if not any(ch.isalpha() for ch in w):
        return _from_word(w)
    if _HUM.fullmatch(w):  # "Mm.", "Hmm." are hums
        return Viseme("n", True)
    phones = _english.get(w) or _english.get(w.replace("'", ""))
    if not phones:
        return _from_word(w)
    vowels = [p for p in phones if p[:2] in ARPABET_TO_VISEME and p[-1:].isdigit()]
    if not vowels:
        return _from_word(w)
    stressed = next((p for p in vowels if p.endswith("1")), vowels[0])
    return Viseme(ARPABET_TO_VISEME[stressed[:2]], phones[0] in ARPABET_BILABIALS)


def text_visemes(text: str) -> list[Viseme]:
    """One Viseme per character of text, using the whole sentence for polyphones."""
    finals = pinyin(text, style=Style.FINALS, strict=False, errors=lambda s: [[""] for _ in s])
    initials = lazy_pinyin(text, style=Style.INITIALS, strict=False, errors=lambda s: ["" for _ in s])
    if len(finals) != len(text) or len(initials) != len(text):
        # pypinyin grouped something unexpectedly; fall back to one call per character.
        return [unit_viseme(ch) for ch in text]
    out = []
    for ch, f, i in zip(text, finals, initials):
        out.append(_from_pinyin(f[0] if f else "", i) if is_han(ch) else SILENT)
    return out


def unit_viseme(unit: str) -> Viseme:
    """Shape for one spoken unit as the TTS reports it (a character or a word)."""
    for ch in unit:
        if is_han(ch):
            f = lazy_pinyin(ch, style=Style.FINALS, strict=False)
            i = lazy_pinyin(ch, style=Style.INITIALS, strict=False)
            return _from_pinyin(f[0] if f else "", i[0] if i else "")
    if any(ch.isalpha() for ch in unit):
        return english_viseme(unit)
    return SILENT


def subtitle_viseme(unit: str, index: int, source_text: str, sentence: list[Viseme],
                    end_index: int | None = None) -> Viseme:
    """Prefer the in-context reading when the unit is the source Chinese character itself.

    For a word, the source text's spelling is used when the subtitle covers it (the TTS reports
    "I'm" as "Im").
    """
    if is_han(unit) and 0 <= index < len(source_text) and source_text[index] == unit and index < len(sentence):
        return sentence[index]
    if end_index is not None and not any(is_han(ch) for ch in unit) and any(ch.isalpha() for ch in unit):
        span = source_text[index:end_index].strip()
        if span and not any(is_han(ch) for ch in span) and any(ch.isalpha() for ch in span):
            word = re.sub(r"^[^\w']+|[^\w']+$", "", span)
            if word:
                return english_viseme(word)
    return unit_viseme(unit)
