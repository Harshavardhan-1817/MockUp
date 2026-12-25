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
- Never advertise a feature the app does not have: the old landing page promised eye tracking.
- Tell the student when something fails and what to do next: silent fallbacks looked like broken features.
- Pin every backend dependency in requirements.txt: loose versions made Render's build time out.
- Do not rely on the browser's speech recognition: Brave blocks it and it mishears Indian accents.
- Never put facts in an improved answer that the student did not say: use [brackets] for them to fill in.
