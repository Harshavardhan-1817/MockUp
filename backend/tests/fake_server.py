"""The real MockUp API with only the outside services faked. No keys or network needed.

    python backend/tests/fake_server.py [--port 8000]

Faked: Supabase (login + `interviews` table, in memory), the Groq chat model and
Groq Whisper. Everything else (routes, validation, scoring, error mapping) is the
real app. The fakes mimic plausible AI output; they say nothing about real AI quality.

Logging in
    Send `Authorization: Bearer test-token-<uid>`; the user id is then <uid>.
    Any other token is an expired login (401). To test an expiry in the middle of a
    session, POST {"expired": ["u1"]}; [] logs the user back in.
    User "u1" starts with 3 past interviews (the oldest has the OLD shape: old
    fields, no results[0].session).

Test switches: POST /__test__/mode with any of these keys (GET shows the state).
Only /__test__/* is added here; it does not exist in the real app.
    {"reset": true}                 back to the start: seed data, no failures or delays
    {"delay": {"evaluate": 5}}      wait N seconds before answering
    {"fail": {"evaluate": 2}}       the next 2 calls fail with 503
    {"fail": {"evaluate": {"times": 1, "status": 429, "retry_after": 7}}}
    {"transcript": "text"}          text of the next recording; "" = silence
    {"transcript": ["first", ""]}   ... of the next recordings, in order
  Names for delay and fail: generate, transcribe, evaluate, summary, save,
  history, interview.
  status can be 503 (default) or 429. Notes:
    - generate with 503 answers 200 with general questions (tailored=false), as in
      the real app; 429 is passed on.
    - save, history and interview always fail with 503 (a database problem).
    - One failure = one request, whatever the app does internally.

The same switches at startup, through env vars:
    FAKE_DELAY_EVALUATE=5   FAKE_FAIL_SAVE=1   FAKE_FAIL_EVALUATE=2:429:7
    (times[:status[:retry_after]])   FAKE_TRANSCRIPT="text of the first recording"
"""

import argparse
import asyncio
import contextvars
import copy
import json
import os
import random
import re
import sys
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

# Dummy settings, set before the app is imported. They win over a local .env.
os.environ.update({
    "SUPABASE_URL": "http://fake-supabase.invalid",
    "SUPABASE_KEY": "fake.fake.fake",
    "GROQ_API_KEY": "fake",
    "LANGSMITH_TRACING": "false",
    "LANGCHAIN_TRACING_V2": "false",
})
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import groq  # noqa: E402
import httpx  # noqa: E402
from postgrest.exceptions import APIError  # noqa: E402

import app.auth as auth_module  # noqa: E402
import app.evaluate as evaluate_module  # noqa: E402
import app.questions as questions_module  # noqa: E402
import app.transcribe as transcribe_module  # noqa: E402
import main as main_module  # noqa: E402

app = main_module.app

DEFAULT_TRANSCRIPT = (
    "Um, so in my final year project I built a web app that helps students find study groups. "
    "I wrote the backend in Python with FastAPI and I designed the database in PostgreSQL. "
    "The main problem was that search was slow, so I added an index on the course column, uh, "
    "because most queries filtered on it. After that the search time went from 3 seconds to "
    "under 200 milliseconds and about 40 students used it."
)

# ---------------------------------------------------------------------------
# Switches
# ---------------------------------------------------------------------------
NAMES = ("generate", "transcribe", "evaluate", "summary", "save", "history", "interview")
lock = threading.Lock()
mode = {}
# The failure planned for the request being handled (status, retry_after), or None.
planned_failure = contextvars.ContextVar("planned_failure", default=None)


def _failure(value) -> dict:
    value = value if isinstance(value, dict) else {"times": value}
    return {
        "times": int(value.get("times", 1)),
        "status": int(value.get("status", 503)),
        "retry_after": value.get("retry_after"),
    }


def set_mode(changes: dict) -> dict:
    with lock:
        if changes.get("reset") or not mode:
            mode.update(delay={}, fail={}, transcripts=[], expired=[])
            interviews[:] = seed_interviews()
        for name in [*changes.get("delay", {}), *changes.get("fail", {})]:
            if name not in NAMES:
                raise ValueError(f"unknown name {name!r}, use one of {NAMES}")
        mode["delay"].update({k: float(v) for k, v in changes.get("delay", {}).items()})
        mode["fail"].update({k: _failure(v) for k, v in changes.get("fail", {}).items()})
        if "transcript" in changes:
            t = changes["transcript"]
            mode["transcripts"] = list(t) if isinstance(t, list) else [t]
        if "expired" in changes:
            mode["expired"] = list(changes["expired"])
            auth_module.clear_token_cache()
        return copy.deepcopy(mode)


