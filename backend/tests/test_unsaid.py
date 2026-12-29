"""Feedback must not put events into the student's mouth."""

import time

import pytest

from app import evaluate
from app.unsaid import OUTLINES, OWN_WORDS, TIPS, mark_unsaid
from tests.test_ai import ScriptedLLM, marked, score

QUESTION = "Tell me about a time you worked in a team on a class project or hackathon and how you ensured everyone contributed effectively."
SPOKEN = ("So in our final year project we were four members and we built a crop disease detection app. I divided the work, "
          "I took the model part and gave UI to two members. We had a daily call in the evening, and when one member was not "
          "able to finish I helped him. Finally we presented it and it was working well.")
NO_STORY = ("This experience taught me important initiative. The experience, experience is, uh, describe the situation. My "
            "ownership was good. But, okay, I don't know what is the defined problem. I can't answer these questions.")


def fixed(text, item="result", q_type="behavioral", answer=SPOKEN):
    return evaluate.checked_fix(text, item, q_type, answer, QUESTION)


@pytest.mark.parametrize("text", [  # the first one is from a real scorecard
    "We delivered a functional prototype that achieved an 85% accuracy score and won the hackathon's best implementation award",
    'Add a sentence such as: "We won the best project award."', "Say 'I won an award' at the end.",
    "Our professor gave us the highest grade.", "Close with “I received great feedback from the farmers”."])
def test_a_tip_that_tells_its_own_story_is_replaced(text):
    assert fixed(text) == TIPS["result"]
    assert fixed(text, item="made_up") == fixed(text, item="") == OWN_WORDS


@pytest.mark.parametrize("text", [
    'Say "I divided the work" first, then name the daily call.', 'Say what you did instead of "we".',
    "Say in two sentences what the app did, and add how accurate the model was.", "Give 3 clear steps for how you divided the work.",
    'Replace "we built" with "I built the model part of the crop disease detection app".',
    'Add the outcome: "In the end, [what the judges said]."', "Name the tools you used for the model.", ""])
def test_a_fair_tip_stays_as_it_is(text):
    assert fixed(text) == text


def test_numbers_in_a_tip():
    assert fixed("Mention the 85% accuracy.") == "Mention the [your number] accuracy."
    assert fixed("Mention the four members.") == "Mention the four members."
    technical = "Mention O(1) lookup, a B-tree with 3 levels and a HashMap."
    assert fixed(technical, q_type="technical", answer="I use a hash map") == technical
    assert fixed("Say it made search 40% faster.", q_type="technical") == "Say it made search [your number] faster."
    assert fixed("Say it made search 40% faster.", q_type="technical", answer="search was 40 percent faster") == "Say it made search 40% faster."


def test_every_checklist_item_has_a_tip():
    assert set(TIPS) == {item[0] for rubric in evaluate.RUBRICS.values() for item in rubric}
    for q_type, (needed, _) in OUTLINES.items():
        assert set(needed) < {item[0] for item in evaluate.RUBRICS[q_type]}


def test_sentences_the_student_did_not_say_are_marked():
    improved = ("In my final year project, four of us built a crop disease detection app. I split the work: I took the model, and two "
                "members did the UI. When one member fell behind, I helped him finish. Our professor praised the design and we "
                "received the highest grade. I learned [what you learned]. We presented the app and it worked well.")
    assert mark_unsaid(improved, SPOKEN, QUESTION) == improved.replace(
        "Our professor praised the design and we received the highest grade.",
        "[only if true: Our professor praised the design and we received the highest grade.]")
    assert mark_unsaid("I won the [event] award from senior judges.", SPOKEN) == "[only if true: I won the event award from senior judges.]"


def test_an_answer_in_another_language_is_not_marked_as_unsaid():
    improved = "I built a login page and tested it carefully with real users."
    for answer in ("maine login page banaya aur usko test kiya users ke saath", "मैंने लॉगिन पेज बनाया और उसे टेस्ट किया"):
        assert mark_unsaid(improved, answer) == improved


def test_technical_explanations_are_left_alone():
    said = "I will use a hash map because lookup is O of 1 and in my project I used an index"
    text = "I would choose consistent hashing with virtual nodes. Replication keeps data safe when servers crash. I used an index."
    assert mark_unsaid(text, said, technical=True) == text
    assert mark_unsaid("I shipped it to a paying client.", said, technical=True) == "[only if true: I shipped it to a paying client.]"


def test_an_answer_without_a_story_gets_an_outline(monkeypatch):
    reply = {**marked("behavioral", mark=0, evidence=""), "improved_answer": "I met the professor to clarify goals and received positive feedback.",
             "fixes": [{"item": "situation", "issue": "No example.", "fix": "I met the professor to clarify the goals."}]}
    result = score(monkeypatch, ScriptedLLM(reply), NO_STORY)
    assert result["final_score"] == 0 and result["improved_answer"] == OUTLINES["behavioral"][1]
    assert result["fixes"] == [{"quote": "", "issue": "No example.", "fix": TIPS["situation"]}]


def test_a_misquoted_story_is_not_replaced_by_an_outline(monkeypatch):
    reply = {**marked("behavioral", evidence="something else entirely here"), "improved_answer": "I divided the work."}
    result = score(monkeypatch, ScriptedLLM(reply), SPOKEN)
    assert result["final_score"] == 0 and result["improved_answer"] == "I divided the work."


@pytest.mark.parametrize("text", ["a" * 20_000, "I won. " * 3_000, "[ " * 10_000, "I won a [ " * 2_000, '" ' * 10_000, " " * 20_000, "three clear " * 1_700])
def test_long_repeated_text_is_quick(text):
    start = time.process_time()
    for q_type in ("behavioral", "technical"):
        fixed(text, q_type=q_type)
        mark_unsaid(text, SPOKEN * 60)
        mark_unsaid("I won the best award there.", text)
    assert time.process_time() - start < 3
