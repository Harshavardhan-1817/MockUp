"""PDF resume -> plain text without contact details. No AI, and nothing is stored."""

import json
import logging
import os
import re
import subprocess
import sys
import threading
import unicodedata
from contextlib import contextmanager

from app.words import words

log = logging.getLogger("mockup.resume")

MAX_PDF_BYTES = 5 * 1024 * 1024
RESUME_MAX = 20_000  # characters
MIN_WORDS = 10  # fewer: a scan, perhaps with a page number
READ_SECONDS = 20  # normal files take well under 1 second, also on a slow server a few
WAIT_SECONDS = 25

READER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pdf_text.py")
one_at_a_time = threading.Lock()  # the free server has 512 MB of memory
places = threading.BoundedSemaphore(4)  # one file being read and three waiting: each holds one of the server's threads

PASTE = "Please copy the text of your resume and paste it instead."


class UnreadableResume(Exception):
    """str() is a sentence for the student."""


class ReaderBusy(Exception):
    """Other files are being read right now."""


# ---------------------------------------------------------------------------
# Contact details
# ---------------------------------------------------------------------------
GONE = "\ue000"  # stands where something was taken out, until the line is tidied

SITES = r"(?:linkedin|github|gitlab|bitbucket|leetcode|hackerrank|hackerearth|codechef|codeforces|geeksforgeeks|kaggle|behance|dribbble|medium|instagram|facebook|twitter|t|wa|bit)\.(?:com|org|net|in|me|ly)"
HOSTS = r"(?:github\.io|gitlab\.io|vercel\.app|netlify\.app|herokuapp\.com|onrender\.com|web\.app|firebaseapp\.com|streamlit\.app|pages\.dev|blogspot\.com|wordpress\.com|wixsite\.com)"
ENDINGS = r"(?:com|in|org|net|io|dev|me|app|co|ai|tech|xyz|edu|info|site|online|page|link|space|live)"
NOT_LINKS = r"(?!(?:asp|vb|ado|ml|socket|draw|engine)\.)"  # ASP.NET, Socket.io
REST = r"[^\s|,;<>()\"'•]"
# A long link can continue on the next line, right after a "-" or "/".
PATH = rf"(?:/{REST}*(?:(?<=[-/_])\n{REST}+)?)"

WEB_LINKS = re.compile(rf"(?:https?:\s?//|www\.){REST}+(?:(?<=[-/_])\n{REST}+)?", re.IGNORECASE)
MAIL_ENDINGS = r"(?:com|in|org|net|edu|co|ac|io|me)"
EMAILS = re.compile(
    r"(?:mailto:\s?)?(?<![\w.+-])[\w.+-]{1,64}(?:"  # the limits keep a hostile text from taking seconds
    r"(?:\n?@\n?|\s?[\[(]\s?at\s?[\])]\s?)[\w-]+(?:(?:\.[\w-]+)+|\s?[\[(]\s?dot\s?[\])]\s?\w+|\.\n" + MAIL_ENDINGS + r"\b)"
    r"|[ ]?@[ ]?[\w-]+[ ]?\.[ ]?" + MAIL_ENDINGS + r"\b(?:\." + MAIL_ENDINGS + r"\b)?"
    r"|\sat\s(?:gmail|yahoo|outlook|hotmail|rediffmail|icloud)\s?(?:dot|\.)\s?" + MAIL_ENDINGS + r"\b)", re.IGNORECASE)
BARE_LINKS = [
    re.compile(rf"(?<![\w.@-])(?:[\w-]+\.)*{SITES}(?![\w-]){PATH}?", re.IGNORECASE),
    re.compile(rf"(?<![\w.@-])(?:[\w-]+\.)+{HOSTS}(?![\w-]){PATH}?", re.IGNORECASE),
    re.compile(rf"(?<![\w.@/-]){NOT_LINKS}[\w-]{{2,}}(?:\.[\w-]+)*\.{ENDINGS}{PATH}", re.IGNORECASE),
    # Without a path only when written like an address: "Booking.com" is a company name.
    re.compile(rf"(?<![\w.@/-]){NOT_LINKS}[a-z0-9-]{{2,}}(?:\.[a-z0-9-]+)*\.{ENDINGS}(?![\w/-]|\.\w)"),
    re.compile(rf"(?<![\w.@-])(?:x\.com|notion\.so){PATH}", re.IGNORECASE),
    re.compile(r"(?<![\w/-])/?in/[\w%-]{5,}"),  # LinkedIn's short form: /in/ravi-kumar
    # "GitHub: ravi-k99" is an account name, "GitHub: version control" is not.
    re.compile(r"(?<=\b(?:linkedin|leetcode)[:-] )(?:[\w.]+[-_][\w-]+|(?=[a-z]+\d)\w{5,}(?![\w/]))", re.IGNORECASE),
    re.compile(r"(?<=\bgithub[:-] )(?=[\w.-]*[-_\d])[\w.-]{4,}(?![\w/])", re.IGNORECASE),
]

