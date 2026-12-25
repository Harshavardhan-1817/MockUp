"""Reading a PDF resume and taking the contact details out."""

import time
from concurrent.futures import ThreadPoolExecutor

import pytest

import main
import pdfs
from app import resume

RESUME = """RAVI KUMAR SHARMA
Pune, Maharashtra | +91 98765 43210 | ravi.kumar99@gmail.com | linkedin.com/in/ravi-kumar-99 | github.com/ravikumar99
EDUCATION
B.Tech in Computer Engineering, COEP, 2021-2025, CGPA 8.4/10
Class XII, Maharashtra Board, 2021, 91.6%
PROJECTS
Hostel Mess Manager (React, Node.js, Socket.io) https://github.com/ravikumar99/mess | Live: mess-manager.vercel.app
- Built a web app used by 10,000 users and cut the waiting time by 35%
- Booking.com clone that handled 60000-75000 requests in 2 days"""


def without_contacts(text):
    return resume.remove_contacts(resume.clean_text(text))


def upload(client, data, name="resume.pdf"):
    return client.post("/resume/read", files={"file": (name, data, "application/pdf")})


# --- contact details ---------------------------------------------------------

@pytest.mark.parametrize("contact", [
    "+91 98765 43210", "+91-9876543210", "(+91) 98765 43210", "91 98765 43210", "919876543210", "0091 9876543210",
    "98765-43210", "9876543210", "098765 43210", "091 98765 43210", "987-654-3210", "9876 543 210", "98765–43210",
    "+91 98 76 54 32 10", "Mob: 98 76 54 32 10", "Phone No.: 9876543210 / 8765432109", "+९१ ९८७६५ ४३२१०",
    "044-23456789", "(080) 2345 6789", "+1 (555) 123-4567", "+971 50 123 4567", "9 8 7 6 5 4 3 2 1 0",
    "r.k@iitb.ac.in", "a_b+c@x.co.in", "ravi [at] gmail [dot] com", "ravi @ gmail . com", "mailto:x.y@z.com",
    "ravi.kumar\n@gmail.com", "ravi@gmail.\ncom", "+91 98765\n43210", "https://www.linkedin.com/in/ravi-\nkumar-123/",
    "LINKEDIN.COM/IN/RAVI", "/in/ravi-kumar", "LinkedIn: ravi-kumar-99", "GitHub: ravi99", "github.com/ravi",
    "leetcode.com/u/ravi_1", "ravikumar.dev", "www.ravi.dev", "ravi.github.io/portfolio", "bit.ly/3xYz", "wa.me/919876543210",
    "(91) 98765 43210", "91 987 654 3210", "+44 7911 123456", "+20 10 1234 5678", "Contact 98765 43210", "Contact: 2345 6789",
    "LinkedIn: ravikumar99", "ravi at gmail dot com", "x.com/ravik", "notion.so/ravi-kumar",
])
def test_contact_details_go(contact):
    assert without_contacts(contact) == ""
    if "\n" not in contact and "9 8 7" not in contact:
        assert without_contacts(f"Ravi Kumar | {contact} | Pune") == "Ravi Kumar | Pune"


@pytest.mark.parametrize("fact", [
    "2021-2025", "2021 - 2025", "Jan 2021 - Dec 2022", "06/2021 - 08/2023", "2021-22", "15-08-2003", "CGPA 8.4/10", "CGPA: 8.45",
    "91.6%", "2019 2021 85.6 91.2", "2019-2021 2021-2025 8.4", "10,000 users", "1,00,000 rows", "Rs 5,00,000 budget",
    "60000-75000 requests", "1000000 images", "JEE rank 12345", "v2.0.1", "Contact 200 students in 2022",
    "Phone app with 2021 2022 data", "Node.js, Vue.js, Next.js", "ASP.NET/C#", "Socket.io/Redis", "B.Tech/B.E. 2025", "M.Tech in CSE",
    "Booking.com clone", "GitHub, Git, Docker", "GitHub: version control", "Intern @ Infosys. Built tools", "CI/CD", "TCP/IP",
    "Library System in C++ 2022 - 2023", "Notepad++ 2020 2021", "Percentage 91.87 88.65 90.12", "Marks 91 87 95 82 88 90",
    "Sem marks 91 78 85 90 88 79 84", "10 + 2 (2019-2021) 91.4%", "Grade A+ 2019 - 2021", "Contact 2021-2022 lead",
    "Contact: 2022-2023 2021-2022", "Course 0423 2022-2023", "LinkedIn: 1000+ connections", "Looked at hostel and dot com data",
    "Built an x.com clone", "Notion, Slack", "Worked at Zoho.\nIn 2022 I led a team", "कॉलेज परियोजना 2021-2025",
])
def test_facts_stay(fact):
    assert without_contacts(fact) == fact


