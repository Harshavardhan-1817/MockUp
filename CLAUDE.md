# MockUp

AI mock interviews for students. React + Vite frontend (Vercel), FastAPI backend (Render, Python 3.10), Supabase for login and storage, Groq for questions, scoring and speech.

## Checks
- Backend: `cd backend && python -m pytest tests -q` (no keys or network needed)
- Frontend: `cd frontend && npm run lint && npm run build`
- Whole app without keys: `python backend/tests/fake_server.py` (port 8000), then `cd frontend && npm run dev`

## Where things are
- `docs/API.md`: the contract between frontend and backend. Update it first.
- `frontend/src/index.css`: colours, type and shared classes. `components/ui.jsx`: shared parts.
- `.claude/agents/` and `/ship`: the orchestrator, worker, verifier, judge and memory workflow.

## Rules from past mistakes
- Never invent a score: a failed AI call is "not scored", a blank answer is 0. Students lose trust in made-up numbers.
- Never score eye contact, voice or camera: only what the student said counts.
- Claim only what the code guarantees, in the README and landing page too: the old page promised eye tracking, and a later one overclaimed and failed review.
- Tell the student when something fails and what to do next, where they can see it on a small phone: silent fallbacks looked like broken features, and notes below the fixed bottom button were missed.
- Pin every backend dependency in requirements.txt: loose versions made Render's build time out.
- Do not rely on the browser's speech recognition: Brave blocks it and it mishears Indian accents.
- Never put facts in an improved answer that the student did not say: use [brackets] for them to fill in.
- Make each side work with the other's previous version: Vercel and Render deploy at different times, and new code broke against old in both directions.
- Tie interview data to the signed-in user and drop it, including requests still running, when the user changes: browser history state and a finishing interview leaked to the next user.
- Make saves safe to repeat, with one id reused on every retry: a lost reply plus a retry created duplicate interviews.
- Test text checks and filters on realistic spoken answers, both ones that must pass and ones that must fail: quote checking missed a dropped "not", then rejected fair quotes over fillers, and the silence filter deleted "Python, SQL, Git."
- Handle text as Unicode, never a-z only: a Hindi answer scored 0.
- Retry AI calls in one layer only, with a cap: frontend retries times backend retries made up to 60 calls for 10 answers.
- Never lose or cut a student's answer without asking: browser Back threw away a recording, and the speaking time limit cut off typed answers.
- Handle page chunks that fail to load with a message and a reload button: a failed chunk gave a white screen.
- Give React effects a braced body that returns only a cleanup function or nothing: returning scrollIntoView's promise crashed the page.
- Workers share one working tree, so they must not run git commands that change shared state (reset, checkout, stash, commit): one worker ran git reset.