GAP = r"[ .()/-]{0,3}"
START, END = r"(?<!\d)(?<!\d[.,])", r"(?!\d)(?![.,]\d)"
YEAR = r"(?:19[5-9]|20[0-3])\d"
YEARS = rf"{YEAR}[ -]{{1,3}}{YEAR}(?!\d)"  # 2022 - 2023
# 98765-43210, 9876543210, 987-654-3210, 9876 543 210. Not in pairs: "91 87 95 82 88 90" are marks.
MOBILE = r"(?:[6-9]\d{9}|[6-9]\d{4}[ .-]{1,3}\d{5}|[6-9]\d{2}([ .-])\d{3}\1(?!(?:19|20)\d\d)\d{4}|[6-9]\d{3}([ .-])\d{3}\2\d{3})"
PHONES = [
    # +91 98765 43210, 0091-9876543210, 91 98765 43210, (+91)9876543210, also split over two lines
    re.compile(rf"{START}\(?(?:\+\s?|0{{1,2}})91(?:{GAP}\n?{GAP}\d){{10}}{END}"),
    re.compile(rf"{START}\(?91{GAP}{MOBILE}{END}"),
    # other countries, but not "C++ 2022 - 2023" or "10 + 2 (2019-2021)"
    re.compile(rf"{START}(?<![\w+])(?<!\d )\(?\+\s?(?!{YEARS})\d{{1,3}}(?!{GAP}{YEARS})(?:{GAP}\d){{7,11}}{END}"),
    # with or without a 0 before it
    re.compile(rf"{START}(?:0[ -]?)?{MOBILE}{END}"),
    # landlines: 044-23456789, (080) 2345 6789
    re.compile(rf"{START}(?:\(0\d{{2,4}}\)|0\d{{2,4}})[ -]{{0,3}}(?!{YEARS})\d{{3,4}}[ -]?\d{{3,4}}{END}"),
]
LABEL = r"(?:e-?mail(?: ?id| address)?|phone|mobile|mob|contact|tel|telephone|cell|whats ?app|ph|linkedin|github|portfolio|website|leetcode|links?)(?:\.| ?no\.?| ?number| ?profile)?"
# Any grouping counts when the line says that it is a phone number: "Mobile: 98 76 54 32 10".
LABELLED_PHONE = re.compile(
    rf"(\b(?:phone|mobile|mob|contact|tel|telephone|cell|whats ?app|ph)(?:\.| ?no\.?| ?number)?[ ]?[:-]?[ ]?)(?!{YEARS})[+(]?\d(?:[ .()-]{{0,2}}\d){{7,13}}{END}", re.IGNORECASE)


def _phone_or_figures(match) -> str:
    """75000-80000 is an amount, not a phone number."""
    halves = re.split(r"\D+", match.group())
    return match.group() if len(halves) == 2 and all(h.endswith("00") for h in halves) else GONE


def remove_contacts(text: str) -> str:
    """The text without email addresses, phone numbers and links."""
    text = WEB_LINKS.sub(GONE, text)
    text = EMAILS.sub(GONE, text)
    for pattern in BARE_LINKS:
        text = pattern.sub(GONE, text)
    for pattern in PHONES:
        text = pattern.sub(_phone_or_figures, text)
    text = LABELLED_PHONE.sub(rf"\1{GONE}", text)
    return "\n".join(_tidy(line) if GONE in line else line for line in text.split("\n"))


def _tidy(line: str) -> str:
    """Drop the label and the separators that belonged to something taken out."""
    line = re.sub(rf"\b{LABEL}\s?[:|-]?\s?{GONE}", GONE, line, flags=re.IGNORECASE).replace(GONE, " ")
    line = re.sub(r"[(<\[]\s*[)>\]]", " ", line)
    line = re.sub(r"\s*([|•·,/])(?:\s*[|•·,/])+\s*", r" \1 ", line)
    return re.sub(r" {2,}", " ", line).strip(" |•·,/:-")


# ---------------------------------------------------------------------------
# Text as PDFs give it
# ---------------------------------------------------------------------------
LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st"}
CLEAN = str.maketrans({
    **LIGATURES, **{c: "-" for c in "\u2010\u2011\u2012\u2013\u2014\u2212"},
    **{c: " " for c in "\t\u00a0\u2002\u2003\u2007\u2009\u202f"},
    **{chr(0x966 + i): str(i) for i in range(10)},  # Hindi digits
})
ZERO_WIDTH_JOINERS = "\u200c\u200d"  # Hindi spelling needs them
GLYPH_NAMES = re.compile(r"(?:/[A-Za-z]{1,3}\d+\s?){4,}")  # letters the PDF gives no meaning for