def mode_from_env() -> dict:
    changes = {"reset": True, "delay": {}, "fail": {}}
    for name in NAMES:
        if os.getenv(f"FAKE_DELAY_{name.upper()}"):
            changes["delay"][name] = os.environ[f"FAKE_DELAY_{name.upper()}"]
        if os.getenv(f"FAKE_FAIL_{name.upper()}"):
            parts = os.environ[f"FAKE_FAIL_{name.upper()}"].split(":")
            changes["fail"][name] = dict(zip(("times", "status", "retry_after"), parts))
    if "FAKE_TRANSCRIPT" in os.environ:
        changes["transcript"] = os.environ["FAKE_TRANSCRIPT"]
    return changes


def endpoint_name(path: str):
    fixed = {"/questions/generate": "generate", "/transcribe": "transcribe", "/evaluate": "evaluate",
             "/evaluate/summary": "summary", "/interview/save": "save"}
    if path.startswith("/interview/history/"):
        return "history"
    return fixed.get(path) or ("interview" if path.startswith("/interview/") else None)


class SwitchMiddleware:
    """Applies the delay and picks the planned failure for one request."""

    def __init__(self, inner):
        self.inner = inner

    async def __call__(self, scope, receive, send):
        name = endpoint_name(scope["path"]) if scope["type"] == "http" and scope["method"] != "OPTIONS" else None
        if name:
            with lock:
                delay = mode["delay"].get(name, 0)
                plan = mode["fail"].get(name)
                failing = bool(plan and plan["times"] > 0)
                if failing:
                    plan["times"] -= 1
            planned_failure.set((plan["status"], plan["retry_after"]) if failing else None)
            if delay:
                await asyncio.sleep(delay)
        await self.inner(scope, receive, send)


def fail_if_planned():
    plan = planned_failure.get()
    if not plan:
        return
    status, retry_after = plan
    headers = {"retry-after": str(retry_after)} if retry_after is not None else {}
    response = httpx.Response(status, headers=headers, request=httpx.Request("POST", "http://fake-groq.invalid"))
    error = groq.RateLimitError if status == 429 else groq.InternalServerError
    raise error("SECRET provider text that must never reach a student", response=response, body=None)


@app.post("/__test__/mode")
def post_mode(changes: dict):
    try:
        return set_mode(changes)
    except (ValueError, TypeError) as e:
        return main_module.JSONResponse({"detail": f"Bad test switch: {e}"}, status_code=422)


@app.get("/__test__/mode")
def get_mode():
    return {**mode, "saved_interviews": len(interviews)}


# ---------------------------------------------------------------------------
# Fake Supabase
# ---------------------------------------------------------------------------
interviews = []  # rows of the table


class FakeAuth:
    def get_user(self, token):
        match = re.fullmatch(r"test-token-(.+)", token or "")
        if not match or match.group(1) in mode["expired"]:
            raise auth_module.AuthApiError("invalid JWT", 401, "bad_jwt")
        return SimpleNamespace(user=SimpleNamespace(id=match.group(1)))


def column_value(row: dict, column: str):
    """A column, or a value inside a JSON column: results->0->session->>client_id"""
    value = row
    for key in re.split(r"->>?", column):
        if isinstance(value, list):
            value = value[int(key)] if int(key) < len(value) else None
        else:
            value = value.get(key) if isinstance(value, dict) else None
    return value


class FakeQuery:
    """select/insert/eq/order/limit/single row reads on one in-memory table, as one signed-in user."""

    def __init__(self, rows, user_id):
        self.rows, self.user_id = rows, user_id
        self.filters, self.new_rows, self.sort, self.max_rows = [], None, None, None

    def select(self, *_):
        return self

    def insert(self, rows):
        self.new_rows = rows if isinstance(rows, list) else [rows]
        return self

    def eq(self, column, value):
        self.filters.append((column, value))
        return self

    def order(self, column, desc=False):
        self.sort = (column, desc)
        return self

    def limit(self, n):
        self.max_rows = n
        return self

    def execute(self):
        if planned_failure.get():
            raise APIError({"message": "SECRET database text", "code": "57014"})
        if self.new_rows is not None:
            added = []
            for row in self.new_rows:
                if row.get("user_id") != self.user_id:  # same as the row-level security rule
                    raise APIError({"message": "violates row-level security policy", "code": "42501"})
                row = json.loads(json.dumps(row))
                added.append({"id": str(uuid.uuid4()), "created_at": datetime.now(timezone.utc).isoformat(), **row})
            with lock:
                self.rows.extend(added)
            return SimpleNamespace(data=copy.deepcopy(added))
        found = [r for r in self.rows if r["user_id"] == self.user_id
                 and all(str(column_value(r, c)) == str(v) for c, v in self.filters)]
        if self.sort:
            found.sort(key=lambda r: r[self.sort[0]], reverse=self.sort[1])
        return SimpleNamespace(data=copy.deepcopy(found[:self.max_rows]))


