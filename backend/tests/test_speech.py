"""The interviewer's voice: Google or Groq, and what happens at the limits."""

import base64
import io
import logging
import time
import wave
from types import SimpleNamespace

import groq
import httpx
import pytest

import fake_server  # noqa: F401
from app import speech

QUESTION = "Tell me about a time you worked in a team. What did you do yourself?"


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    monkeypatch.delenv("GOOGLE_TTS_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_TTS_VOICE", raising=False)
    monkeypatch.delenv("GROQ_TTS_VOICE", raising=False)
    speech._used.clear()


def wav(frames=100, rate=24000, streamed=False):
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setnchannels(1), f.setsampwidth(2), f.setframerate(rate)
        f.writeframes(b"\1\0" * frames)
    data = out.getvalue()
    return data[:4] + b"\xff" * 4 + data[8:40] + b"\xff" * 4 + data[44:] if streamed else data


def frames(data):
    with wave.open(io.BytesIO(data)) as f:
        return f.getnframes()


def groq_with(monkeypatch, sound):
    asked = []
    def create(**kwargs):
        asked.append(kwargs)
        return SimpleNamespace(read=lambda: sound)
    monkeypatch.setattr(speech, "client", SimpleNamespace(audio=SimpleNamespace(speech=SimpleNamespace(create=create))))
    return asked


def test_groq_reads_a_long_question_in_parts(client, monkeypatch):
    asked = groq_with(monkeypatch, wav(100))
    text = " ".join([QUESTION] * 5)
    r = client.post("/speak", json={"text": text})
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav" and r.headers["cache-control"] == "no-store"
    assert frames(r.content) == 100 * len(asked) + 6000 * (len(asked) - 1) and len(asked) > 1  # with pauses
    assert all(len(a["input"]) <= 200 and a["voice"] == "hannah" for a in asked)
    assert " ".join(sorted(a["input"] for a in asked)) == " ".join(sorted(speech.pieces(text)))


def test_wrong_length_in_a_streamed_header():
    assert frames(speech.join_wavs([wav(70, streamed=True), wav(30)])) == 100 + 6000


@pytest.mark.parametrize("text, expected", [
    ("", []),
    ("Short one.", ["Short one."]),
    ("One two. Three four five.", ["One two.", "Three four five."]),
    ("One two three, four five six", ["One two three,", "four five six"]),
    ("a" * 45, ["a" * 20, "a" * 20, "a" * 5]),
    ("आप अपने बारे में बताइए और यह काम", ["आप अपने बारे में", "बताइए और यह काम"]),
])
def test_pieces(text, expected):
    assert speech.pieces(text, 20) == expected


