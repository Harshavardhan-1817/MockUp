"""Who is calling? Checks the Supabase access token sent with every request."""

import base64
import hashlib
import json
import logging
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Optional

from fastapi import Header, HTTPException
from gotrue.errors import AuthApiError

from app.database import supabase

log = logging.getLogger("mockup.auth")

# A verified token is remembered for a few minutes, so one interview does not
# mean dozens of calls to Supabase. Keys are hashes: raw tokens are not kept.
CACHE_SECONDS = 300
CACHE_MAX = 1000
_cache = OrderedDict()  # token hash -> (user id, valid until)
_cache_lock = threading.Lock()


@dataclass
class User:
    id: str
    token: str


def clear_token_cache():
    with _cache_lock:
        _cache.clear()


def _token_expiry(token: str) -> Optional[float]:
    """The token's own expiry time, if readable. Only used after Supabase accepted the token."""
    try:
        payload = token.split(".")[1]
        data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        return float(data["exp"])
    except (IndexError, ValueError, KeyError, TypeError):
        return None


def _verify(token: str) -> str:
    """Return the user id for a token, or raise 401 (bad login) / 503 (cannot check)."""
    key = hashlib.sha256(token.encode()).hexdigest()
    now = time.time()
    with _cache_lock:
        user_id, valid_until = _cache.get(key, (None, 0))
    if now < valid_until:
        return user_id

    try:
        user = getattr(supabase.auth.get_user(token), "user", None)
    except Exception as e:
        log.warning("Token check failed: %s: %s", type(e).__name__, e)
        if isinstance(e, AuthApiError) and e.status < 500 and e.status != 429:
            user = None
        else:  # Supabase is unreachable: that does not mean the login expired
            raise HTTPException(
                status_code=503,
                detail="We couldn't check your login right now. Please try again in a moment.",
                headers={"Retry-After": "10"},
            )
    if not user or not user.id:
        raise HTTPException(status_code=401, detail="Your login expired. Please log in again.")

    valid_until = min(now + CACHE_SECONDS, _token_expiry(token) or float("inf"))
    with _cache_lock:
        _cache[key] = (user.id, valid_until)
        _cache.move_to_end(key)
        while len(_cache) > CACHE_MAX:
            _cache.popitem(last=False)
    return user.id


def current_user(authorization: Optional[str] = Header(None)) -> User:
    """FastAPI dependency: the signed-in user, from 'Authorization: Bearer <token>'."""
    scheme, _, token = (authorization or "").partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="Please log in to continue.")
    return User(id=_verify(token), token=token)
