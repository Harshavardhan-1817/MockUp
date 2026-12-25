"""Reads the text of a PDF. Started as its own process by app/resume.py, never imported by the app.

A PDF can be built to take minutes or gigabytes to read. A thread cannot be stopped,
a process can, and its memory can be limited. PDF on stdin, JSON on stdout.
"""

import io
import json
import logging
import sys

MAX_PAGES = 6
MAX_CHARS = 100_000  # far more than is kept later
MAX_MEMORY = 240 * 1024 * 1024


def limit_memory() -> None:
    try:
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (MAX_MEMORY, MAX_MEMORY))
    except (ImportError, ValueError, OSError):
        pass  # not possible on Windows; the time limit still counts


def read(data: bytes) -> dict:
    from pypdf import PdfReader  # it has its own limits for parts that unpack to something huge

    reader = PdfReader(io.BytesIO(data))
    # Many files are only locked against editing: those open with an empty password.
    if reader.is_encrypted:
        try:
            opened = reader.decrypt("")
        except Exception:  # a kind of lock this library cannot open
            opened = False
        if not opened:
            return {"problem": "locked"}
    texts, failed = [], 0
    for number, page in enumerate(reader.pages):
        if number == MAX_PAGES or sum(map(len, texts)) > MAX_CHARS:
            break
        try:
            texts.append(page.extract_text() or "")
        except Exception:  # one broken page should not cost the others
            failed += 1
    if failed and not any(t.strip() for t in texts):
        return {"problem": "unreadable"}
    return {"text": "\n".join(texts)[:MAX_CHARS], "more_pages": len(reader.pages) > MAX_PAGES}


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    limit_memory()
    try:
        result = read(sys.stdin.buffer.read())
    except Exception as e:
        result = {"problem": "unreadable", "error": type(e).__name__}
    sys.stdout.write(json.dumps(result))
