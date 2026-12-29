import logging
import re
import threading
import traceback
from contextlib import contextmanager
from typing import Annotated, List, Literal, Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from postgrest.exceptions import APIError
from pydantic import BaseModel, Field, StringConstraints, field_validator

from app.auth import User, current_user
from app.database import user_db
from app.evaluate import evaluate_answer, summarize_session
from app.followup import follow_up
from app.llm_json import AIError
from app.questions import generate_interview
from app.resume import MAX_PDF_BYTES, RESUME_MAX, ReaderBusy, UnreadableResume, read_resume, reading_turn
from app.review import QUOTE_MAX, REASON_MAX, add_review, earlier_review, review
from app.saved import MAX_REDOS, NotPossible, Summary, add_redo, clean_redo, set_summary
from app.speech import speak
from app.speech import state as voice_state
from app.speech import voices
from app.transcribe import MAX_AUDIO_BYTES, UnreadableAudio, audio_extension, transcribe

log = logging.getLogger("mockup.api")

VERSION = "3.4"
app = FastAPI(title="MockUp API", version=VERSION)

SignedIn = Annotated[User, Depends(current_user)]

# ---------------------------------------------------------------------------
# Input
# ---------------------------------------------------------------------------
JD_MAX = 20_000
ANSWER_MAX = 20_000  # about 2 hours of speech
COMPANY_NAME_MAX = 80
ABOUT_MAX = 20_000
SPEAK_MAX = 1000  # a question is far shorter
MAX_QUESTIONS = 20  # upper limit for lists sent back to us; an interview has at most 10

JobDescription = Annotated[str, StringConstraints(max_length=JD_MAX)]
InterviewType = Literal["technical", "behavioral", "mixed"]
Difficulty = Literal["fresher", "mid", "senior"]
CLIENT_ID = r"[A-Za-z0-9_.:-]{1,100}"
QuestionType = Literal["intro", "technical", "behavioral", "closing", "company"]

# What a student sees when a field is missing or not allowed.
FIELD_HELP = {
    "job_description": f"Please paste a job description of up to {JD_MAX:,} characters.",
    "answer": f"This answer is too long. Please keep it under {ANSWER_MAX:,} characters.",
    "count": "Please choose between 3 and 10 questions.",
    "interview_type": "Please choose a technical, behavioral or mixed interview.",
    "difficulty": "Please choose a level: fresher, mid or senior.",
    "resume": f"This resume is too long. Please keep it under {RESUME_MAX:,} characters.",
    "company_name": f"Please keep the company's name under {COMPANY_NAME_MAX} characters.",
    "company_about": f"Please add the company's name, and keep the text of its About page under {ABOUT_MAX:,} characters.",
    "follow_up": f"Your follow-up answer is too long. Please keep it under {ANSWER_MAX:,} characters.",
    "file": "No file was received. Please choose your resume again, or paste its text.",
    "index": "We couldn't find this question in the interview. Please refresh the page.",
    "attempt": "We couldn't find this attempt. Please refresh the page.",
    "result": "Something about this answer isn't right, so it can't be stored with your interview.",
    "item_id": "We couldn't find this checklist item. Please refresh the page.",
    "quote": f"Please pick the sentences of your answer that show this, up to {QUOTE_MAX:,} characters.",
    "reason": f"Please keep your reason under {REASON_MAX} characters.",
    "summary": "Something about this summary isn't right, so it can't be stored with your interview.",
    "text": f"This is too long to read aloud. Please keep it under {SPEAK_MAX:,} characters.",
    "audio": "No recording was received. Please record your answer again.",
}


class QuestionRequest(BaseModel):
    job_description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=JD_MAX)]
    interview_type: InterviewType
    difficulty: Difficulty
    count: int = Field(5, ge=3, le=10)
    resume: Optional[str] = Field(None, max_length=RESUME_MAX)
    company_name: Optional[str] = Field(None, max_length=COMPANY_NAME_MAX)
    company_about: Optional[str] = Field(None, max_length=ABOUT_MAX)

    @field_validator("company_about")
    @classmethod
    def about_needs_a_name(cls, about, info):
        if (about or "").strip() and not (info.data.get("company_name") or "").strip():
            raise ValueError("company_about without company_name")
        return about


class FollowUpAnswer(BaseModel):
    question: str = Field("", max_length=2000)
    answer: str = Field("", max_length=ANSWER_MAX)


class FollowUpRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    answer: str = Field("", max_length=ANSWER_MAX)
    question_type: QuestionType
    difficulty: Difficulty = "fresher"
    skill: str = Field("", max_length=200)
    what_to_look_for: str = Field("", max_length=2000)
    ideal_points: List[str] = Field([], max_length=20)


class SpeakRequest(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=SPEAK_MAX)]
    voice: str = Field("", max_length=100)


class EvaluateRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    answer: str = Field("", max_length=ANSWER_MAX)
    job_description: JobDescription
    difficulty: Difficulty
    interview_type: InterviewType = "behavioral"  # the session type; kept for older clients
    question_type: Optional[QuestionType] = None
    skill: str = Field("", max_length=200)
    what_to_look_for: str = Field("", max_length=2000)
    ideal_points: List[str] = Field([], max_length=20)
    answer_duration: Optional[float] = Field(None, ge=0)
    typed: bool = False
    follow_up: Optional[FollowUpAnswer] = None
    company_name: Optional[str] = Field(None, max_length=COMPANY_NAME_MAX)
    company_about: Optional[str] = Field(None, max_length=ABOUT_MAX)


class SummaryRequest(BaseModel):
    results: List[dict] = Field(max_length=MAX_QUESTIONS)
    role_name: str = Field("this role", max_length=200)
    difficulty: Difficulty = "fresher"


class SaveInterviewRequest(BaseModel):
    role_name: str = Field("Interview Session", max_length=200)
    job_description: JobDescription
    interview_type: InterviewType
    difficulty: Difficulty
    questions: list = Field(max_length=MAX_QUESTIONS)
    results: List[dict] = Field(max_length=MAX_QUESTIONS)
    overall_score: Optional[float] = Field(None, ge=0, le=10)  # None: nothing could be scored

    @field_validator("results")
    @classmethod
    def client_id_is_a_short_string(cls, results):
        value = client_id(results)
        if value is not None and not (isinstance(value, str) and re.fullmatch(CLIENT_ID, value)):
            raise ValueError("invalid client_id")
        return results


QuestionIndex = Annotated[int, Field(ge=0, lt=MAX_QUESTIONS)]


class RedoRequest(BaseModel):
    index: QuestionIndex
    client_id: str = Field(pattern=f"^{CLIENT_ID}$")
    result: dict

    @field_validator("result")
    @classmethod
    def usable_result(cls, result):
        return clean_redo(result)


class ReviewRequest(BaseModel):
    index: QuestionIndex
    attempt: int = Field(0, ge=0, le=MAX_REDOS)
    item_id: str = Field(min_length=1, max_length=100)
    quote: str = Field(min_length=1, max_length=QUOTE_MAX)
    reason: Optional[Annotated[str, StringConstraints(strip_whitespace=True, max_length=REASON_MAX)]] = None


class StoreSummaryRequest(BaseModel):
    summary: Summary


def client_id(results: list):
    """The id the browser gave this interview, so saving it twice can be recognised."""
    session = results[0].get("session") if results else None
    return session.get("client_id") if isinstance(session, dict) else None


# ---------------------------------------------------------------------------
# Errors: always {"detail": "<sentence safe to show a student>"}
# ---------------------------------------------------------------------------
def error(status: int, detail: str, retry_after: int = None) -> JSONResponse:
    headers = {"Retry-After": str(retry_after)} if retry_after else None
    return JSONResponse({"detail": detail}, status_code=status, headers=headers)


@app.exception_handler(AIError)
def on_ai_error(request: Request, e: AIError):
    return error(e.status, e.detail, e.retry_after)


@app.exception_handler(NotPossible)
def on_not_possible(request: Request, e: NotPossible):
    return error(422, str(e))


@app.exception_handler(RequestValidationError)
def on_invalid_input(request: Request, e: RequestValidationError):
    fields = [str(part) for part in e.errors()[0].get("loc", []) if part != "body"]
    log.info("Invalid input for %s: %s", request.url.path, fields)
    name = fields[0] if fields else ""
    return error(422, FIELD_HELP.get(name, "Something in this request wasn't right. Please refresh the page and try again."))


@app.middleware("http")
async def guard(request: Request, call_next):
    """Refuse huge uploads before reading them, and never let a crash out as raw text.
    A crash handled here (instead of by FastAPI) still gets the CORS headers below."""
    size = request.headers.get("content-length", "")
    limit, too_large = (MAX_PDF_BYTES, PDF_TOO_LARGE) if request.url.path == "/resume/read" else (MAX_AUDIO_BYTES, TOO_LARGE)
    if size.isdigit() and int(size) > limit + 1024 * 1024:  # room for the form around the file
        return error(413, too_large)
    try:
        return await call_next(request)
    except Exception as e:
        # Without the error's own text, which can hold what the student wrote.
        log.error("Unexpected error in %s %s: %s\n%s", request.method, request.url.path, type(e).__name__,
                  "".join(traceback.format_tb(e.__traceback__)))
        return error(500, "Something went wrong on our side. Please try again.")


# Added last so it wraps everything above: error responses need CORS headers too.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,  # logins travel in the Authorization header, not in cookies
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Retry-After"],
)

