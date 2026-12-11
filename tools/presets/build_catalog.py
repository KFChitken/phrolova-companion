"""Builds the preset-line catalog the app reads (src/main/presets/lines-*.json) from a batch of written lines.

    uv run --project voice-service --frozen python tools/presets/build_catalog.py IN.json OUT.json [CMU_DICT ...]

IN is a batch as the lines are written (lines-step1.json: id, cat, zone, stage, mood, feel, emotion, text, audio, ...).
OUT keeps every field and adds "mouth": one mouth-shape code per character of the text, the same shapes the voice
service gives a sentence it speaks (phrolova_voice/visemes.py), so a pre-made line moves her lips like a live one:
    a i u e o   the vowel        n   a closed hum (嗯)        -   no sound (punctuation)
    upper case  the lips meet first (b / p / m)
English lines (lang "en"): every letter of a word gets the word's shape (the vowel of its stressed syllable, from the
CMU dictionary files given after OUT, else guessed from the spelling); the word's first letter is upper case when the
lips meet first. The app then moves her lips once per word, not once per letter.
Only text goes in the repository; the audio stays on the Mac it was made on (the voice model's licence).
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from phrolova_voice.visemes import english_viseme, load_english_dict, text_visemes

WORD = re.compile(r"[A-Za-z0-9]+(?:['’][A-Za-z]+)*")


def mouth(text: str) -> str:
    codes = []
    for v in text_visemes(text):
        c = v.shape or "-"
        codes.append(c.upper() if v.close_first and c != "-" else c)
    return "".join(codes)


def english_mouth(text: str) -> str:
    codes = ["-"] * len(text)
    for m in WORD.finditer(text):
        v = english_viseme(m.group(0))
        c = v.shape or "-"
        for i in range(m.start(), m.end()):
            codes[i] = c
        if v.close_first and c != "-":
            codes[m.start()] = c.upper()
    return "".join(codes)


def main(src: str, dst: str, dicts: list[str]) -> None:
    if dicts:
        print(f"{load_english_dict(Path(d) for d in dicts)} English words known")
    with open(src, encoding="utf-8") as f:
        batch = json.load(f)
    for line in batch["lines"]:
        line["mouth"] = english_mouth(line["text"]) if line.get("lang") == "en" else mouth(line["text"])
        assert len(line["mouth"]) == len(line["text"]), line["id"]
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(batch, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(f"{len(batch['lines'])} lines -> {dst}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3:])
