# MockUp

Practise the interview for a job you actually want. Paste a job description, answer the questions by voice or typing, and get your own answers back marked: good phrases highlighted, weak ones underlined, and a clear note on what to fix first.

**Live demo:** https://trymockup.vercel.app/

The demo runs on a free server that sleeps when nobody is using it. The first request can take up to a minute.

## What it does

- Writes questions from the job description: introduction, technical, behavioral and closing. Choose technical, behavioral or mixed, a level, and how many.
- Asks about your own work if you add a resume (PDF or pasted text). Such a question only counts as a resume question when the words it is based on are really in your resume. If none came back, you are told before you start.
- Asks one question about the company if you add its name. If you also paste its About page, your answer is compared with that text. Nothing is looked up on the internet.
- May ask a follow-up when an answer is vague, about something you said. At most 3 per interview, and you can skip them without losing marks.
- Reads the questions aloud in a natural female voice. You can choose between a few in the interview room. If that voice isn't available, your browser's own voice reads them instead.
- Offers two modes. Practice has up to 3 hints per question, which never change the score. Interview has no hints.
- Lets you answer out loud in any modern browser, or by typing. Spoken answers have a time limit, typed ones don't. Recordings are turned into text on the server with Whisper.
- Records your camera and microphone while you answer aloud, so you can watch the interview back on its scorecard. See [Your videos](#your-videos).
- Marks every answer against a fixed checklist and quotes your own words as evidence.
- Shows your marked answer, what to fix first, a next step, and your answer rewritten. The AI is told to leave facts you didn't mention as [brackets], and the code replaces new numbers and many new names. Check the rewrite before you use it.
- Lets you redo one answer from a saved scorecard, up to 3 times per question. You see your first and newest score together, what is newly covered and what slipped, and which question to redo next.
- Lets you question a mark: tap the words of your answer that show the point, and the AI looks at that one mark again.
- Keeps an unfinished interview if you refresh or lose your connection. It runs in one tab at a time, and a tab that is recording your answer keeps it.
- Saves past interviews, shows your scores over time, and lets you retry the same questions or get new ones. Of the About page text, only the lines quoted in your scorecard are saved, so a retry asks the company question without checking your facts.
- Prints a scorecard cleanly, so you can save it as a PDF.

## How scoring works

1. Each question type has its own checklist, for example "Your own actions" and "Result" for behavioral questions.
2. The AI marks each item as missing, partly covered or covered, and must quote your words. The code checks the quote against your answer. An invented quote earns nothing, and a careless copy can't earn full marks.
3. The score out of 10 is calculated in code from those marks and fixed weights. The AI never picks the number.

A follow-up answer is marked together with the first one, so it can add to your marks. A quote has to come from one of the two answers. A skipped follow-up is ignored.

For the company question, "matches the page" and "the page says something else" are only shown with real words from both you and the page. The AI is told that a fact missing from the page is not an error. It judges how the two compare, so it can be wrong. Without About page text, facts are not checked.

Only what you say counts. Camera, voice and accent are never scored. Speaking pace and filler words are shown as tips and don't change the score.

A blank or very short answer scores 0. Very short means under 8 words, or under 3 when it is your turn to ask the questions. If scoring fails, the answer is shown as "Not scored" and left out of the average. It is never turned into a zero.

The AI can still misjudge an answer, which is why the scorecard shows the checklist behind each score, and why you can question a mark.

### Redoing an answer

A redo is marked with the same kind of checklist, but gets no follow-up question. "Newly covered" and "slipped" come from comparing the two checklists in code. A difference of 0.5 or less is called "about the same", because AI marking wobbles a little. Your first answer stays as it is, and the overall score and the score chart count first tries only.

### Questioning a mark

You can question any point of a scored answer that isn't fully covered, once per answer. The AI judges the words you tapped, and the code makes sure that they are in your answer, that the mark can only stay or go up, and that the score is added up again from the marks. The reason you type is not counted as evidence. The reply stays on the scorecard. If the mark of a first try goes up, the overall score follows.

Both work on saved interviews. If the database doesn't allow changes yet (see [Deploying](#deploying)), you still see the result, with a line saying that it isn't stored.

## Your resume

- The text is kept in your browser until you remove it or sign out. Signing out removes every resume stored in that browser.
- A PDF (up to 5 MB, first 6 pages) is read on the server without AI and is not kept. Scans can't be read, so paste the text instead.
- To write questions, the text is sent to the server and from there to Groq. Email addresses, phone numbers and links are taken out first where the code recognises them. It can miss unusual ones, and your name is not removed.
- The resume itself is not saved in your account. The questions are, together with the resume lines they are based on.

## Your videos

- One video for each spoken answer, made while you speak and your camera is on. Typed answers have none, and the interviewer's voice is not part of it. A red "REC" mark shows when it is recording. A checkbox in the interview room switches it off.
- The videos are stored in your browser (IndexedDB) and are never uploaded. The sound of a spoken answer is still sent to the server to be turned into text, as before.
- They can't be seen on another device or browser. A browser can clear them, for example when space runs out or, in Safari, after a week without a visit, so download the ones you want to keep.
- They take about 5 MB a minute. Delete those of one interview on its scorecard, or all of them on the dashboard. Discarding an unfinished interview deletes its videos too.
- They stay after you sign out. Another MockUp account in the same browser isn't shown them, but they are not encrypted, so delete them on a shared computer.
- They are never scored.

## Built with

| Part | Tools |
| --- | --- |
| Frontend | React, Vite, React Router, hosted on Vercel |
| Backend | FastAPI on Python 3.10, hosted on Render |
| AI | Groq: GPT-OSS for questions, follow-ups and marking, Whisper for speech, Orpheus for the voice (or Google Text-to-Speech) |
| Login and storage | Supabase |

## Run it on your computer

You need Python 3.10 and Node.js 22.12 or newer (20.19 also works).

### Without any keys

The fake server runs the real API with the AI and database replaced by stand-ins.

```bash
cd backend
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
python tests/fake_server.py     # http://localhost:8000
```

This is for development and automated tests: it accepts only test logins, described at the top of the file.

### With real keys

Create `backend/.env`:

```
GROQ_API_KEY=
SUPABASE_URL=
SUPABASE_KEY=
```

Then start the backend from the `backend` folder:

```bash
uvicorn main:app --reload       # http://localhost:8000
```

### Frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev                     # http://localhost:5173
```

### Settings

| Variable | Where | Needed | Default |
| --- | --- | --- | --- |
| `GROQ_API_KEY` | backend | yes | |
| `SUPABASE_URL` | backend | yes | |
| `SUPABASE_KEY` | backend | yes | |
| `GROQ_QUESTION_MODEL` | backend | no | `openai/gpt-oss-120b` |
| `GROQ_EVAL_MODEL` | backend | no | `openai/gpt-oss-120b` |
| `GROQ_FOLLOWUP_MODEL` | backend | no | `openai/gpt-oss-20b` |
| `GROQ_STT_MODEL` | backend | no | `whisper-large-v3-turbo` |
| `GOOGLE_TTS_API_KEY` | backend | no | without it, Groq's voice is used |
| `GOOGLE_TTS_VOICE` | backend | no | `en-IN-Chirp3-HD-Sulafat` |
| `GROQ_TTS_MODEL` | backend | no | `canopylabs/orpheus-v1-english` |
| `GROQ_TTS_VOICE` | backend | no | `hannah` |
| `VITE_API_URL` | frontend | no | `http://localhost:8000` |

Follow-ups use a smaller model because the student is waiting, and because it has its own rate limit at Groq.

### The interviewer's voice

The text of each question is sent to the voice service, including any resume or answer words quoted in it. The audio is not stored.

- **Groq** works with the key you already have. An admin of the Groq account must first accept the terms of `canopylabs/orpheus-v1-english` in the Groq console. Its listed limits are small (100 requests and 3,600 tokens a day for all students together), and after that the browser's voice takes over.
- **Google** has Indian English voices and 1 million free characters a month, then costs $30 per million. Turn on the Cloud Text-to-Speech API in a Google Cloud project with billing, create an API key limited to that API, and set it as `GOOGLE_TTS_API_KEY` on Render. The backend stops at 30,000 characters a day to stay in the free part, but a restart forgets that count, so set a budget alert too.

The frontend's Supabase project is set in `frontend/src/supabase.js`. It must be the same project the backend uses. `backend/sql/interviews_rls.sql` holds the database access rules and `backend/sql/interviews_update.sql` the one that lets students change their own interviews. Both have instructions at the top.

Sign-up and password emails are sent by Supabase. Its built-in email service only delivers to members of the Supabase organisation, so set up custom SMTP in the Supabase Auth settings before other students create accounts with an email and password. Google sign-in needs no email.

## Deploying

1. **Prepare the database rules.** Run steps 1 and 2 of `backend/sql/interviews_rls.sql` in Supabase. They show the current rules and add ones that let students reach their own interviews.
2. **Deploy the frontend.** It also works with the older 2.0 backend: questions, scoring and saving work, and voice answers ask the student to type instead. With backend 3.0 everything works except resume, company and follow-up questions, and the setup page says so when you ask for resume or company questions. With backend 3.1 redone answers, questioned marks and summaries written later can't be stored.
3. **Deploy the backend.** Install the new requirements (3.1 adds `pypdf` to read PDFs). No new setting is required and no table changes. The 3.0 and 3.1 frontends work with backend 3.2. Frontends older than 3.0 don't work with backend 3.0 or newer, because they send no login.
4. **Lock the database.** Run steps 3 to 5 of the same file, if you haven't already. Not earlier: with an older backend, saving and loading would stop working. The file includes a check and an undo.
5. **Allow changes to saved interviews.** Run `backend/sql/interviews_update.sql` in Supabase, at any time before or after the other steps. It adds one rule, so that redone answers, questioned marks and summaries written later can be stored. Without it they are shown but not stored, when row-level security is on. It also has a check and an undo.

## Checks

```bash
cd backend && pip install -r requirements-dev.txt && python -m pytest tests -q
cd frontend && npm run lint && npm run build && npm run e2e
```

The backend tests need no keys or network. `npm run e2e` runs the main journeys in a real browser and needs Playwright, see the top of `frontend/e2e/journeys.cjs`.

## Working on it with Claude Code

`CLAUDE.md` holds the project rules, most of them learned from mistakes. `/ship <what to build>` runs the full workflow: split the work, build it with `worker` agents, check it with a `verifier`, score it with a `judge`, and save new lessons with a `memory-keeper`. The agents are in `.claude/agents/`. The API contract is in `docs/API.md`, with every endpoint and is updated before the code.

## Why I built this

Most interview prep platforms either feel too generic or too static.

I wanted to build something that feels more interactive and closer to an actual interview, and that gives useful feedback instead of just showing correct answers.

It also helped me explore AI integrations, voice APIs and full-stack development.

## Feedback

Ideas and bug reports are welcome. Please open an issue.

Built by Harsha