TOO_LARGE = "This recording is too large (20 MB at most). Please record a shorter answer."
PDF_TOO_LARGE = "This file is too large (5 MB at most). Please copy the text of your resume and paste it instead."


def database_error(e: Exception, action: str) -> HTTPException:
    # Not the error's own text: a refused row is quoted in it, answers included.
    log.error("Database error, could not %s: %s, code %s", action, type(e).__name__, getattr(e, "code", None))
    if getattr(e, "code", None) in ("PGRST301", "PGRST303"):  # token expired since we checked it
        return HTTPException(401, "Your login expired. Please log in again.")
    return HTTPException(503, f"We couldn't {action} right now. Please try again in a moment.", {"Retry-After": "10"})


# ---------------------------------------------------------------------------
# Endpoints (contract: docs/API.md)
# ---------------------------------------------------------------------------
@app.get("/")
def root():
    return {"status": "MockUp API is live", "version": VERSION, "voice": voice_state()}


@app.post("/questions/generate")
def questions(req: QuestionRequest, user: SignedIn):
    plan = generate_interview(req.job_description, req.interview_type, req.difficulty, req.count,
                              resume=req.resume or "", company_name=req.company_name or "")
    return {
        "questions": plan["questions"],
        "role_name": plan["role"],
        "tailored": plan["tailored"],
        "jd_profile": {
            "must_have_skills": plan["must_have_skills"],
            "nice_to_have_skills": plan["nice_to_have_skills"],
            "responsibilities": plan["responsibilities"],
        },
    }


@app.post("/resume/read")
def resume_text(user: SignedIn, file: UploadFile = File(...)):
    if file.size > MAX_PDF_BYTES:
        raise HTTPException(413, PDF_TOO_LARGE)
    try:
        with reading_turn():
            return read_resume(file.file.read())
    except UnreadableResume as e:
        raise HTTPException(422, str(e))
    except ReaderBusy:
        raise HTTPException(503, "We can't read files right now. Please try again in a moment, or paste the text of your resume.",
                            {"Retry-After": "10"})


@app.post("/follow-up")
def ask_follow_up(req: FollowUpRequest, user: SignedIn):
    return {"follow_up": follow_up(**req.model_dump())}


@app.get("/voices")
def voice_names(user: SignedIn):
    return {"voices": [{"id": v, "name": v.split("-")[-1].capitalize()} for v in voices()]}


@app.post("/speak")
def speak_question(req: SpeakRequest, user: SignedIn):
    audio, kind = speak(req.text, user.id, req.voice)
    return Response(audio, media_type=kind, headers={"Cache-Control": "no-store"})


@app.post("/transcribe")
def transcribe_answer(user: SignedIn, audio: UploadFile = File(...), terms: str = Form("")):
    extension = audio_extension(audio.content_type, audio.filename)
    if not extension:
        raise HTTPException(422, "This kind of recording isn't supported. Please try another browser, or type your answer.")
    data = audio.file.read(MAX_AUDIO_BYTES + 1)
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(413, TOO_LARGE)
    if not data:
        raise HTTPException(422, "The recording was empty. Please check your microphone and record again.")
    try:
        return transcribe(data, extension, terms)
    except UnreadableAudio:
        raise HTTPException(422, "We couldn't read this recording. Please record again, or type your answer.")


@app.post("/evaluate")
def evaluate(req: EvaluateRequest, user: SignedIn):
    q_type = req.question_type or req.interview_type
    if q_type == "mixed":
        q_type = "behavioral"
    return evaluate_answer(
        question=req.question,
        answer=req.answer,
        jd=req.job_description,
        difficulty=req.difficulty,
        question_type=q_type,
        skill=req.skill,
        what_to_look_for=req.what_to_look_for,
        ideal_points=req.ideal_points,
        answer_duration=None if req.answer_duration is None else round(req.answer_duration),
        typed=req.typed,
        follow_up=req.follow_up.model_dump() if req.follow_up else None,
        company_name=req.company_name or "",
        company_about=req.company_about or "",
    )


@app.post("/evaluate/summary")
def evaluate_summary(req: SummaryRequest, user: SignedIn):
    return summarize_session(req.results, req.role_name, req.difficulty)


def saved_interview_id(db, user_id: str, wanted: str) -> Optional[str]:
    """Id of the interview this student already saved with this client_id, or None."""
    try:
        found = (db.table("interviews").select("id").eq("user_id", user_id)
                 .eq("results->0->session->>client_id", wanted).limit(1).execute().data)
    except APIError as e:
        # 42..., 22... and PGRST1...: this column cannot be searched. Saving twice is better than not at all.
        if not str(e.code).startswith(("42", "22", "PGRST1")):
            raise
        log.warning("Could not look for an earlier save: code %s", e.code)
        return None
    return str(found[0]["id"]) if found else None


