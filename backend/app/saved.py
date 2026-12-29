"""Changing one part of a saved interview: a redone answer, a mark or the summary.

These functions only change the row in memory and check what comes from the browser.
Loading and storing it is done in main.py.
"""

import json
import math
import re
from datetime import datetime, timezone
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.evaluate import RUBRICS, SUMMARY_TEXT_MAX, dicts, score_from_marks

MAX_REDOS = 3
RESULT_MAX = 100_000  # characters of a stored result as JSON; a full answer with its feedback is far below this
QUESTION_GONE = "We couldn't find this question in the interview. Please refresh the page."


class NotPossible(ValueError):
    """The change cannot be made. The text is a sentence for the student."""


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------------------
# What the browser may store
# ---------------------------------------------------------------------------
class RubricItem(BaseModel):
    id: str = Field(max_length=100)
    label: str = Field(max_length=200)
    weight: float = Field(gt=0, le=100)
    mark: Literal[0, 1, 2]


class RedoResult(BaseModel):
    """The parts of a result that the app counts on. Other fields are kept as they are."""
    model_config = ConfigDict(strict=True)

    status: Literal["answered", "not_answered"]
    question_type: Literal[tuple(RUBRICS)]
    question: str = Field(min_length=1, max_length=2000)
    answer: str = Field(max_length=20_000)
    final_score: float = Field(ge=0, le=10)
    rubric: List[RubricItem] = Field(max_length=20)
    strengths: List[dict] = Field([], max_length=10)
    fixes: List[dict] = Field([], max_length=10)
    where_you_are: str = ""
    next_step: str = ""
    improved_answer: str = ""
    delivery: Optional[Dict] = None

    @model_validator(mode="after")
    def a_blank_answer_is_0(self):
        if self.status == "not_answered" and self.final_score:
            raise ValueError("not answered, but scored")
        return self


def clean_redo(result: dict) -> dict:
    """The result without the parts that only the server adds, and with the score its marks give.
    ValueError when it is not a usable result."""
    result = {k: v for k, v in result.items() if k not in ("redos", "reviews", "session")}
    checked = RedoResult.model_validate(result)
    scale = [r[:3] for r in RUBRICS[checked.question_type]]
    if checked.status == "not_answered":
        result["final_score"] = result["answer_quality"] = 0.0
    elif sorted((i.id, i.weight) for i in checked.rubric) == sorted((r[0], r[2]) for r in scale):
        # Another checklist comes from an older version of the app, so its score is kept.
        result["final_score"] = result["answer_quality"] = score_from_marks(scale, {i.id: i.mark for i in checked.rubric})
    if len(json.dumps(result, ensure_ascii=False, allow_nan=False)) > RESULT_MAX:
        raise ValueError("too large")
    return result


class FocusArea(BaseModel):
    area: str = Field("", max_length=SUMMARY_TEXT_MAX)
    why: str = Field("", max_length=SUMMARY_TEXT_MAX)
    how: str = Field("", max_length=SUMMARY_TEXT_MAX)


class Summary(BaseModel):
    headline: str = Field(min_length=1, max_length=SUMMARY_TEXT_MAX)
    strengths: List[str] = Field([], max_length=10)
    focus: List[FocusArea] = Field([], max_length=10)
    next_session: str = Field("", max_length=SUMMARY_TEXT_MAX)

    @model_validator(mode="after")
    def strengths_are_sentences(self):
        if any(len(s) > SUMMARY_TEXT_MAX for s in self.strengths):
            raise ValueError("too long")
        return self


# ---------------------------------------------------------------------------
# Changes. Each gives (the columns to store, or None when nothing changes; the reply)
# ---------------------------------------------------------------------------
def result_at(row: dict, index: int) -> dict:
    results = row.get("results")
    result = results[index] if isinstance(results, list) and index < len(results) else None
    if not isinstance(result, dict):
        raise NotPossible(QUESTION_GONE)
    return result


def redos_of(result: dict) -> list:
    """The stored list as it is: `attempt` counts by the place in it."""
    return result["redos"] if isinstance(result.get("redos"), list) else []


def add_redo(row: dict, index: int, client_id: str, redo: dict):
    result = result_at(row, index)
    redos = redos_of(result)
    if any(r.get("client_id") == client_id for r in dicts(redos)):
        return None, {"redos": redos}  # stored before, but the reply got lost
    if len(redos) >= MAX_REDOS:
        raise NotPossible(f"You have redone this question {MAX_REDOS} times, which is the most we store. Try the next question.")
    result["redos"] = [*redos, {**redo, "client_id": client_id, "created_at": now()}]
    return {"results": row["results"]}, {"redos": result["redos"]}


def set_summary(row: dict, summary: dict):
    first = result_at(row, 0)
    session = first.get("session") if isinstance(first.get("session"), dict) else {}
    first["session"] = {**session, "summary": summary}
    return {"results": row["results"]}, {}


def _number(score) -> float:
    """A score as a number, also when an older row has it as text. 0 when it is none, as in the browser."""
    if isinstance(score, str) and re.fullmatch(r"\s*\d+(\.\d+)?\s*", score):
        return float(score)
    return score if isinstance(score, (int, float)) and math.isfinite(score) else 0


def average_score(results: list):
    """The same as averageScore in frontend/src/lib/levels.js, also in how it rounds."""
    scored = [r for r in dicts(results) if r.get("status") != "not_scored"]
    if not scored:
        return None
    total = sum(_number(r.get("final_score")) for r in scored)
    return math.floor(total / len(scored) * 10 + 0.5) / 10
