"""Keeps events that the student never told out of the feedback.

The AI is asked not to invent anything, but it wrote "won the best implementation award" into a tip and
"received positive feedback" into an improved answer. Numbers and names are checked in evaluate.py. Here
whole claims are checked: sentences in the student's voice, compared with the words the student really said.
"""

import re

from app.words import words

# Words that say nothing about what happened. They are also how English is recognised.
COMMON = set("""a about after all also am an and any are as at be became because been before being both but by can come could
did do does doing done during each end every everything few finally first for from gave get give go going got had has have having he her here
him his how i id if ill im in into is it its itself ive just last later let lot made make making many me more most much my
myself next no not now of off on one only or other our out over own per really same she so some something such than that
the their them then there these they thing things this those through to together too took under until up us use used
using very was way we well went were weve what when where which while who whole why will with within without work worked working
would yes you your""".split())
FIRST_PERSON = re.compile(r"\b(?:I|we|my|our|me|us|myself|I['’]\w+|we['’]\w+)\b", re.IGNORECASE)
TO_THE_STUDENT = re.compile(r"\byou(?:r|rs|rself)?\b", re.IGNORECASE)
A_PLAN = re.compile(r"\b(?:would|could|will|can|might|may|should)\b|['’](?:d|ll)\b", re.IGNORECASE)  # "I would use a hash map" tells no event
QUOTED = re.compile(r"[\"“]([^\"“”]+)[\"”]")
BRACKETS = re.compile(r"\[[^\]]*\]")
SENTENCES = re.compile(r"(?<=[.!?])\s+(?![^\[]*\])")  # not inside [brackets]
MIN_QUOTED_WORDS = 4  # shorter ones, such as "we", are words the tip is about
MIN_CLAIM_WORDS = 3
MOSTLY_UNSAID = 0.65
ENGLISH_SHARE = 0.25

ONLY_IF_TRUE = "only if true: "
OWN_WORDS = "Say it in your own words, and only what really happened."
# What to say about a checklist item when the AI's own tip told a story the student did not.
TIPS = {
    "answers_question": "Start with one sentence that answers exactly what was asked, then give your example.",
    "situation": "Say which project, course or internship it was, and what the problem was.",
    "own_actions": "Say what you did yourself, step by step, and what you used for it.",
    "result": "End with what came out of it: a number, a grade, or what people said.",
    "specifics": "Add the real details: names of tools, numbers and how long it took.",
    "reflection": "End with one thing you learned, or would do differently next time.",
    "correctness": "Check this point again, and say only what you are sure of.",
    "reasoning": "Explain how it works, and why you would choose it.",
    "tradeoffs_example": "Name one alternative and say when it would be better, or tie it to your own project.",
    "clarity": "Give the answer first, then explain it, then stop.",
    "relevant_background": "Name the courses, projects or experience that fit this role.",
    "highlight": "Pick one project and say what you built and what came out of it.",
    "role_fit": "Say why you want this role at this company, and link it to something you have done.",
    "structure": "Keep it to three parts: where you are now, what you have done, and why this role.",
    "asked_questions": "Ask one question you really want answered.",
    "role_specific": "Ask about something in the job description, such as the team's work or tools.",
    "engagement": "Say what interests you about the role, then ask your question.",
    "company_facts": "Name one product, customer or recent project of the company.",
    "own_link": "Connect one thing about the company to a project, skill or goal of yours.",
}
# With nothing of their own in the answer, any "improved answer" would be somebody else's story.
OUTLINES = {
    "behavioral": (("situation", "own_actions"),
                   "In [project, course or internship], the problem was [what was unclear or went wrong]. I decided to "
                   "[what you did first]. Then I [your next step, with the tool or method you used]. In the end, "
                   "[what came out of it]. I learned [one specific thing]."),
    "intro": (("relevant_background", "highlight"),
              "I am [what you study or do now]. In [project or internship], I built [what you made] with [tools], and "
              "[what came out of it]. I want this role because [your real reason], and it fits [a skill or project of yours]."),
    "company": (("company_facts", "own_link"),
                "I know that you [a product, service or customer of the company]. That interests me because [your real "
                "reason]. In [project or course], I [something you did that fits], and I would like to [what you want to do there]."),
}


def _key(word: str) -> str:
    return word[:5]  # "index" and "indexed", "optimise" and "optimising"


def _content(text: str) -> list:
    return [w.key for w in words(text) if w.key not in COMMON and len(w.key) > 1]


def _known(said: str) -> set:
    return {_key(k) for k in _content(said)}


def _unsaid(text: str, known: set) -> tuple:
    """(content words, how many of them the student did not say). What is in [brackets] is not claimed."""
    claimed = _content(BRACKETS.sub(" ", text))
    return len(claimed), sum(_key(k) not in known for k in claimed)


def _is_english(text: str) -> bool:
    every = [w.key for w in words(text)]
    return bool(every) and sum(k in COMMON for k in every) >= ENGLISH_SHARE * len(every)


def _tells_a_story(fix: str, said: str) -> bool:
    """True when a tip puts something into the student's mouth that they did not say."""
    samples = [q for q in QUOTED.findall(fix) if len(words(q)) >= MIN_QUOTED_WORDS]
    rest = QUOTED.sub(" ", fix)
    samples += [s for s in SENTENCES.split(rest) if FIRST_PERSON.search(s) and not TO_THE_STUDENT.search(s)]
    known = _known(said)
    return any(_unsaid(s, known)[1] for s in samples)


def safe_tip(fix: str, item_id: str, said: str) -> str:
    """The AI's tip, or a fixed one for the same checklist item when it tells a story of its own."""
    return TIPS.get(item_id, OWN_WORDS) if _tells_a_story(fix, said) else fix


def mark_unsaid(improved: str, answer: str, known: str = "", technical: bool = False) -> str:
    """Puts sentences about the student that they mostly did not say in [only if true: ...].

    An answer in another language than the improved one shares no words with it, so it is left as it is."""
    if not _is_english(answer):
        return improved
    said = _known(f"{answer} {known}")

    def check(sentence: str) -> str:
        if not FIRST_PERSON.search(BRACKETS.sub(" ", sentence)) or technical and A_PLAN.search(sentence):
            return sentence
        claimed, unsaid = _unsaid(sentence, said)
        if claimed < MIN_CLAIM_WORDS or unsaid < MOSTLY_UNSAID * claimed:
            return sentence
        return f"[{ONLY_IF_TRUE}{re.sub(r'[][]', '', sentence)}]"

    return " ".join(check(s) for s in SENTENCES.split(improved.strip()) if s)


def outline(q_type: str, marks: dict) -> str:
    """A fill-in outline when the AI itself found nothing of the student's own in the answer, else ""."""
    needed, text = OUTLINES.get(q_type, ((), ""))
    return text if needed and not any(marks.get(i) for i in needed) else ""
