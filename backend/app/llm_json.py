"""Call a Groq chat model and get JSON back, robustly.

Tries Groq's JSON mode first (response_format=json_object, supported on all
Groq models), then falls back to a plain call and extracts the JSON object.
Failures are logged by type, status and length only: a reply, and also the text of
a Groq error, can hold the student's resume or answer.
Every failure leaves this module as an AIError, which the API turns into a
429 or 503 with a sentence that is safe to show a student.
"""

import json
import logging
import math
import re

import groq
import httpx

log = logging.getLogger("mockup.ai")

DEFAULT_RETRY_AFTER = {429: 60, 503: 10}


class AIError(Exception):
    """The AI service could not do its job. status is 429 (limit reached) or 503."""

    def __init__(self, status: int = 503, retry_after: int = None):
        self.status = status
        self.retry_after = retry_after or DEFAULT_RETRY_AFTER[status]
        super().__init__(f"AI error {status}, retry after {self.retry_after}s")

    @property
    def detail(self) -> str:
        if self.status == 429:
            minutes = math.ceil(self.retry_after / 60)
            wait = "a minute" if minutes <= 1 else f"{minutes} minutes" if minutes < 90 else "a few hours"
            return f"Our AI has reached its limit for now. Please try again in about {wait}."
        return "Our AI service isn't responding right now. Please try again in a moment."


def to_ai_error(e: Exception) -> AIError:
    """Translate any exception from an AI call, keeping the provider's Retry-After."""
    if isinstance(e, AIError):
        return e
    status = 429 if isinstance(e, groq.RateLimitError) else 503
    retry_after = None
    if isinstance(e, groq.APIStatusError):
        try:
            retry_after = max(1, math.ceil(float(e.response.headers.get("retry-after"))))
        except (TypeError, ValueError, OverflowError):
            pass
    return AIError(status, retry_after)


def parse_json(text: str) -> dict:
    text = (text or "").strip().replace("```json", "").replace("```", "").strip()
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if match:
        text = match.group()
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError("expected a JSON object")
    return data


def invoke_json(llm, prompt: str, attempts: int = 3, label: str = "LLM", check=None) -> dict:
    """check(data) may raise an exception when the JSON is not usable, to try again.

    Only an unusable reply is worth a second call. When Groq is down or its limit is
    reached, the browser decides when to try again: retrying here too would multiply.
    """
    last = None
    json_llm = llm.bind(response_format={"type": "json_object"})
    for i in range(attempts):
        model = json_llm if i < attempts - 1 else llm  # last try without JSON mode
        raw = ""
        try:
            raw = model.invoke(prompt).content
            data = parse_json(raw)
            if check:
                check(data)
            return data
        except Exception as e:
            last = e
            log.warning("%s attempt %d failed: %s, status %s, prompt %d and reply %d characters", label, i + 1,
                        type(e).__name__, getattr(e, "status_code", None), len(prompt), len(raw or ""))
            # Groq reports a reply that was not valid JSON as a 400.
            if isinstance(e, (groq.APIError, httpx.HTTPError)) and getattr(e, "status_code", None) != 400:
                break
    raise to_ai_error(last) from last