@contextmanager
def fake_user_db(token):
    user_id = token.removeprefix("test-token-")
    yield SimpleNamespace(table=lambda name: FakeQuery(interviews, user_id))


# ---------------------------------------------------------------------------
# Fake chat model
# ---------------------------------------------------------------------------
SKILLS = ["Python", "Java", "JavaScript", "TypeScript", "React", "Node.js", "SQL", "PostgreSQL", "MongoDB",
          "FastAPI", "Django", "Spring Boot", "AWS", "Docker", "Kubernetes", "Git", "REST APIs", "Machine Learning",
          "Pandas", "Excel", "Power BI", "Tableau", "Figma", "Testing", "Data Structures", "Linux", "C++"]
SOFT_SKILLS = ["Teamwork", "Ownership", "Communication", "Learning fast", "Handling feedback", "Prioritisation"]
TEMPLATES = {
    "intro": ["Tell me about yourself and what draws you to this {role} role.",
              "Walk me through your background and how it connects to this {role} position."],
    "technical": ["How would you use {skill} to build a feature that has to stay fast as more people use it?",
                  "Suppose something built with {skill} suddenly breaks in production. How would you find the cause?",
                  "Explain how {skill} works to a new teammate, using something you built as the example.",
                  "When would you not choose {skill} for a project, and what would you use instead?"],
    "behavioral": ["Tell me about a time {skill} made the difference in a project, internship or course.",
                   "Describe a situation that tested your {skill}. What did you do?",
                   "Tell me about a time you struggled with {skill}. What changed afterwards?"],
    "closing": ["Before we finish, what would you like to ask us about the {role} role or the team?",
                "Do you have any questions for us about the team or the work?"],
}


def _between(text: str, start: str, end: str) -> str:
    match = re.search(re.escape(start) + r"(.*?)" + re.escape(end), text, re.DOTALL)
    return match.group(1) if match else ""


def fake_questions(prompt: str) -> dict:
    jd = _between(prompt, 'JOB DESCRIPTION:\n"""', '"""')
    slots = re.findall(r"^\d+\. type=(\w+):", prompt, re.MULTILINE)
    skills = [s for s in SKILLS if re.search(rf"(?<!\w){re.escape(s)}(?!\w)", jd, re.IGNORECASE)] or ["Problem solving"]
    role = re.search(r"\b((?:[A-Z][\w+]*\s){0,2}(?:Developer|Engineer|Analyst|Designer|Manager|Intern|Scientist))\b", jd)
    role = role.group(1).strip() if role else "Software Developer"
    lines = [line.strip(" -*") for line in jd.splitlines() if line.strip()]
    pools = {"technical": random.sample(skills, len(skills)), "behavioral": random.sample(SOFT_SKILLS, len(SOFT_SKILLS))}
    templates = {k: random.sample(v, len(v)) for k, v in TEMPLATES.items()}
    used = {}
    questions = []
    for slot in slots:
        i = used.get(slot, 0)
        used[slot] = i + 1
        pool = pools.get(slot, ["Background" if slot == "intro" else "Curiosity"])
        skill = pool[i % len(pool)]
        reason = next((line for line in lines if skill.lower() in line.lower()), lines[0] if lines else "")
        questions.append({
            "type": slot, "skill": skill, "jd_reason": reason[:160],
            "question": templates[slot][i % len(templates[slot])].format(
                role=role, skill=skill if slot == "technical" else skill.lower()),
            "what_to_look_for": f"A specific example that shows real understanding of {skill}.",
            "ideal_answer_points": [f"Names a real situation involving {skill}", "Explains their own steps and why",
                                    "Gives a clear result, ideally with a number"],
        })
    return {"role": role, "must_have_skills": skills[:8], "nice_to_have_skills": ["Clear writing"],
            "responsibilities": [line[:80] for line in lines[1:4]], "questions": questions}


