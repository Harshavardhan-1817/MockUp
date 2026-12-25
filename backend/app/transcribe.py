"""Spoken answer -> text, with Groq Whisper.

Whisper normally tidies speech up and invents phrases such as "Thank you." when
it hears silence. So the prompt shows it that fillers should be kept, and
anything that looks invented is dropped: silence must come back as "".
The recording is only passed on to Groq. It is never stored.
"""

import logging
import os
import re

import groq
from dotenv import load_dotenv

from app.llm_json import to_ai_error
from app.words import normalize

load_dotenv()

log = logging.getLogger("mockup.transcribe")

# max_retries=0: the library would otherwise wait and retry on a rate limit.
client = groq.Groq(api_key=os.getenv("GROQ_API_KEY"), max_retries=0, timeout=60)

MAX_AUDIO_BYTES = 20 * 1024 * 1024
FILLERS = "Um, so, uh, okay, like, you know, hmm"  # shows Whisper to keep them
MAX_TERMS_CHARS = 400  # Whisper only reads the last ~224 tokens of a prompt

# Content type -> file extension. Groq works out the format from the file name.
AUDIO_TYPES = {
    "audio/webm": "webm", "video/webm": "webm",
    "audio/mp4": "mp4", "video/mp4": "mp4",
    "audio/ogg": "ogg", "application/ogg": "ogg",
    "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/vnd.wave": "wav",
    "audio/m4a": "m4a", "audio/x-m4a": "m4a",
    "audio/mpeg": "mp3", "audio/mp3": "mp3",
}

# What Whisper typically "hears" in silence, normalised.
SILENCE_PHRASES = {
    "you", "bye", "bye bye", "okay", "thank you", "thank you very much", "thank you so much",
    "thanks", "thank you for watching", "thanks for watching", "thank you for listening",
    "thanks for listening", "please subscribe", "please subscribe to my channel",
    "like and subscribe", "see you next time", "see you in the next video",
    "subtitles by the amara org community",
}


class UnreadableAudio(Exception):
    """Groq could not decode the recording."""


def audio_extension(content_type: str, filename: str):
    """File extension for an accepted recording, or None. Types can look like 'audio/webm;codecs=opus'."""
    base = (content_type or "").split(";")[0].strip().lower()
    if base in AUDIO_TYPES:
        return AUDIO_TYPES[base]
    if base in ("", "application/octet-stream"):
        ext = (filename or "").rsplit(".", 1)[-1].lower()
        return ext if ext in AUDIO_TYPES.values() else None
    return None


def build_prompt(terms: str) -> str:
    names = [re.sub(r"\s+", " ", t).strip() for t in (terms or "").split(",")]
    names = ", ".join(n for n in names if n)[:MAX_TERMS_CHARS]
    return FILLERS + (f": {names}." if names else ".")


def _is_in(text: str, longer: str) -> bool:
    return bool(text) and f" {text} " in f" {longer} "


def _reads_prompt(text: str, prompt: str) -> bool:
    """True when Whisper read our prompt back, starting with the fillers."""
    return _is_in(normalize(FILLERS), normalize(text)) and _is_in(normalize(text), normalize(prompt))


def _is_only_prompt(text: str, prompt: str) -> bool:
    """The same for a whole transcript, which can also be just the fillers or just the skill names.
    Skill names alone are often a real answer ("Python, SQL, Git."), so for those only the
    complete list counts, and only when it is too long to be an answer."""
    if _reads_prompt(text, prompt):
        return True
    said, fillers = normalize(text), normalize(FILLERS)
    names = normalize(prompt).removeprefix(fillers).strip()
    return (len(said.split()) >= 3 and _is_in(said, fillers)) or (len(said.split()) > 8 and said == names)


def _get(obj, key, default=None):
    value = obj.get(key) if isinstance(obj, dict) else getattr(obj, key, None)
    return default if value is None else value


def _is_silence(segment, prompt: str) -> bool:
    """True when Whisper itself doubts this segment is speech. Both signals are
    needed, so quiet or accented speech is kept. One is enough for words Whisper
    could have made up: the usual phrases, and the words of our own prompt."""
    no_speech = _get(segment, "no_speech_prob", 0.0)
    logprob = _get(segment, "avg_logprob", 0.0)
    text = normalize(_get(segment, "text", ""))
    if text in SILENCE_PHRASES:
        return no_speech > 0.3 or logprob < -1.0
    if len(text.split()) >= 3 and _is_in(text, normalize(prompt)):
        return no_speech > 0.3
    return no_speech > 0.6 and logprob < -0.7


def clean_transcript(result, prompt: str) -> str:
    segments = _get(result, "segments")
    if segments is None:
        text = _get(result, "text", "")
    else:
        text = " ".join(
            _get(s, "text", "").strip() for s in segments
            if not _is_silence(s, prompt) and not _reads_prompt(_get(s, "text", ""), prompt)
        )
    text = re.sub(r"\s+", " ", text).strip()
    sentences = [s for s in (normalize(p) for p in re.split(r"[.!?]+", text)) if s]
    if all(s in SILENCE_PHRASES for s in sentences) or _is_only_prompt(text, prompt):
        return ""
    return text


def transcribe(audio: bytes, extension: str, terms: str = "") -> dict:
    prompt = build_prompt(terms)
    try:
        result = client.audio.transcriptions.create(
            file=(f"answer.{extension}", audio),
            model=os.getenv("GROQ_STT_MODEL", "whisper-large-v3-turbo"),
            response_format="verbose_json",
            language="en",
            temperature=0,
            prompt=prompt,
        )
    except groq.BadRequestError as e:
        log.warning("Groq rejected a recording (%s, %d bytes)", extension, len(audio))
        raise UnreadableAudio() from e
    except Exception as e:
        log.warning("Transcription failed: %s, status %s", type(e).__name__, getattr(e, "status_code", None))
        raise to_ai_error(e) from e
    return {
        "text": clean_transcript(result, prompt),
        "duration": round(float(_get(result, "duration", 0)), 1),
    }
