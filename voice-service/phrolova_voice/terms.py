"""Names the recogniser mishears: 福罗罗 → 弗洛洛.

SenseVoice writes what it hears by sound, so a name it does not know comes out as other characters
that sound the same, or nearly. After recognition, a run of Chinese characters that sounds like a
listed word is replaced by it:

- three or more syllables: each syllable may be a near sound (zh/z, l/n, in/ing, uo/o, ...) as long
  as at least half of them are the same sound;
- two syllables: both must be the same sound (short sound-alikes are everyday words);
- one syllable: never by sound.

Words with no Chinese in them ("Breeze") are matched as whole words, ignoring case. A list entry
"heard=word" (also "heard→word") replaces that exact spelling, for what sound cannot catch
("布里兹=Breeze").
"""

from __future__ import annotations

import re
import threading
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from pypinyin import Style, pinyin

# Always known: her name, Breeze, and the names around her story that SenseVoice has no reason to know.
BUILT_IN = ("弗洛洛", "Breeze", "残星会", "黑海岸", "卡提希娅", "坎特蕾拉", "珂莱塔")

MAX_TERMS = 300
MAX_TERM_CHARS = 24

_CJK = re.compile(r"[㐀-鿿]")
_SEPARATORS = re.compile(r"[\n\r,，、;；]+")
_ARROW = re.compile(r"\s*(?:=|＝|→|->)\s*")

_INITIALS = ("zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "j", "q", "x", "r", "z", "c", "s", "y", "w")
# sounds people (and the recogniser) easily swap
_NEAR_INITIAL = {"zh": "z", "ch": "c", "sh": "s", "n": "l", "r": "l", "h": "f"}
_NEAR_FINAL = {"ing": "in", "eng": "en", "ang": "an", "iang": "ian", "uang": "uan", "uo": "o", "ou": "o", "u": "o"}


@dataclass(frozen=True)
class Terms:
    """What to fix: words to match by sound or by case, and spellings to replace as they are."""

    words: tuple[str, ...] = ()
    spellings: tuple[tuple[str, str], ...] = ()


def parse_terms(text: str, built_in: tuple[str, ...] = BUILT_IN) -> Terms:
    """The word list as typed in the settings, plus the built-in words."""
    words: list[str] = []
    spellings: list[tuple[str, str]] = []
    for raw in [*built_in, *_SEPARATORS.split(text or "")]:
        item = raw.strip()
        if not item:
            continue
        parts = _ARROW.split(item, maxsplit=1)
        if len(parts) == 2:
            heard, word = parts[0].strip()[:MAX_TERM_CHARS], parts[1].strip()[:MAX_TERM_CHARS]
            if heard and word and heard != word and (heard, word) not in spellings:
                spellings.append((heard, word))
            item = word
        item = item[:MAX_TERM_CHARS]
        if item and item not in words:
            words.append(item)
        if len(words) + len(spellings) >= MAX_TERMS:
            break
    # longer first, so "卡提希娅" is tried before a shorter word inside it
    words.sort(key=len, reverse=True)
    spellings.sort(key=lambda s: len(s[0]), reverse=True)
    return Terms(tuple(words), tuple(spellings))


def _split(syllable: str) -> tuple[str, str]:
    for ini in _INITIALS:
        if syllable.startswith(ini) and len(syllable) > len(ini):
            return ini, syllable[len(ini):]
    return "", syllable


def _near(syllable: str) -> str:
    ini, fin = _split(syllable)
    return _NEAR_INITIAL.get(ini, ini) + _NEAR_FINAL.get(fin, fin)


@lru_cache(maxsize=8192)
def _readings(ch: str) -> frozenset[str]:
    """Every toneless reading of one character."""
    return frozenset(r for group in pinyin(ch, style=Style.NORMAL, heteronym=True, errors="ignore") for r in group)


def _word_syllables(word: str) -> list[str]:
    # one reading per character, read in context (多音字 in a name take the name's reading)
    return [r[0] for r in pinyin(word, style=Style.NORMAL, errors="ignore")]


def _sounds_like(chars: str, target: list[str], fuzzy: bool) -> bool:
    exact = 0
    for ch, want in zip(chars, target):
        heard = _readings(ch)
        if want in heard:
            exact += 1
        elif not (fuzzy and _near(want) in {_near(h) for h in heard}):
            return False
    return exact * 2 >= len(target)


def _fix_by_sound(text: str, word: str) -> str:
    target = _word_syllables(word)
    n = len(word)
    if n < 2 or len(target) != n:
        return text
    fuzzy = n >= 3
    out: list[str] = []
    i = 0
    while i < len(text):
        chunk = text[i : i + n]
        if len(chunk) == n and chunk != word and all(_CJK.match(c) for c in chunk) and _sounds_like(chunk, target, fuzzy):
            out.append(word)
            i += n
        else:
            out.append(text[i])
            i += 1
    return "".join(out)


def fix_terms(text: str, terms: Terms) -> str:
    """The recognised sentence with listed names spelt right."""
    if not text:
        return text
    for heard, word in terms.spellings:
        text = text.replace(heard, word)
    for word in terms.words:
        if _CJK.search(word):
            if all(_CJK.match(c) for c in word):
                text = _fix_by_sound(text, word)
        else:
            text = re.sub(rf"(?<![A-Za-z]){re.escape(word)}(?![A-Za-z])", word, text, flags=re.IGNORECASE)
    return text


class TermsFile:
    """The word list the app keeps next to the models (words.txt), read again whenever it changes."""

    def __init__(self, path: Path | None):
        self.path = path
        self._lock = threading.Lock()
        self._stamp: tuple[int, int] | None = None
        self._terms = parse_terms("")

    def get(self) -> Terms:
        with self._lock:
            stamp = None
            if self.path is not None:
                try:
                    st = self.path.stat()
                    stamp = (st.st_mtime_ns, st.st_size)
                except OSError:
                    stamp = None
            if stamp != self._stamp:
                self._stamp = stamp
                text = ""
                if stamp is not None and self.path is not None:
                    try:
                        text = self.path.read_text(encoding="utf-8")
                    except (OSError, UnicodeDecodeError):
                        text = ""
                self._terms = parse_terms(text)
            return self._terms
