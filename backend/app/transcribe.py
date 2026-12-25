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

load_dotenv()

log = logging.getLogger("mockup.transcribe")

# max_retries=0: the library would otherwise wait and retry on a rate limit.
client = groq.Groq(api_key=os.getenv("GROQ_API_KEY"), max_retries=0, timeout=60)

MAX_AUDIO_BYTES = 20 * 1024 * 1024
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
    return "Um, so, uh, okay, like, you know, hmm" + (f": {names}." if names else ".")


def _normalize(text: str) -> str:
    return " ".join(re.findall(r"[^\W_]+", (text or "").lower().replace("'", "")))


def _is_prompt_echo(text: str, prompt: str) -> bool:
    words = _normalize(text)
    return len(words.split()) >= 3 and f" {words} " in f" {_normalize(prompt)} "


def _get(obj, key, default=None):
    value = obj.get(key) if isinstance(obj, dict) else getattr(obj, key, None)
    return default if value is None else value


def _is_silence(segment) -> bool:
    """True when Whisper itself doubts this segment is speech. Both signals are
    needed, so quiet or accented speech is kept."""
    no_speech = _get(segment, "no_speech_prob", 0.0)
    logprob = _get(segment, "avg_logprob", 0.0)
    if _normalize(_get(segment, "text", "")) in SILENCE_PHRASES:
        return no_speech > 0.3 or logprob < -1.0
    return no_speech > 0.6 and logprob < -0.7


def clean_transcript(result, prompt: str) -> str:
    segments = _get(result, "segments")
    if segments is None:
        text = _get(result, "text", "")
    else:
        text = " ".join(
            _get(s, "text", "").strip() for s in segments
            if not _is_silence(s) and not _is_prompt_echo(_get(s, "text", ""), prompt)
        )
    text = re.sub(r"\s+", " ", text).strip()
    sentences = [s for s in (_normalize(p) for p in re.split(r"[.!?]+", text)) if s]
    if all(s in SILENCE_PHRASES for s in sentences) or _is_prompt_echo(text, prompt):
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
        log.warning("Groq rejected a recording (%s, %d bytes): %s", extension, len(audio), e)
        raise UnreadableAudio() from e
    except Exception as e:
        log.warning("Transcription failed: %s: %s", type(e).__name__, e)
        raise to_ai_error(e) from e
    return {
        "text": clean_transcript(result, prompt),
        "duration": round(float(_get(result, "duration", 0)), 1),
    }
