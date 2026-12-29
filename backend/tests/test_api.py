import pytest

from app import speech
from fake_server import DEFAULT_TRANSCRIPT, JD, interviews

GENERATE = {"job_description": JD, "interview_type": "mixed", "difficulty": "fresher", "count": 6}
EVALUATE = {"question": "Tell me about a project.", "answer": DEFAULT_TRANSCRIPT, "job_description": JD,
            "difficulty": "fresher", "interview_type": "mixed", "question_type": "behavioral"}
SUMMARY = {"results": [{"status": "not_answered"}], "role_name": "Dev", "difficulty": "fresher"}
SAVE = {"role_name": "Dev", "job_description": JD, "interview_type": "mixed", "difficulty": "fresher",
        "questions": [{"question": "Q"}], "results": [{"final_score": 5, "answer": "A"}], "overall_score": 5}
AUDIO = {"audio": ("a.webm", b"sound", "audio/webm;codecs=opus")}


def post_audio(client, data=b"sound", content_type="audio/webm;codecs=opus", name="a.webm", **form):
    return client.post("/transcribe", files={"audio": (name, data, content_type)}, data=form)


def test_root_is_public(anonymous):
    assert anonymous.get("/").json() == {"status": "MockUp API is live", "version": "3.4",
                                         "voice": {"provider": "groq", "last": speech._last}}


@pytest.mark.parametrize("method,url,kwargs", [
    ("post", "/questions/generate", {"json": GENERATE}),
    ("post", "/questions/generate", {"json": {}}),  # login is checked before the input
    ("post", "/transcribe", {"files": AUDIO}),
    ("post", "/evaluate", {"json": EVALUATE}),
    ("post", "/evaluate/summary", {"json": SUMMARY}),
    ("post", "/interview/save", {"json": SAVE}),
    ("get", "/interview/history/u1", {}),
    ("get", "/interview/some-id", {}),
    ("post", "/interview/some-id/redo", {"json": {}}),
    ("post", "/interview/some-id/review", {"json": {}}),
    ("put", "/interview/some-id/summary", {"json": {}}),
])
def test_everything_else_needs_a_login(anonymous, method, url, kwargs):
    for headers in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": "Basic test-token-u1"}):
        res = anonymous.request(method, url, headers=headers, **kwargs)
        assert res.status_code == 401
        assert isinstance(res.json()["detail"], str)


def test_old_auth_endpoints_are_gone(client):
    assert client.post("/auth/signin", json={}).status_code == 404


# --- questions ---------------------------------------------------------------

def test_generate(client):
    body = client.post("/questions/generate", json=GENERATE).json()
    assert [q["type"] for q in body["questions"]] == ["intro", "technical", "behavioral", "technical", "behavioral", "closing"]
    assert body["tailored"] is True
    assert "Python" in body["jd_profile"]["must_have_skills"]


def test_generate_falls_back_to_general_questions_but_not_on_a_rate_limit(client, mode):
    mode(fail={"generate": 1})
    body = client.post("/questions/generate", json=GENERATE).json()
    assert body["tailored"] is False and len(body["questions"]) == 6
    mode(fail={"generate": {"status": 429}})
    assert client.post("/questions/generate", json=GENERATE).status_code == 429


@pytest.mark.parametrize("url,body,change", [
    ("/questions/generate", GENERATE, {"count": 2}),
    ("/questions/generate", GENERATE, {"count": 11}),
    ("/questions/generate", GENERATE, {"job_description": "   "}),
    ("/questions/generate", GENERATE, {"job_description": "x" * 20_001}),
    ("/questions/generate", GENERATE, {"difficulty": "expert"}),
    ("/questions/generate", GENERATE, {"interview_type": "other"}),
    ("/evaluate", EVALUATE, {"answer": "x" * 20_001}),
    ("/evaluate", EVALUATE, {"question_type": "other"}),
    ("/evaluate/summary", SUMMARY, {"results": "text"}),
    ("/interview/save", SAVE, {"overall_score": 11}),
])
def test_bad_input_gets_one_readable_sentence(client, url, body, change):
    res = client.post(url, json={**body, **change})
    assert res.status_code == 422
    assert isinstance(res.json()["detail"], str) and res.json()["detail"].startswith(("Please", "Something", "This"))


# --- evaluate and summary ----------------------------------------------------

def test_evaluate(client):
    body = client.post("/evaluate", json={**EVALUATE, "answer_duration": 33.4}).json()
    assert body["status"] == "answered" and body["final_score"] > 5
    assert body["delivery"]["duration_sec"] == 33 and body["delivery"]["filler_count"] == 2
    assert all(item["verified"] for item in body["rubric"] if item["mark"])