def _usable(char: str) -> bool:
    return char in "\n" + ZERO_WIDTH_JOINERS or unicodedata.category(char)[0] != "C" and char != "\ufffd"


def _is_letter(piece: str) -> bool:
    """One visible character, which in Hindi can have marks on it."""
    return sum(unicodedata.category(c)[0] != "M" for c in piece) == 1


def _join_spaced_letters(line: str) -> str:
    """"P y t h o n   D e v" -> "Python Dev". Two or more spaces are then the gap between words."""
    pieces = [p for p in line.split(" ") if p]
    if sum(map(_is_letter, pieces)) < max(4, 0.7 * len(pieces)):
        return line
    return " ".join(re.sub(r"(?<=\S) (?=\S)", "", part) for part in re.split(r" {2,}", line))


def clean_text(text: str) -> str:
    text = "".join(c for c in text.replace("\r\n", "\n").replace("\r", "\n").translate(CLEAN) if _usable(c))
    lines = [_join_spaced_letters(line.strip()) for line in GLYPH_NAMES.sub(" ", text).split("\n")]
    lines = [re.sub(r" {2,}", " ", line) for line in lines]
    filled = [line for line in lines if line]
    # Some PDFs give every word its own line.
    if len(filled) >= 30 and sum(" " not in line for line in filled) >= 0.9 * len(filled):
        return " ".join(filled)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


IN_INDIC_WORD = re.compile(r"[\u0900-\u0dff][#$%&'’(\dA-Za-z]")  # not inside a word of an Indian script


def _letters_mixed_up(text: str) -> bool:
    """True when vowel signs often stand where they cannot: at the start of a word or after a symbol.
    PDFs store Indian scripts by shape, so the reading order can get lost."""
    marked = broken = 0
    for word in text.split():
        marks = [i for i, c in enumerate(word) if unicodedata.category(c) in ("Mc", "Mn")]
        marked += bool(marks)
        broken += bool(IN_INDIC_WORD.search(word)) or any(
            i == 0 or unicodedata.category(word[i - 1])[0] not in "LMC" for i in marks)
    return broken >= 2 and broken >= 0.1 * marked


# ---------------------------------------------------------------------------
# Reading the file
# ---------------------------------------------------------------------------
@contextmanager
def reading_turn():
    """Wait for a turn to read a file, or ReaderBusy. Load the file only inside it, so waiting ones cost no memory."""
    if not places.acquire(blocking=False):
        raise ReaderBusy()
    try:
        if not one_at_a_time.acquire(timeout=WAIT_SECONDS):
            raise ReaderBusy()
        try:
            yield
        finally:
            one_at_a_time.release()
    finally:
        places.release()


def _read_pdf(data: bytes) -> dict:
    """What pdf_text.py says about this file. It gets none of our settings or keys."""
    env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "LD_LIBRARY_PATH") if k in os.environ}
    try:
        done = subprocess.run([sys.executable, "-I", READER], input=data, capture_output=True,
                              timeout=READ_SECONDS, env=env)
        return json.loads(done.stdout)
    except subprocess.TimeoutExpired:
        return {"problem": "slow"}
    except ValueError:  # it ran out of memory or crashed
        return {"problem": "unreadable", "error": f"exit code {done.returncode}"}


def read_resume(data: bytes) -> dict:
    """{"text", "shortened"}, or UnreadableResume with what to tell the student. Call it inside reading_turn()."""
    if not data:
        raise UnreadableResume(f"This file is empty. {PASTE}")
    if b"%PDF-" not in data[:1024]:
        raise UnreadableResume("This file isn't a PDF. Please choose a PDF, or copy the text of your resume and paste it instead.")
    result = _read_pdf(data)
    problem = result.get("problem")
    if problem:
        log.info("Could not read a PDF of %d bytes: %s %s", len(data), problem, result.get("error", ""))
        raise UnreadableResume({
            "locked": f"This PDF is locked with a password. {PASTE}",
            "slow": f"This PDF takes too long to read. {PASTE}",
        }.get(problem, f"We couldn't read this PDF. {PASTE}"))

    text = remove_contacts(clean_text(result["text"])).strip()
    if len(words(text)) < MIN_WORDS:
        raise UnreadableResume(f"We couldn't find text in this PDF. It may be a scan or a photo. {PASTE}")
    if _letters_mixed_up(text):
        raise UnreadableResume(f"The letters in this PDF come out mixed up. This often happens with Hindi and other Indian scripts. {PASTE}")
    cut = text
    if len(text) > RESUME_MAX:
        cut = text[:RESUME_MAX]
        cut = cut[:max(cut.rfind("\n"), cut.rfind(" "), RESUME_MAX - 500)].rstrip()
    return {"text": cut, "shortened": bool(result.get("more_pages")) or cut != text}
