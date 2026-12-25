"""Splitting text into comparable words, in any script.

"Three" and "3", "didn't" and "did not", "3,000" and "3 thousand" come out the
same, so what a student said can be compared with what an AI wrote.
"""

import re
import unicodedata
from decimal import Decimal
from typing import NamedTuple


class Word(NamedTuple):
    key: str  # comparable form
    start: int  # where it is in the original text
    end: int


# Python's \w leaves out combining marks, which would cut Hindi words into pieces.
_MARKS = "\u200c\u200d" + "".join(c for c in map(chr, range(0x300, 0x20000)) if unicodedata.category(c)[0] == "M")
_CHAR = rf"(?:[^\W_]|[{_MARKS}])"
_WORD = re.compile(rf"\d+(?:[.,]\d+)*|%|[^\W\d_]{_CHAR}*(?:['’‘ʼ]{_CHAR}+)*[+#]*")

_UNITS = {w: i for i, w in enumerate(
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen "
    "sixteen seventeen eighteen nineteen".split())}
_TENS = {w: i * 10 for i, w in enumerate("twenty thirty forty fifty sixty seventy eighty ninety".split(), 2)}
_SCALES = {"k": 1000, "thousand": 1000, "lakh": 10**5, "lakhs": 10**5, "million": 10**6, "crore": 10**7,
           "crores": 10**7, "billion": 10**9}
_VERBS_BEFORE_NOT = {"is", "are", "was", "were", "do", "does", "did", "has", "have", "had",
                     "could", "would", "should", "must", "need"}
_IRREGULAR_NOT = {"cannot": "can", "cant": "can", "wont": "will", "aint": "is"}


def raw_words(text: str) -> list:
    """Every word as it is written, without case or apostrophes."""
    return [
        Word(re.sub("['’‘ʼ]", "", unicodedata.normalize("NFKC", m.group()).casefold()), m.start(), m.end())
        for m in _WORD.finditer(text or "")
    ]


def _digits(key: str):
    """The value of a number written in digits, or None ("1.2.3" is a version, not a number)."""
    if key[:1].isdecimal() and key.count(".") <= 1:
        return Decimal(key.replace(",", ""))
    return None


def _read_number(words: list, i: int, text: str):
    """(value, index after it) when a number starts at words[i], else None."""
    total, current, last, end = Decimal(0), None, "", i
    for j in range(i, len(words)):
        key = words[j].key
        if j > i and text[words[j - 1].end:words[j].start].strip(" -"):
            break  # "twenty, five" are two numbers
        value = _digits(key)
        if value is not None and j == i:
            current, last = value, "digits"
        elif key in _UNITS and (current is None or last == "hundred" or (last == "tens" and 0 < _UNITS[key] < 10)):
            current, last = (current or 0) + _UNITS[key], "unit"
        elif key in _TENS and (current is None or last == "hundred"):
            current, last = (current or 0) + _TENS[key], "tens"
        elif key == "hundred" and last not in ("hundred", "scale"):
            current, last = (1 if current is None else current) * 100, "hundred"
        elif key in _SCALES and last != "scale" and not (key == "k" and current is None):
            total, current, last = total + (1 if current is None else current) * _SCALES[key], None, "scale"
        elif key == "and" and last in ("hundred", "scale") and j + 1 < len(words) and words[j + 1].key in {**_UNITS, **_TENS}:
            continue
        else:
            break
        end = j + 1
    return (total + (current or 0), end) if end > i else None


def words(text: str) -> list:
    """Words with a key that is the same for different ways of writing the same thing."""
    raw, out, i = raw_words(text), [], 0
    while i < len(raw):
        number = _read_number(raw, i, text)
        if number:
            value, end = number
            key = f"{value:f}"
            out.append(Word(key.rstrip("0").rstrip(".") if "." in key else key, raw[i].start, raw[end - 1].end))
            i = end
            continue
        key, start, end = raw[i]
        verb = _IRREGULAR_NOT.get(key) or (key[:-2] if key.endswith("nt") and key[:-2] in _VERBS_BEFORE_NOT else None)
        if verb:
            out += [Word(verb, start, end), Word("not", start, end)]
        else:
            out.append(Word("percent" if key == "%" else key, start, end))
        i += 1
    return out


def normalize(text: str) -> str:
    return " ".join(w.key for w in words(text))