def test_session_type_is_used_when_question_type_is_missing(client):
    body = {k: v for k, v in EVALUATE.items() if k != "question_type"}
    assert client.post("/evaluate", json=body).json()["question_type"] == "behavioral"


@pytest.mark.parametrize("url,body,name", [("/evaluate", EVALUATE, "evaluate"),
                                          ("/evaluate/summary", None, "summary"),
                                          ("/transcribe", None, "transcribe")])
def test_ai_errors(client, mode, url, body, name):
    if name == "summary":
        body = {"results": [client.post("/evaluate", json=EVALUATE).json()]}
    kwargs = {"files": AUDIO} if name == "transcribe" else {"json": body}

    def call():
        return client.post(url, headers={"Origin": "https://mockup.vercel.app"}, **kwargs)

    mode(fail={name: {"status": 429, "retry_after": "7.2"}})
    limited = call()
    assert (limited.status_code, limited.headers["retry-after"]) == (429, "8")
    mode(fail={name: {"status": 429}})
    assert call().headers["retry-after"] == "60"
    mode(fail={name: 1})
    down = call()
    assert down.status_code == 503 and int(down.headers["retry-after"]) > 0
    for res in (limited, down):
        assert "SECRET" not in res.text
        assert res.headers["access-control-allow-origin"] == "*"
        assert "Retry-After" in res.headers["access-control-expose-headers"]
        assert "access-control-allow-credentials" not in res.headers
    assert call().status_code == 200


def test_summary_of_incomplete_results(client):
    odd = {"status": "answered", "question": None, "rubric": [{"label": "Result", "mark": None, "status": None}]}
    assert client.post("/evaluate/summary", json={"results": [odd]}).status_code == 200


def test_a_crash_is_hidden_and_keeps_cors_headers(client, monkeypatch, caplog):
    written = "SEC" + "RET"  # the log shows lines of code, so not in one piece here

    def crash(*_, **__):
        raise RuntimeError(written)

    monkeypatch.setattr("main.evaluate_answer", crash)
    res = client.post("/evaluate", json=EVALUATE, headers={"Origin": "http://localhost:5173"})
    assert res.status_code == 500 and "SECRET" not in res.text
    assert res.headers["access-control-allow-origin"] == "*"
    assert "RuntimeError" in caplog.text and "in crash" in caplog.text and "SECRET" not in caplog.text  # where, not what


# --- transcribe --------------------------------------------------------------

def test_transcribe(client, mode):
    body = post_audio(client, terms="React, SQL").json()
    assert body["text"] == DEFAULT_TRANSCRIPT and body["duration"] > 20
    mode(transcript="")
    assert post_audio(client).json()["text"] == ""


@pytest.mark.parametrize("content_type,name,status", [
    ("audio/mp4", "a", 200), ("audio/ogg; codecs=opus", "a", 200), ("AUDIO/WAV", "a", 200),
    ("application/octet-stream", "a.m4a", 200), ("application/octet-stream", "a.exe", 422), ("text/plain", "a.webm", 422),
])
def test_recording_types(client, content_type, name, status):
    assert post_audio(client, content_type=content_type, name=name).status_code == status


def test_recording_size(client, monkeypatch):
    empty = post_audio(client, data=b"")
    assert empty.status_code == 422 and "empty" in empty.json()["detail"]
    assert post_audio(client, data=b"x" * (20 * 1024 * 1024)).status_code == 200
    assert post_audio(client, data=b"x" * (20 * 1024 * 1024 + 1)).status_code == 413
    assert post_audio(client, data=b"x" * (22 * 1024 * 1024)).status_code == 413  # refused before it is read
    missing = client.post("/transcribe", data={"terms": "SQL"})
    assert missing.status_code == 422 and "No recording" in missing.json()["detail"]


# --- interviews --------------------------------------------------------------

def test_save_and_read_back(client):
    saved = client.post("/interview/save", json=SAVE).json()
    assert saved["success"] is True and set(saved) == {"success", "id"}
    interview = client.get(f"/interview/{saved['id']}").json()["interview"]
    assert interview["results"] == SAVE["results"] and interview["user_id"] == "u1"
    history = client.get("/interview/history/u1").json()["history"]
    assert len(history) == 4 and history[0]["id"] == saved["id"]
    assert [h["created_at"] for h in history] == sorted((h["created_at"] for h in history), reverse=True)


