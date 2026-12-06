"""Mouth shapes for lip sync.

Each spoken unit (one Chinese character, or one non-Chinese word) gets one of the
five MMD vowel morphs a/i/u/e/o, or "n" for a closed hum (嗯), or None for silence
(punctuation). Characters that start with b/p/m also close the lips briefly first.
The renderer multiplies the shape by the audio loudness, so exact phonetics matter
less than getting open/round/spread roughly right.
"""

from __future__ import annotations

from dataclasses import dataclass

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
    """Rough shape for a non-Chinese word: its first vowel letter."""
    lower = word.lower()
    close = bool(lower) and lower[0] in BILABIALS
    for ch in lower:
        if ch in LETTER_TO_VISEME:
            return Viseme(LETTER_TO_VISEME[ch], close)
    return Viseme("e", close) if any(ch.isalnum() for ch in lower) else SILENT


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
        return _from_word(unit)
    return SILENT


def subtitle_viseme(unit: str, index: int, source_text: str, sentence: list[Viseme]) -> Viseme:
    """Prefer the in-context reading when the unit is the source Chinese character itself."""
    if is_han(unit) and 0 <= index < len(source_text) and source_text[index] == unit and index < len(sentence):
        return sentence[index]
    return unit_viseme(unit)
