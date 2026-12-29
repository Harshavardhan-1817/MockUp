"""A question -> spoken audio, in a natural female voice.

Google's voice when GOOGLE_TTS_API_KEY is set, otherwise Groq's with the key we already
have. The voice is an extra: on any problem the browser reads the question itself, so
nothing is retried here. The text and the audio are never stored or logged.
"""

import base64
import contextvars
import datetime
import io
import logging
import os
import re
import threading
import wave
from concurrent.futures import ThreadPoolExecutor

import httpx

from app.llm_json import AIError, to_ai_error
from app.transcribe import client  # the Groq client: no retries

log = logging.getLogger("mockup.speech")

TIMEOUT = 8  # the student is waiting for the question
GOOGLE_URL = "https://texttospeech.googleapis.com/v1/text:synthesize"
GROQ_PIECE = 200  # Groq's limit per call
PAUSE = 0.25  # seconds between two parts, as a speaker breathes between sentences

# Female voices to choose from, the default first. GOOGLE_TTS_VOICE or GROQ_TTS_VOICE puts another one first.
VOICES = {
    "google": [f"en-IN-Chirp3-HD-{name}" for name in ("Sulafat", "Kore", "Aoede", "Leda")],
    "groq": ["hannah", "diana", "autumn"],
}

# What a person says where a question has a sign. Kept short: the voices read most things well.
SAID = [
    (r"\be\.g\.,?", "for example,"), (r"\bi\.e\.,?", "that is,"), (r"\betc\.", "et cetera."),
    (r"\bC\+\+", "C plus plus"), (r"\b([CF])#", r"\1 sharp"), (r"&", " and "),
    ("[\u2010\u2011]", "-"), (r"\s*[\u2013\u2014]\s*", ", "),
    (r"\s*\(([^()]{1,300})\)(?=\s*[.,;:?!]|$)", r", \1"), (r"\s*\(([^()]{1,300})\)", r", \1,"),
    # Orpheus acts out words in [brackets] instead of saying them.
    (r"[\[\]<>*`\"\u201c\u201d]", " "),
]

# Google charges after 1,000,000 characters a month. 30,000 a day stays below that, and one
# student can't use up everyone's share. Counted in this process only: a restart forgets it.
DAY_LIMIT = 30_000
STUDENT_DAY_LIMIT = 8_000
_lock = threading.Lock()
_used = {}  # student id -> characters today, None -> everyone
_day = None
_last = "not asked yet"


def provider() -> str:
    return "google" if os.getenv("GOOGLE_TTS_API_KEY") else "groq"


def state() -> dict:
    """Which voice is set up and how the last call went. Shown to anyone, so only fixed words, types and codes."""
    return {"provider": provider(), "last": _last}


def _error_code(e: Exception) -> str:
    """Groq's fixed name for a problem, such as model_terms_required. Never its message, which can quote the text."""
    body = getattr(e, "body", None)
    body = body.get("error", body) if isinstance(body, dict) else {}
    code = body.get("code") if isinstance(body, dict) else None
    return code if isinstance(code, str) and re.fullmatch(r"[a-z_]{1,60}", code) else ""


def voices() -> list:
    """The names of the voices, the default first."""
    name = provider()
    default = os.getenv(f"{name.upper()}_TTS_VOICE")
    return list(dict.fromkeys([default or VOICES[name][0], *VOICES[name]]))


def spoken(text: str) -> str:
    for sign, said in SAID:
        text = re.sub(sign, said, text)
    return re.sub(r" ([,;?!])", r"\1", " ".join(text.split()))


def _take(user_id: str, size: int):
    global _day
    today = datetime.datetime.now(datetime.timezone.utc).date()
    with _lock:
        if today != _day:
            _used.clear()
            _day = today
        if _used.get(None, 0) + size > DAY_LIMIT or _used.get(user_id, 0) + size > STUDENT_DAY_LIMIT:
            log.warning("The daily voice limit is reached")
            raise AIError(429, 3600)
        for key in (None, user_id):
            _used[key] = _used.get(key, 0) + size


def pieces(text: str, size: int = GROQ_PIECE) -> list:
    """Parts of at most `size` characters, cut after a sentence, else after a comma, else between words."""
    out = []
    text = " ".join(text.split())
    while len(text) > size:
        start = text[:size + 1]
        cut = max((m.end() for m in re.finditer(r"[.!?;:] ", start)), default=0) or start.rfind(", ") + 1 or start.rfind(" ")
        cut = cut if cut > 0 else size
        out.append(text[:cut].strip())
        text = text[cut:].strip()
    return out + [text] if text else out


def join_wavs(files: list) -> bytes:
    """One WAV from several. The length in a streamed WAV's header can be wrong, so what is really there counts."""
    sound, settings = b"", None
    for data in files:
        with wave.open(io.BytesIO(data)) as part:
            settings = settings or part.getparams()
            if part.getparams()[:3] != settings[:3]:
                raise ValueError("parts of different formats")
            if sound:
                sound += bytes(int(PAUSE * part.getframerate()) * part.getnchannels() * part.getsampwidth())
            sound += part.readframes(len(data) // (part.getnchannels() * part.getsampwidth()))
    if not sound:
        raise ValueError("no sound")
    out = io.BytesIO()
    with wave.open(out, "wb") as whole:
        whole.setnchannels(settings.nchannels)
        whole.setsampwidth(settings.sampwidth)
        whole.setframerate(settings.framerate)
        whole.writeframes(sound)
    return out.getvalue()


def _google(text: str, voice: str) -> tuple:
    reply = httpx.post(GOOGLE_URL, timeout=TIMEOUT, headers={"X-Goog-Api-Key": os.environ["GOOGLE_TTS_API_KEY"].strip()}, json={
        "input": {"text": text},
        "voice": {"languageCode": "-".join(voice.split("-")[:2]), "name": voice},
        "audioConfig": {"audioEncoding": "MP3"},
    })
    reply.raise_for_status()
    audio = base64.b64decode(reply.json()["audioContent"])
    if not audio:
        raise ValueError("no sound")
    return audio, "audio/mpeg"


def _groq(text: str, voice: str) -> tuple:
    # No [warm] or [cheerful] in the text: Groq says that leaving them out sounds the most natural.
    def read(piece):
        return client.audio.speech.create(
            model=os.getenv("GROQ_TTS_MODEL") or "canopylabs/orpheus-v1-english",
            voice=voice, input=piece, response_format="wav", timeout=TIMEOUT,
        ).read()

    # At the same time, because the student is waiting.
    with ThreadPoolExecutor(3) as pool:
        parts = [pool.submit(contextvars.copy_context().run, read, piece) for piece in pieces(text)]
        return join_wavs([part.result() for part in parts]), "audio/wav"


def speak(text: str, user_id: str, voice: str = "") -> tuple:
    """(audio, content type). AIError when there is no voice right now."""
    global _last
    name = provider()
    known = voices()
    voice = voice if voice in known else known[0]  # one chosen when the other provider was in use
    text = spoken(text)
    _take(user_id, len(text))
    try:
        sound = (_google if name == "google" else _groq)(text, voice)
        _last = "ok"
        return sound
    except Exception as e:
        status = getattr(e, "status_code", None) or getattr(getattr(e, "response", None), "status_code", None)
        _last = " ".join(str(part) for part in ("failed:", type(e).__name__, status, _error_code(e)) if part)
        log.warning("No voice from %s, %s, %d characters", name, _last, len(text))
        if isinstance(e, httpx.HTTPStatusError) and status == 429:
            raise AIError(429) from e
        raise to_ai_error(e) from e