def test_google_is_used_when_there_is_a_key(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_TTS_API_KEY", "g-key")
    sent = {}
    def post(url, **kwargs):
        sent.update(kwargs)
        return httpx.Response(200, json={"audioContent": base64.b64encode(b"mp3!").decode()}, request=httpx.Request("POST", url))
    monkeypatch.setattr(speech.httpx, "post", post)
    r = client.post("/speak", json={"text": QUESTION})
    assert (r.status_code, r.headers["content-type"], r.content) == (200, "audio/mpeg", b"mp3!")
    assert sent["headers"] == {"X-Goog-Api-Key": "g-key"}
    assert sent["json"]["voice"] == {"languageCode": "en-IN", "name": "en-IN-Chirp3-HD-Sulafat"}


@pytest.mark.parametrize("status, expected", [(429, 429), (403, 503), (400, 503), (500, 503)])
def test_google_problems(client, monkeypatch, caplog, status, expected):
    monkeypatch.setenv("GOOGLE_TTS_API_KEY", "g-key")
    monkeypatch.setattr(speech.httpx, "post", lambda url, **_: httpx.Response(status, text="secret", request=httpx.Request("POST", url)))
    with caplog.at_level(logging.INFO):
        r = client.post("/speak", json={"text": QUESTION})
    assert r.status_code == expected and "retry-after" in r.headers
    assert not any(word in caplog.text for word in ("team", "g-key", "secret"))


@pytest.mark.parametrize("status", [429, 503])
def test_groq_problems(client, mode, status):
    mode(fail={"speak": {"times": 1, "status": status, "retry_after": 7}})
    r = client.post("/speak", json={"text": QUESTION})
    assert (r.status_code, r.headers["retry-after"]) == (status, "7")
    assert client.post("/speak", json={"text": QUESTION}).status_code == 200


def test_daily_limits(client, monkeypatch):
    asked = groq_with(monkeypatch, wav())
    monkeypatch.setattr(speech, "STUDENT_DAY_LIMIT", 15)
    monkeypatch.setattr(speech, "DAY_LIMIT", 25)
    say = lambda who: client.post("/speak", json={"text": "ten chars."}, headers={"Authorization": f"Bearer test-token-{who}"}).status_code
    assert [say("u1"), say("u1"), say("u2"), say("u3")] == [200, 429, 200, 429]
    assert len(asked) == 2
    monkeypatch.setattr(speech, "_day", None)  # the next day
    assert say("u1") == 200


def test_input(client, anonymous, mode):
    assert anonymous.post("/speak", json={"text": "Hi"}).status_code == 401
    for text in ("", "   ", "a" * 1001):
        assert client.post("/speak", json={"text": text}).status_code == 422
    mode(old="3.1")
    assert client.post("/speak", json={"text": "Hi"}).status_code == 404


def test_the_reason_is_shown_without_the_message(client, anonymous, monkeypatch):
    def refuse(**_):
        response = httpx.Response(400, request=httpx.Request("POST", "http://groq.invalid"))
        raise groq.BadRequestError("secret", response=response, body={"error": {"message": "secret team", "code": "model_terms_required"}})
    monkeypatch.setattr(speech, "client", SimpleNamespace(audio=SimpleNamespace(speech=SimpleNamespace(create=refuse))))
    assert client.post("/speak", json={"text": QUESTION}).status_code == 503
    assert anonymous.get("/").json()["voice"] == {"provider": "groq", "last": "failed: BadRequestError 400 model_terms_required"}
    groq_with(monkeypatch, wav())
    client.post("/speak", json={"text": QUESTION})
    assert anonymous.get("/").json()["voice"]["last"] == "ok"


@pytest.mark.parametrize("text, expected", [
    ("Why C++ (not C#) for R&D?", "Why C plus plus, not C sharp, for R and D?"),
    ("Design a key\u2011value store (e.g., Redis).", "Design a key-value store, for example, Redis."),
    ("You said \u201cI led it\u201d \u2014 how?", "You said I led it, how?"),
    ("What does [warm] mean in CI/CD, 2022 - 2023?", "What does warm mean in CI/CD, 2022 - 2023?"),
    ("Tell me about a time you worked in a team.", "Tell me about a time you worked in a team."),
])
def test_signs_are_said_as_words(text, expected):
    assert speech.spoken(text) == expected


def test_spoken_is_fast_on_repeated_signs():
    start = time.perf_counter()
    for sign in ("(", ")", " ", "(a", "e.g.", "\u2014 "):
        speech.spoken(sign * 1000)
    assert time.perf_counter() - start < 2


def test_choosing_a_voice(client, anonymous, monkeypatch):
    asked = groq_with(monkeypatch, wav())
    assert client.get("/voices").json()["voices"][0] == {"id": "hannah", "name": "Hannah"}
    for voice in ("diana", "en-IN-Chirp3-HD-Kore", ""):
        assert client.post("/speak", json={"text": "Hi there.", "voice": voice}).status_code == 200
    assert [a["voice"] for a in asked] == ["diana", "hannah", "hannah"]
    monkeypatch.setenv("GROQ_TTS_VOICE", "autumn")
    assert [v["id"] for v in client.get("/voices").json()["voices"]] == ["autumn", "hannah", "diana"]
    monkeypatch.setenv("GOOGLE_TTS_API_KEY", "g")
    assert client.get("/voices").json()["voices"][0] == {"id": "en-IN-Chirp3-HD-Sulafat", "name": "Sulafat"}
    assert anonymous.get("/voices").status_code == 401
