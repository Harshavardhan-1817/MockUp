import os
from contextlib import contextmanager

from dotenv import load_dotenv
from postgrest import SyncPostgrestClient
from supabase import create_client

load_dotenv()

# Shared client: only for checking logins. Its headers must never be changed
# per user, because requests from different students run at the same time.
supabase = create_client(
    os.getenv("SUPABASE_URL"),
    os.getenv("SUPABASE_KEY")
)


@contextmanager
def user_db(token: str):
    """Table access as the signed-in student, so row-level security applies.

    A small client per request instead of a full supabase client (which would
    also set up auth, realtime and storage each time).
    """
    client = SyncPostgrestClient(
        supabase.rest_url,
        headers={"apiKey": supabase.supabase_key, "Authorization": f"Bearer {token}"},
        timeout=20,
    )
    with client:
        yield client