def test_only_the_contact_details_go_from_a_whole_resume():
    text = without_contacts(RESUME)
    assert text.startswith("RAVI KUMAR SHARMA\nPune, Maharashtra\nEDUCATION\n")
    for gone in ("98765", "@", "linkedin", "github", "vercel", "http"):
        assert gone not in text
    for kept in ("2021-2025, CGPA 8.4/10", "91.6%", "10,000 users", "35%", "Socket.io) | Live", "60000-75000", "Booking.com"):
        assert kept in text


@pytest.mark.parametrize("raw,clean", [
    ("S K I L L S\nP y t h o n ,  S Q L", "SKILLS\nPython, SQL"),
    ("R A V I   K U M A R", "RAVI KUMAR"),
    ("Certi\ufb01ed in the \ufb01rst batch\u200b", "Certified in the first batch"),
    ("\uf0e0 Pune \x00\ud800", "Pune"),
    ("I made a web app", "I made a web app"),
    ("Languages: C R Go", "Languages: C R Go"),
    ("\n".join("Built a web app for the college canteen with React and Node".split() * 4),
     " ".join("Built a web app for the college canteen with React and Node".split() * 4)),
    ("Skills\nPython\nSQL", "Skills\nPython\nSQL"),
])
def test_text_is_put_back_together(raw, clean):
    assert resume.clean_text(raw).strip() == clean


@pytest.mark.parametrize("unit", ["a", "a.", "ab.cd-", "9", "9 ", "91 ", "a@", "a.com", "-", " ", "www.", "(", "mobile "])
def test_a_hostile_text_is_handled_quickly(unit):
    start = time.monotonic()
    without_contacts((unit * 20_000)[:20_000])
    assert time.monotonic() - start < 2


# --- the endpoint ------------------------------------------------------------

def test_a_normal_resume(client):
    res = upload(client, pdfs.pdf(RESUME))
    assert res.status_code == 200 and set(res.json()) == {"text", "shortened"}
    assert "Hostel Mess Manager" in res.json()["text"] and "98765" not in res.json()["text"]
    assert res.json()["shortened"] is False


def test_two_columns_are_not_mixed(client):
    data = pdfs.two_columns("SKILLS\nPython and SQL\nReact and Node.js", "PROJECTS\nBuilt a hostel mess app\nfor 200 students in 2024")
    text = upload(client, data).json()["text"]
    assert "Python and SQL\nReact and Node.js" in text and "Built a hostel mess app\nfor 200 students" in text


def test_hindi(client):
    line = "मैंने कॉलेज में एक ऐप बनाया जो छात्रों को किताबें ढूँढने में मदद करता है"
    assert line in upload(client, pdfs.unicode_pdf(f"राम कुमार\n{line}")).json()["text"]


def test_long_resumes_are_shortened(client):
    pages = upload(client, pdfs.pdf(*[f"Page number {i}\n{RESUME}" for i in range(30)])).json()
    assert pages["shortened"] is True and "Page number 5" in pages["text"] and "Page number 6" not in pages["text"]
    long = upload(client, pdfs.pdf("Built a tool with Python for students\n" * 900)).json()
    assert long["shortened"] is True and 19_000 < len(long["text"]) <= 20_000


@pytest.mark.parametrize("data,says", [
    (b"", "empty"),
    (b"PK\x03\x04 a Word file with another name", "isn't a PDF"),
    (b"%PDF-1.4\n" + bytes(range(256)) * 50, "couldn't read"),
    (pdfs.pdf(RESUME)[:600], "couldn't read"),
    (pdfs.pdf(""), "scan"),
    (pdfs.pdf("Page 1 of 1"), "scan"),
    (pdfs.locked(pdfs.pdf(RESUME), "secret"), "password"),
    (pdfs.bomb(300), "couldn't read"),
], ids=["empty", "not a pdf", "corrupt", "cut off", "scan", "scan with page number", "password", "bomb"])
def test_unreadable_files_get_a_sentence(client, data, says):
    res = upload(client, data)
    assert res.status_code == 422 and says in res.json()["detail"] and "paste" in res.json()["detail"]