def with_client_id(client_id):
    return {**SAVE, "results": [{"final_score": 5, "answer": "A", "session": {"client_id": client_id}}]}


def test_saving_again_adds_nothing(client, anonymous):
    before = len(interviews)
    first = client.post("/interview/save", json=with_client_id("abc-1")).json()
    assert client.post("/interview/save", json=with_client_id("abc-1")).json() == first
    assert client.post("/interview/save", json=with_client_id("abc-2")).json()["id"] != first["id"]
    other = anonymous.post("/interview/save", headers={"Authorization": "Bearer test-token-u2"}, json=with_client_id("abc-1"))
    assert other.json()["id"] != first["id"]
    assert len(interviews) == before + 3


@pytest.mark.parametrize("results", [[], [{"session": None}], [{"session": {}}], [{"session": {"client_id": None}}]])
def test_saving_without_a_client_id(client, results):
    ids = {client.post("/interview/save", json={**SAVE, "results": results}).json()["id"] for _ in range(2)}
    assert len(ids) == 2


@pytest.mark.parametrize("client_id", ["", "x" * 101, 5, {"a": 1}, "a b", "a,b"])
def test_bad_client_id(client, client_id):
    res = client.post("/interview/save", json=with_client_id(client_id))
    assert res.status_code == 422 and res.json()["detail"].startswith("Something")


@pytest.mark.parametrize("code,status,added", [("42883", 200, 1), ("PGRST100", 200, 1), ("57014", 503, 0), ("PGRST301", 401, 0)])
def test_when_the_lookup_fails(client, monkeypatch, code, status, added):
    """Only a column that cannot be searched may lead to a blind insert."""
    from fake_server import FakeQuery
    from postgrest.exceptions import APIError
    real, before = FakeQuery.execute, len(interviews)

    def execute(self):
        if self.new_rows is None:
            raise APIError({"message": "SECRET", "code": code})
        return real(self)

    monkeypatch.setattr(FakeQuery, "execute", execute)
    assert client.post("/interview/save", json=with_client_id("abc")).status_code == status
    assert len(interviews) == before + added


def test_the_lookup_sent_to_the_real_database(monkeypatch):
    """The request the real client library makes for the JSON path."""
    import httpx
    from postgrest import SyncPostgrestClient
    import main

    seen = []

    def reply(request):
        seen.append(request.url)
        return httpx.Response(200, json=[{"id": 7}])

    http = httpx.Client(transport=httpx.MockTransport(reply), base_url="http://db.invalid")
    db = SyncPostgrestClient("http://db.invalid")
    db.session = http
    assert main.saved_interview_id(db, "u1", "abc-1") == "7"
    assert dict(seen[0].params) == {"select": "id", "user_id": "eq.u1", "results->0->session->>client_id": "eq.abc-1", "limit": "1"}


def test_other_students_interviews_are_out_of_reach(client, anonymous):
    other = {"Authorization": "Bearer test-token-u2"}
    interview_id = client.get("/interview/history/u1").json()["history"][0]["id"]
    assert anonymous.get(f"/interview/{interview_id}", headers=other).status_code == 404
    assert anonymous.get("/interview/history/u1", headers=other).status_code == 403
    assert anonymous.get("/interview/history/u2", headers=other).json() == {"history": []}
    anonymous.post("/interview/save", headers=other, json={**SAVE, "user_id": "u1"})
    assert interviews[-1]["user_id"] == "u2"


def test_unknown_interview(client):
    assert client.get("/interview/not-a-real-id").status_code == 404


@pytest.mark.parametrize("code,status", [("22P02", 404), ("PGRST301", 401), ("57014", 503)])
def test_database_errors(client, monkeypatch, caplog, code, status):
    from postgrest.exceptions import APIError

    def broken(token):
        raise APIError({"message": "SECRET", "code": code})

    monkeypatch.setattr("main.user_db", broken)
    res = client.get("/interview/1")
    assert res.status_code == status and "SECRET" not in res.text + caplog.text


@pytest.mark.parametrize("name,method,url", [("save", "post", "/interview/save"), ("history", "get", "/interview/history/u1")])
def test_database_down(client, mode, name, method, url):
    mode(fail={name: 1})
    kwargs = {"json": SAVE} if method == "post" else {}
    res = client.request(method, url, **kwargs)
    assert res.status_code == 503 and "SECRET" not in res.text and res.headers["retry-after"]
    assert client.request(method, url, **kwargs).status_code == 200