# rubric item -> what in a sentence earns credit
SIGNALS = {
    "situation": r"\b(project|internship|course|college|team|hackathon|year)\b",
    "own_actions": r"\bI (built|wrote|added|designed|made|fixed|tested|created|used|led|learned|talked|set)\b",
    "result": r"\d|\b(result|finally|after that|improved|reduced|finished|delivered)\b",
    "specifics": r"\d|\b(" + "|".join(re.escape(s) for s in SKILLS[:18]) + r")\b",
    "reflection": r"\b(learned|learnt|next time|realised|realized)\b",
    "reasoning": r"\b(because|so that|which means|therefore|since)\b",
    "tradeoffs_example": r"\b(instead|however|project|example|but)\b",
    "highlight": r"\b(built|won|led|designed|created)\b",
    "role_fit": r"\b(role|company|team|excited|interested)\b",
    "asked_questions": r"\?|\b(what|how|which|who|when)\b",
    "role_specific": r"\b(team|project|role|work|success|grow|tools|stack)\b",
    "engagement": r"\b(excited|interested|curious|love|enjoy|team)\b",
}


def _quote(sentence: str) -> str:
    return " ".join(sentence.split()[:22])


def fake_evaluation(prompt: str) -> dict:
    answer = re.search(r"CANDIDATE'S ANSWER.*?\"\"\"(.*?)\"\"\"", prompt, re.DOTALL).group(1)
    rubric = re.findall(r'^- "(\w+)" \((.+?), weight', prompt, re.MULTILINE)
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", answer) if s.strip()] or [answer]
    long_enough = len(answer.split()) >= 40
    items = {}
    for item_id, label in rubric:
        hits = [s for s in sentences if item_id in SIGNALS and re.search(SIGNALS[item_id], s, re.IGNORECASE)]
        if item_id in SIGNALS:
            mark = 0 if not hits else 2 if (long_enough or item_id == "asked_questions") else 1
        else:  # answers_question, correctness, clarity...
            hits, mark = [max(sentences, key=len)], 2 if long_enough else 1
        items[item_id] = {
            "note": f"{label}: " + ["not in the answer.", "there, but brief.", "clear and specific."][mark],
            "evidence": _quote(hits[0]) if mark else "", "mark": mark,
        }
    strong = [(k, v) for k, v in items.items() if v["mark"] == 2]
    weak = [(label, items[item_id]) for item_id, label in rubric if items[item_id]["mark"] < 2]
    return {
        "items": items,
        "strengths": [{"quote": v["evidence"], "why": f"This gives the interviewer something concrete ({k.replace('_', ' ')})."}
                      for k, v in strong[:2]],
        "fixes": [{"quote": v["evidence"], "issue": f"{label} is {'thin' if v['mark'] else 'missing'}.",
                   "fix": f"Add one sentence that covers it: {label.lower()}, using a detail from this same example."}
                  for label, v in weak[:2]],
        "where_you_are": ("This would hold an interviewer's attention." if long_enough
                          else "The idea is there, but an interviewer would want more detail."),
        "next_step": "Say the result first, then explain how you got there.",
        "improved_answer": " ".join(re.sub(r"\b(um+|uh+),?\s*", "", s, flags=re.IGNORECASE) for s in sentences[:4])
                           + " The result was [your result, with a number].",
    }


def fake_summary(prompt: str) -> dict:
    results = json.loads(_between(prompt, "Per-question results:\n", "\n\nRubric areas"))
    scores = [r["score"] or 0 for r in results]
    best = max(results, key=lambda r: r["score"] or 0)
    weak = {}
    for r in results:
        for label, status in r["rubric"].items():
            weak[label] = weak.get(label, 0) + {"missing": 2, "partial": 1}.get(status, 0)
    focus = sorted((k for k in weak if weak[k]), key=lambda k: -weak[k])[:2] or ["Longer answers"]
    average = sum(scores) / len(scores)
    return {
        "headline": f"You answered {len(results)} question(s) and "
                    + ("would leave a good impression today." if average >= 7 else "are close; a few habits would lift every answer."),
        "strengths": [f"Your answer on {best['skill'] or best['type']} was your strongest."],
        "focus": [{"area": label, "why": f"{label} was thin or missing in your answers.",
                   "how": f"Take one answer from today and add a sentence that covers: {label.lower()}."} for label in focus],
        "next_session": f"Practise 3 questions and check each answer for: {focus[0].lower()}.",
    }


class FakeLLM:
    def bind(self, **_):
        return self

    def invoke(self, prompt):
        fail_if_planned()
        if "Grade ONE answer" in prompt:
            data = fake_evaluation(prompt)
        elif "end-of-session summary" in prompt:
            data = fake_summary(prompt)
        else:
            data = fake_questions(prompt)
        return SimpleNamespace(content=json.dumps(data, ensure_ascii=False))