def test_a_file_that_is_only_locked_against_editing_is_read(client):
    assert upload(client, pdfs.locked(pdfs.pdf(RESUME), "")).status_code == 200


def test_a_slow_file_is_stopped(client, monkeypatch):
    monkeypatch.setattr(resume, "READ_SECONDS", 1)
    start = time.monotonic()
    res = upload(client, pdfs.endless(1_500_000))
    assert res.status_code == 422 and "too long" in res.json()["detail"] and time.monotonic() - start < 4
    assert upload(client, pdfs.pdf(RESUME)).status_code == 200  # the next student is not blocked


def test_when_other_files_are_being_read(client, monkeypatch):
    monkeypatch.setattr(resume, "WAIT_SECONDS", 0.1)
    with resume.one_at_a_time:
        res = upload(client, pdfs.pdf(RESUME))
    assert res.status_code == 503 and "paste" in res.json()["detail"] and res.headers["retry-after"]


def test_only_a_few_files_wait(client, monkeypatch):
    """One is read and three wait; the next one is told at once, and its file is not loaded."""
    monkeypatch.setattr(resume, "WAIT_SECONDS", 1)
    loaded = []
    monkeypatch.setattr(main, "read_resume", lambda data: loaded.append(data) or {"text": "x", "shortened": False})
    with ThreadPoolExecutor(8) as pool:
        with resume.one_at_a_time:
            start = time.monotonic()
            waiting = [pool.submit(upload, client, pdfs.pdf(RESUME)) for _ in range(4)]
            while resume.places._value and time.monotonic() - start < 5:
                time.sleep(0.01)
            start = time.monotonic()
            res = upload(client, pdfs.pdf(RESUME))
            assert res.status_code == 503 and res.headers["retry-after"] and time.monotonic() - start < 0.5
            assert [w.result().status_code for w in waiting] == [503] * 4 and loaded == []
    assert upload(client, pdfs.pdf(RESUME)).status_code == 200 and len(loaded) == 1  # every place is free again
    assert resume.places._value == 4


def test_size_login_and_missing_file(client, anonymous):
    limit = 5 * 1024 * 1024
    assert upload(client, pdfs.pdf(RESUME).ljust(limit, b"\n")).status_code == 200
    for size in (limit + 1, limit + 2 * 1024 * 1024):  # the second is refused before it is read
        res = upload(client, b"%PDF-1.4".ljust(size, b"\n"))
        assert res.status_code == 413 and "5 MB" in res.json()["detail"]
    assert upload(anonymous, pdfs.pdf(RESUME)).status_code == 401
    missing = client.post("/resume/read", data={"x": "1"})
    assert missing.status_code == 422 and "No file" in missing.json()["detail"]


def test_the_reader_gets_none_of_our_keys(monkeypatch):
    seen = {}

    def run(*args, env, **kwargs):
        seen.update(env)
        raise resume.subprocess.TimeoutExpired("x", 1)

    monkeypatch.setattr(resume.subprocess, "run", run)
    with pytest.raises(resume.UnreadableResume):
        resume.read_resume(b"%PDF-1.4")
    assert "PATH" in seen and not any("KEY" in name for name in seen)


@pytest.mark.parametrize("text, mixed_up", [
    ("मैंने किसानों के लिए ऋण खाता ऐप बनाया और शिक्षा पूरी की। (हिन्दी) 90% अंक, Python में", False),
    ("தமிழ் மொழியில் ஒரு செயலி எழுதினேன்", False),
    ("Built a résumé parser in C++ for 1,200 naïve users", False),
    ("मैंने िकसानों के िलए ऋण खाता ऐप बनाया", True),  # Chrome, "Save as PDF"
    ("मो#$ने& कि(साने$ (& किलए ऋण खाता ऐप बानेया, कि3सा", True),  # LibreOffice
])
def test_mixed_up_letters_are_noticed(text, mixed_up):
    assert resume._letters_mixed_up(text) == mixed_up
