"""Answer evaluation.

How a score is made:
1. Blank or near-blank answers score 0 and are marked "not_answered".
   The LLM is not called, so it cannot invent feedback.
2. Each question type has a fixed rubric: a checklist of items, each with a
   written description of "missing", "partial" and "present".
3. The LLM marks every item 0/1/2 and must quote the student's own words as
   evidence. The quote is checked against the transcript; a mark whose quote
   is not really in the answer is lowered by one step.
4. The score (0-10) is computed in Python from the marks and item weights.
   Delivery (pace, filler words, length) is reported separately and does NOT
   change the score.
"""

import json
import os
import re

from dotenv import load_dotenv
from langchain_groq import ChatGroq

load_dotenv()

# Groq retired llama-3.3-70b-versatile for free/developer accounts on 16 Aug 2026.
# openai/gpt-oss-120b is Groq's recommended replacement. Override with GROQ_EVAL_MODEL.
llm = ChatGroq(
    api_key=os.getenv("GROQ_API_KEY"),
    model_name=os.getenv("GROQ_EVAL_MODEL", "openai/gpt-oss-120b"),
    reasoning_effort=os.getenv("GROQ_EVAL_REASONING_EFFORT", "medium"),
    temperature=0,
    model_kwargs={"include_reasoning": False},
)

MIN_WORDS = 8
NO_ANSWER_TEXTS = {"", "no answer provided", "no answer", "skip", "skipped", "pass"}

# ---------------------------------------------------------------------------
# Rubrics: (id, label, weight, missing, partial, present)
# ---------------------------------------------------------------------------
RUBRICS = {
    "behavioral": [
        ("answers_question", "Answers the question", 3,
         "Off-topic, or talks in general terms without an example.",
         "Gives an example that is only loosely connected to what was asked.",
         "Gives one real example that directly answers what was asked."),
        ("situation", "Sets up the situation", 2,
         "No context: we don't know where, when or what the problem was.",
         "Some context, but vague (\"in a project\", \"once\").",
         "Clear context: which project/course/internship, what the goal or problem was."),
        ("own_actions", "Your own actions", 3,
         "No actions described, or only \"we did it\".",
         "Actions are vague (\"I worked hard\", \"I researched\") or mostly \"we\".",
         "Specific steps the candidate personally took (I did X, then Y), with tools or methods named."),
        ("result", "Result", 2,
         "No outcome mentioned.",
         "Outcome mentioned but vague (\"it went well\").",
         "Clear outcome, ideally with a number, grade, time saved, or feedback received."),
        ("specifics", "Specific details", 2,
         "All generic statements (\"communication is important\").",
         "A few details but key ones missing (names, numbers, timeframes).",
         "Concrete details: project names, tools, numbers, timeframes."),
        ("reflection", "What you learned", 1,
         "No reflection.",
         "A generic lesson (\"I learned teamwork\").",
         "A specific lesson or what they would do differently next time."),
    ],
    "technical": [
        ("answers_question", "Answers the question", 3,
         "Doesn't address what was asked.",
         "Addresses part of the question or drifts to a different topic.",
         "Directly and fully answers what was asked."),
        ("correctness", "Technically correct", 3,
         "Contains a major technical error, or no real technical content.",
         "Mostly correct, with a small error or an important gap.",
         "Everything stated is technically correct."),
        ("reasoning", "Explains how and why", 2,
         "Only names terms or gives a definition with no explanation.",
         "Some explanation of how it works or why, but shallow.",
         "Explains how it works and why this approach, step by step."),
        ("tradeoffs_example", "Trade-offs or a real example", 2,
         "No alternatives, edge cases or examples.",
         "Mentions an alternative or example briefly.",
         "Discusses trade-offs/edge cases, or ties it to a concrete example from their own projects."),
        ("clarity", "Clear structure", 1,
         "Hard to follow, jumps around.",
         "Understandable but unstructured.",
         "Well-organised: states the answer, then explains, then sums up."),
    ],
    "intro": [
        ("relevant_background", "Relevant background", 3,
         "Background not mentioned, or unrelated to the role.",
         "Mentions background but not what's relevant to this role.",
         "Highlights education/projects/experience that match this role."),
        ("highlight", "A concrete highlight", 3,
         "No specific achievement or project.",
         "Names a project or achievement without details.",
         "One or two specific achievements with details (what they built, result)."),
        ("role_fit", "Why this role", 2,
         "No link to this role or company.",
         "Generic interest (\"I like this field\").",
         "Clearly connects their skills/goals to this specific role."),
        ("structure", "Focused and structured", 1,
         "Rambling life story.",
         "Somewhat focused but long or out of order.",
         "Short and structured: present, past, why this role."),
    ],
    "closing": [
        ("asked_questions", "Asked a real question", 3,
         "Asked no questions (\"No, I'm good\").",
         "Asked a question, but a generic one (\"What's the culture like?\").",
         "Asked at least one thoughtful, genuine question."),
        ("role_specific", "About the role or team", 2,
         "Only about salary/leave, or nothing.",
         "Loosely related to the role.",
         "Shows they read the JD: asks about the team's work, tools, success in the role, or growth."),
        ("engagement", "Shows interest", 1,
         "Sounds disinterested.",
         "Neutral.",
         "Shows genuine enthusiasm for the role."),
    ],
}