# ---------------------------------------------------------------------------
# Fake Whisper
# ---------------------------------------------------------------------------
def fake_transcription(**_):
    fail_if_planned()
    with lock:
        text = mode["transcripts"].pop(0) if mode["transcripts"] else DEFAULT_TRANSCRIPT
    if not text:  # what real Whisper does with silence; the app has to drop it
        return SimpleNamespace(text=" Thank you.", duration=6.0,
                               segments=[{"text": " Thank you.", "no_speech_prob": 0.9, "avg_logprob": -1.1}])
    segments = [{"text": f" {s}", "no_speech_prob": 0.01, "avg_logprob": -0.2} for s in re.split(r"(?<=[.!?])\s+", text)]
    return SimpleNamespace(text=text, duration=round(len(text.split()) / 2.3, 2), segments=segments)


# ---------------------------------------------------------------------------
# Seed data
# ---------------------------------------------------------------------------
JD = ("Junior Python Developer\nBuild REST APIs in Python and FastAPI\n"
      "Write SQL queries for PostgreSQL\nWork with a small team and use Git every day")


def _past_result(question, q_type, skill, answer):
    result = evaluate_module.evaluate_answer(question, answer, JD, "fresher", q_type, skill, answer_duration=35)
    return {**result, "question": question, "answer": answer}


def seed_interviews() -> list:
    now = datetime.now(timezone.utc)
    short = "I made a small website in college with Python and it was working fine for everyone in the class."
    rows = []
    for days_ago, answers in ((2, [DEFAULT_TRANSCRIPT, DEFAULT_TRANSCRIPT, ""]), (9, [short, DEFAULT_TRANSCRIPT, short])):
        asked = [("Tell me about yourself and why this role interests you.", "intro", "Background"),
                 ("How would you make a slow SQL query faster?", "technical", "SQL"),
                 ("Tell me about a time you had to learn something quickly.", "behavioral", "Learning fast")]
        results = [_past_result(*q, a) for q, a in zip(asked, answers)]
        results[0]["session"] = {
            "summary": evaluate_module.summarize_session(results, "Junior Python Developer", "fresher"),
            "must_have_skills": ["Python", "FastAPI", "SQL", "Git"],
        }
        rows.append({
            "id": str(uuid.uuid4()), "user_id": "u1", "role_name": "Junior Python Developer", "job_description": JD,
            "interview_type": "mixed", "difficulty": "fresher",
            "questions": [{"question": q, "type": t, "skill": s, "jd_reason": "", "what_to_look_for": "",
                           "ideal_answer_points": []} for q, t, s in asked],
            "results": results, "overall_score": round(sum(r["final_score"] for r in results) / len(results), 1),
            "created_at": (now - timedelta(days=days_ago)).isoformat(),
        })
    # The first version of the app saved plain-text questions and different result fields.
    rows.append({
        "id": str(uuid.uuid4()), "user_id": "u1", "role_name": "Data Analyst", "job_description": "Data Analyst intern. Excel, SQL.",
        "interview_type": "behavioral", "difficulty": "fresher",
        "questions": ["Tell me about a time you worked with data.", "How do you handle deadlines?"],
        "results": [
            {"question": "Tell me about a time you worked with data.", "answer": "I cleaned survey data in Excel for a class project.",
             "final_score": 5.5, "answer_quality": 6.0, "eye_contact": 7.0, "voice_confidence": 5.0,
             "feedback": "Good start, add a result.", "strengths": ["Relevant example"], "improvements": ["Add numbers"]},
            {"question": "How do you handle deadlines?", "answer": "I make a list and do the most urgent thing first.",
             "final_score": 4.0, "answer_quality": 4.0, "eye_contact": 6.0, "voice_confidence": 5.0,
             "feedback": "Give a real example.", "strengths": [], "improvements": ["Use one example"]},
        ],
        "overall_score": 4.8, "created_at": (now - timedelta(days=60)).isoformat(),
    })
    return rows


REAL_LLMS = (evaluate_module.llm, questions_module.llm)  # kept so tests can check their settings
auth_module.supabase = SimpleNamespace(auth=FakeAuth())
main_module.user_db = fake_user_db
evaluate_module.llm = questions_module.llm = FakeLLM()
transcribe_module.client = SimpleNamespace(
    audio=SimpleNamespace(transcriptions=SimpleNamespace(create=fake_transcription)))
app.add_middleware(SwitchMiddleware)
set_mode(mode_from_env())


if __name__ == "__main__":
    import uvicorn

    parser = argparse.ArgumentParser(description="MockUp API with fake outside services")
    parser.add_argument("--port", type=int, default=8000)
    uvicorn.run(app, host="127.0.0.1", port=parser.parse_args().port)
