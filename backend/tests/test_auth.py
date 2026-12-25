import base64
import json
import time
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from gotrue.errors import AuthApiError, AuthRetryableError

from app import auth, database


@pytest.fixture
def supabase(monkeypatch):
    """Counts token checks; set .error to make them fail."""
    fake = SimpleNamespace(calls=0, error=None)

    def get_user(token):
        fake.calls += 1
        if fake.error:
            raise fake.error
        return SimpleNamespace(user=SimpleNamespace(id="u1"))

    monkeypatch.setattr(auth, "supabase", SimpleNamespace(auth=SimpleNamespace(get_user=get_user)))
    return fake


def jwt(exp):
    body = base64.urlsafe_b64encode(json.dumps({"exp": exp}).encode()).decode().rstrip("=")
    return f"head.{body}.signature"


def at(monkeypatch, seconds_from_now):
    now = time.time() + seconds_from_now
    monkeypatch.setattr(auth, "time", SimpleNamespace(time=lambda: now))


def test_token_is_checked_once_then_again_after_a_few_minutes(supabase, monkeypatch):
    for _ in range(3):
        assert auth.current_user("Bearer abc") == auth.User("u1", "abc")
    assert supabase.calls == 1
    at(monkeypatch, auth.CACHE_SECONDS + 1)
    auth.current_user("Bearer abc")
    assert supabase.calls == 2


def test_token_is_never_trusted_after_its_own_expiry(supabase, monkeypatch):
    token = jwt(time.time() + 30)
    auth.current_user(f"Bearer {token}")
    supabase.error = AuthApiError("expired", 403, "bad_jwt")
    auth.current_user(f"Bearer {token}")
    at(monkeypatch, 31)
    with pytest.raises(HTTPException) as e:
        auth.current_user(f"Bearer {token}")
    assert e.value.status_code == 401


def test_cache_is_bounded_and_does_not_keep_raw_tokens(supabase, monkeypatch):
    monkeypatch.setattr(auth, "CACHE_MAX", 3)
    for i in range(10):
        auth.current_user(f"Bearer token{i}")
    assert len(auth._cache) == 3 and not any("token" in key for key in auth._cache)


def test_rejected_tokens_are_not_cached(supabase):
    supabase.error = AuthApiError("bad", 401, "bad_jwt")
    for _ in range(2):
        with pytest.raises(HTTPException):
            auth.current_user("Bearer abc")
    assert supabase.calls == 2 and not auth._cache


@pytest.mark.parametrize("error", [AuthRetryableError("no connection", 0), AuthApiError("slow down", 429, "x")])
def test_supabase_being_down_is_not_an_expired_login(supabase, error):
    supabase.error = error
    with pytest.raises(HTTPException) as e:
        auth.current_user("Bearer abc")
    assert e.value.status_code == 503 and e.value.headers["Retry-After"]


def test_user_db_uses_the_students_token_and_leaves_the_shared_client_alone():
    with database.user_db("token-a") as a, database.user_db("token-b") as b:
        assert a.session.headers["authorization"] == "Bearer token-a"
        assert b.session.headers["authorization"] == "Bearer token-b"
        assert a.session.headers["apikey"] == database.supabase.supabase_key
        request = a.table("interviews").select("*").eq("user_id", "u1")
        assert request.session is a.session
    assert a.session.is_closed
    assert database.supabase.postgrest.session.headers["authorization"] == f"Bearer {database.supabase.supabase_key}"