TYPE_TIMING = {  # (min seconds, max seconds) for a well-sized spoken answer
    "behavioral": (60, 150),
    "technical": (45, 180),
    "intro": (45, 120),
    "closing": (10, 90),
}

LEVEL_EXPECTATIONS = {
    "fresher": (
        "The candidate is a student/fresher. College projects, internships, hackathons, coursework, "
        "clubs and personal projects count as FULL evidence; never mark down for lacking job "
        "experience. Expect fundamentals, not production-scale depth."
    ),
    "mid": "The candidate has 2-5 years of experience. Expect real work examples and practical trade-offs.",
    "senior": "The candidate is senior. Expect ownership, system-level thinking, and leadership.",
}

CORE_FILLERS = re.compile(r"\b(um+|uh+|uhm+|erm+|hmm+|you know|i mean)\b", re.IGNORECASE)
SOFT_FILLERS = re.compile(r"\b(basically|literally|actually|like|so yeah)\b", re.IGNORECASE)


def _normalize(text: str) -> str:
    text = text.lower().replace("’", "'")
    text = re.sub(r"[^a-z0-9%' ]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def quote_in_answer(quote: str, answer: str) -> bool:
    """True if the quote (allowing small transcription differences) is in the answer."""
    q, a = _normalize(quote), _normalize(answer)
    if not q:
        return False
    if q in a:
        return True
    q_tokens = q.split()
    if len(q_tokens) < 3:
        return False
    a_tokens = set(a.split())
    overlap = sum(1 for t in q_tokens if t in a_tokens) / len(q_tokens)
    return overlap >= 0.85


def delivery_stats(answer: str, duration_sec, q_type: str, typed: bool) -> dict:
    words = len(answer.split())
    core = [m.group(0).lower() for m in CORE_FILLERS.finditer(answer)]
    soft_counts = {}
    for m in SOFT_FILLERS.finditer(answer):
        w = m.group(0).lower()
        soft_counts[w] = soft_counts.get(w, 0) + 1
    # "like"/"actually" are normal words; only count repeats beyond 2 as fillers.
    soft_excess = {w: c - 2 for w, c in soft_counts.items() if c > 2}
    filler_words = {}
    for w in core:
        filler_words[w] = filler_words.get(w, 0) + 1
    for w, c in soft_excess.items():
        filler_words[w] = filler_words.get(w, 0) + c
    filler_count = sum(filler_words.values())

    tips = []
    wpm = None
    if not typed and duration_sec and duration_sec >= 5 and words:
        wpm = round(words / (duration_sec / 60))
        if wpm < 100:
            tips.append(f"You spoke at about {wpm} words per minute, which is on the slow side. Aim for 120-160.")
        elif wpm > 175:
            tips.append(f"You spoke at about {wpm} words per minute. Slow down a little (120-160) so key points land.")
        lo, hi = TYPE_TIMING.get(q_type, (45, 150))
        if duration_sec < lo:
            tips.append(f"Your answer took {duration_sec}s. For this kind of question, {lo}-{hi}s gives room for an example and a result.")
        elif duration_sec > hi:
            tips.append(f"Your answer took {duration_sec}s. Try to finish within {hi}s: lead with the main point.")
    if words and filler_count:
        per_100 = filler_count / words * 100
        if per_100 >= 3:
            top = ", ".join(f'"{w}" x{c}' for w, c in sorted(filler_words.items(), key=lambda x: -x[1])[:3])
            tips.append(f"Filler words: {top}. Pausing silently for a second sounds more confident than filling the gap.")
    return {
        "words": words,
        "duration_sec": None if typed else duration_sec,
        "wpm": wpm,
        "filler_count": filler_count,
        "filler_words": filler_words,
        "typed": typed,
        "tips": tips,
    }


def _rubric_text(rubric) -> str:
    lines = []
    for item_id, label, weight, missing, partial, present in rubric:
        lines.append(
            f'- "{item_id}" ({label}, weight {weight})\n'
            f"    0 missing: {missing}\n    1 partial: {partial}\n    2 present: {present}"
        )
    return "\n".join(lines)


def _parse_json(text: str):
    text = text.strip().replace("```json", "").replace("```", "").strip()
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if match:
        text = match.group()
    return json.loads(text)


def _invoke_json(prompt: str):
    last = None
    for _ in range(2):
        try:
            return _parse_json(llm.invoke(prompt).content)
        except Exception as e:
            last = e
            print(f"Evaluation LLM attempt failed: {e}")
    raise last


def score_from_marks(rubric, marks: dict) -> float:
    total_weight = sum(r[2] for r in rubric)
    earned = sum(r[2] * marks.get(r[0], 0) / 2 for r in rubric)
    return round(earned / total_weight * 10, 1)


def not_answered_result(q_type: str, skill: str, delivery: dict) -> dict:
    rubric = RUBRICS[q_type]
    return {
        "status": "not_answered",
        "question_type": q_type,
        "skill": skill,
        "final_score": 0.0,
        "answer_quality": 0.0,
        "rubric": [
            {"id": r[0], "label": r[1], "weight": r[2], "mark": 0, "status": "missing",
             "evidence": "", "note": "", "verified": False}
            for r in rubric
        ],
        "strengths": [],
        "fixes": [],
        "where_you_are": "This question wasn't answered, so it scores 0.",
        "next_step": "Even a short, honest attempt earns credit. If you're stuck, say which example you'd use and walk through what you did, step by step.",
        "improved_answer": "",
        "delivery": delivery,
    }


def evaluate_answer(
    question: str,
    answer: str,
    jd: str,
    difficulty: str,
    question_type: str,
    skill: str = "",
    what_to_look_for: str = "",
    ideal_points: list = None,
    answer_duration: int = None,
    typed: bool = False,
):
    q_type = question_type if question_type in RUBRICS else "behavioral"
    answer = (answer or "").strip()
    delivery = delivery_stats(answer, answer_duration, q_type, typed)

    if _normalize(answer) in NO_ANSWER_TEXTS or len(answer.split()) < MIN_WORDS:
        return not_answered_result(q_type, skill, delivery)

    rubric = RUBRICS[q_type]
    prompt = f"""You are an experienced, fair interviewer coaching a candidate after a mock interview.
Grade ONE answer against a fixed rubric. Be strict about evidence and kind in tone.

ROLE CONTEXT (job description, shortened):
\"\"\"{jd[:2500]}\"\"\"

CANDIDATE LEVEL: {difficulty}. {LEVEL_EXPECTATIONS.get(difficulty, LEVEL_EXPECTATIONS['fresher'])}

QUESTION ({q_type}, tests: {skill or 'general'}):
{question}
What a strong answer shows: {what_to_look_for or 'n/a'}
Points a strong answer might include: {ideal_points or []}

CANDIDATE'S ANSWER (speech-to-text transcript; ignore small transcription errors):
\"\"\"{answer}\"\"\"

RUBRIC. Mark each item 0 (missing), 1 (partial) or 2 (present):
{_rubric_text(rubric)}

EVIDENCE RULES:
- For every mark of 1 or 2, "evidence" MUST be an exact quote copied from the candidate's answer (5-25 words). No quote = mark 0.
- Never give credit for keywords alone; a buzzword without explanation is "missing".
- Judge only what the candidate actually said. Do not assume things they did not say.
- Write "note" first (why you chose the mark, max 20 words), then "evidence", then "mark".

FEEDBACK RULES (this is for a student who wants to improve):
- "strengths": 0-2 items. Only real strengths, each with an exact quote. Empty list if there are none.
- "fixes": the 2 changes that would raise this answer's score the most, most important first.
  "quote" = the exact words from the answer the fix is about, or "" if it's about something missing.
  "issue" = what's wrong in plain words. "fix" = exactly what to say instead, specific to THEIR story/topic (not generic advice like "use STAR").
- "where_you_are": 1-2 sentences, plain and encouraging, on how this answer would land with a real interviewer.
- "next_step": one concrete thing to do next time they answer a question like this.
- "improved_answer": rewrite THEIR answer in first person, under 150 words, keeping their example and facts.
  Do NOT invent facts: where a detail is missing, write a placeholder in square brackets, e.g. [your result, like "cut load time from 4s to 1s"].
  For technical questions, correct any technical errors.

Return ONLY valid JSON:
{{
  "items": {{
    {", ".join(f'"{r[0]}": {{"note": "", "evidence": "", "mark": 0}}' for r in rubric)}
  }},
  "strengths": [{{"quote": "", "why": ""}}],
  "fixes": [{{"quote": "", "issue": "", "fix": ""}}],
  "where_you_are": "",
  "next_step": "",
  "improved_answer": ""
}}"""

    data = _invoke_json(prompt)
    items = data.get("items") or {}

    marks = {}
    rubric_out = []
    for item_id, label, weight, *_ in rubric:
        raw = items.get(item_id) or {}
        try:
            mark = int(raw.get("mark", 0))
        except (TypeError, ValueError):
            mark = 0
        mark = max(0, min(2, mark))
        evidence = str(raw.get("evidence") or "").strip()
        verified = bool(evidence) and quote_in_answer(evidence, answer)
        if mark > 0 and not verified:
            mark -= 1  # credit must be backed by the candidate's own words
            if not evidence:
                mark = 0
        marks[item_id] = mark
        rubric_out.append({
            "id": item_id,
            "label": label,
            "weight": weight,
            "mark": mark,
            "status": ["missing", "partial", "present"][mark],
            "evidence": evidence if verified else "",
            "note": str(raw.get("note") or ""),
            "verified": verified,
        })

    score = score_from_marks(rubric, marks)

    strengths = [
        {"quote": str(s.get("quote") or ""), "why": str(s.get("why") or "")}
        for s in (data.get("strengths") or [])
        if isinstance(s, dict) and s.get("quote") and quote_in_answer(str(s["quote"]), answer)
    ][:2]
    fixes = []
    for f in (data.get("fixes") or [])[:2]:
        if not isinstance(f, dict):
            continue
        quote = str(f.get("quote") or "")
        if quote and not quote_in_answer(quote, answer):
            quote = ""
        fixes.append({"quote": quote, "issue": str(f.get("issue") or ""), "fix": str(f.get("fix") or "")})

    return {
        "status": "answered",
        "question_type": q_type,
        "skill": skill,
        "final_score": score,
        "answer_quality": score,
        "rubric": rubric_out,
        "strengths": strengths,
        "fixes": fixes,
        "where_you_are": str(data.get("where_you_are") or ""),
        "next_step": str(data.get("next_step") or ""),
        "improved_answer": str(data.get("improved_answer") or ""),
        "delivery": delivery,
    }


def summarize_session(results: list, role: str, difficulty: str) -> dict:
    """Session-level coaching: top strengths, top things to work on, next step."""
    answered = [r for r in results if r.get("status") == "answered"]
    skipped = len(results) - len(answered)
    if not answered:
        return {
            "headline": "No questions were answered in this session, so there's nothing to score yet.",
            "strengths": [],
            "focus": [{
                "area": "Getting an answer started",
                "why": "Every question was left blank. A short attempt always scores higher than silence.",
                "how": "Next time, pick one project you know well and use it for most answers: what it was, what you did, what happened.",
            }],
            "next_session": "Try a 3-question practice session and answer every question, even briefly.",
        }

    # Rubric items that were weak most often across answered questions.
    weak = {}
    for r in answered:
        for item in r.get("rubric", []):
            if item["mark"] < 2:
                weak[item["label"]] = weak.get(item["label"], 0) + (2 - item["mark"])
    weak_sorted = sorted(weak.items(), key=lambda x: -x[1])[:4]

    compact = [
        {
            "question": r.get("question", "")[:200],
            "type": r.get("question_type"),
            "skill": r.get("skill"),
            "score": r.get("final_score"),
            "rubric": {i["label"]: i["status"] for i in r.get("rubric", [])},
            "fixes": [f.get("issue") for f in r.get("fixes", [])],
            "strengths": [s.get("why") for s in r.get("strengths", [])],
        }
        for r in answered
    ]
    prompt = f"""You are an interview coach writing a short end-of-session summary for a {difficulty} candidate
practising for the role "{role}". {skipped} question(s) were skipped.

Per-question results:
{json.dumps(compact, ensure_ascii=False)}

Rubric areas that were weakest most often: {weak_sorted}

Write in plain, encouraging language. Be specific to these answers; no generic advice.
Return ONLY valid JSON:
{{
  "headline": "one sentence on how this interview would go today",
  "strengths": ["up to 2 strengths seen across answers, each one sentence, specific"],
  "focus": [{{"area": "short name", "why": "what happened in their answers", "how": "a concrete way to practise it"}}],
  "next_session": "one sentence: what to practise in the next session"
}}
"focus" must have exactly 2 items (or 1 if only one real problem)."""
    try:
        data = _invoke_json(prompt)
        return {
            "headline": str(data.get("headline") or ""),
            "strengths": [str(s) for s in (data.get("strengths") or [])][:2],
            "focus": [
                {"area": str(f.get("area") or ""), "why": str(f.get("why") or ""), "how": str(f.get("how") or "")}
                for f in (data.get("focus") or []) if isinstance(f, dict)
            ][:2],
            "next_session": str(data.get("next_session") or ""),
        }
    except Exception as e:
        print(f"Summary failed: {e}")
        return {
            "headline": "",
            "strengths": [],
            "focus": [{"area": label, "why": "This rubric area was weak in several answers.", "how": ""} for label, _ in weak_sorted[:2]],
            "next_session": "",
        }