@app.post("/interview/save")
def save_interview(req: SaveInterviewRequest, user: SignedIn):
    try:
        with user_db(user.token) as db:
            wanted = client_id(req.results)
            earlier = saved_interview_id(db, user.id, wanted) if wanted else None
            if earlier:
                return {"success": True, "id": earlier}
            saved = db.table("interviews").insert({"user_id": user.id, **req.model_dump()}).execute()
        return {"success": True, "id": str(saved.data[0]["id"])}
    except Exception as e:
        raise database_error(e, "save your interview")


@app.get("/interview/history/{user_id}")
def get_history(user_id: str, user: SignedIn):
    if user.id != user_id:
        raise HTTPException(403, "You can only view your own interviews.")
    try:
        with user_db(user.token) as db:
            found = db.table("interviews").select("*").eq("user_id", user.id).order("created_at", desc=True).execute()
        return {"history": found.data}
    except Exception as e:
        raise database_error(e, "load your interviews")


def own_interview(user: User, interview_id: str) -> dict:
    """The student's own interview. 404 when there is none with this id, or it is someone else's."""
    try:
        with user_db(user.token) as db:
            found = db.table("interviews").select("*").eq("id", interview_id).eq("user_id", user.id).execute().data
    except APIError as e:
        if e.code not in ("22P02", "22003"):  # the id is not a valid one for this table
            raise database_error(e, "load this interview")
        found = []
    except Exception as e:
        raise database_error(e, "load this interview")
    if not found:
        raise HTTPException(404, "We couldn't find this interview.")
    return found[0]


@app.get("/interview/{interview_id}")
def get_interview(interview_id: str, user: SignedIn):
    return {"interview": own_interview(user, interview_id)}


# ---------------------------------------------------------------------------
# Changing a saved interview
# ---------------------------------------------------------------------------
# All results are in one column, so a change means: load the row, change one part, store the column.
# Two changes at the same moment have to wait for each other, or the second would undo the first.
# These locks only work inside one process. That is how Render runs the app now; with more
# processes or servers, two changes at the very same moment could lose one of them.
change_locks = [threading.Lock() for _ in range(64)]  # an interview always gets the same one
CHANGE_WAIT = 10  # seconds


@contextmanager
def change_turn(interview_id: str):
    lock = change_locks[hash(interview_id.lower()) % len(change_locks)]
    if not lock.acquire(timeout=CHANGE_WAIT):  # the database hangs: do not hold up more requests
        raise HTTPException(503, "We couldn't store this right now. Please try again in a moment.", {"Retry-After": "10"})
    try:
        yield
    finally:
        lock.release()


def store_change(user: User, interview_id, columns: dict) -> bool:
    """False when the database has no rule that allows it, see sql/interviews_update.sql."""
    try:
        with user_db(user.token) as db:
            changed = db.table("interviews").update(columns).eq("id", interview_id).eq("user_id", user.id).execute().data
    except Exception as e:
        if getattr(e, "code", None) != "42501":  # 42501: not allowed to update this table at all
            raise database_error(e, "store this")
        changed = []
    if not changed:
        log.warning("The database did not allow a change to an interview")
    return bool(changed)


def change_interview(user: User, interview_id: str, change) -> dict:
    """change(row) gives (the columns to store or None, the reply). Never call the AI in here: others are waiting."""
    with change_turn(interview_id):
        row = own_interview(user, interview_id)
        columns, reply = change(row)
        return {"saved": store_change(user, row["id"], columns) if columns else True, **reply}


@app.post("/interview/{interview_id}/redo")
def save_redo(interview_id: str, req: RedoRequest, user: SignedIn):
    reply = change_interview(user, interview_id, lambda row: add_redo(row, req.index, req.client_id, req.result))
    if not reply["saved"]:
        reply["redos"].pop()  # only what is really stored
    return reply


@app.post("/interview/{interview_id}/review")
def review_mark(interview_id: str, req: ReviewRequest, user: SignedIn):
    row = own_interview(user, interview_id)
    earlier = earlier_review(row, req.index, req.attempt, req.item_id)
    if earlier:
        return {"saved": True, **earlier}
    new = review(row, req.index, req.attempt, req.item_id, req.quote, req.reason or "")
    # The AI took a while, so this loads the row again and changes only the one mark.
    return change_interview(user, interview_id, lambda fresh: add_review(fresh, req.index, req.attempt, new))


@app.put("/interview/{interview_id}/summary")
def store_summary(interview_id: str, req: StoreSummaryRequest, user: SignedIn):
    return change_interview(user, interview_id, lambda row: set_summary(row, req.summary.model_dump()))
