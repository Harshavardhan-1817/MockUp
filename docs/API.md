# MockUp API contract

Frontend calls go through `frontend/src/lib/api.js`. Change this file first when the API changes.

Every endpoint except `GET /` needs `Authorization: Bearer <Supabase access token>`.
Errors are `{"detail": "<sentence safe to show a student>"}`:
401 login expired · 403/404 not yours or not found · 413 file too large · 422 bad input · 429 AI limit reached · 503 AI, login or database service unavailable · 500 unexpected error (safe sentence).
429 and 503 carry a `Retry-After` header in seconds. Raw exception text is never sent; it is logged.

## GET /
`{"status": "MockUp API is live", "version": "3.0"}`

## POST /questions/generate
In: `job_description, interview_type (technical|behavioral|mixed), difficulty (fresher|mid|senior), count (3-10)`
Out: `questions[], role_name, tailored (false = at least one question is general, not from the job description), jd_profile {must_have_skills, nice_to_have_skills, responsibilities}`
Question: `{type (intro|technical|behavioral|closing), skill, jd_reason, question, what_to_look_for, ideal_answer_points[]}`

## POST /transcribe
Multipart: `audio` (webm, mp4, ogg, wav, m4a or mp3; at most 20 MB), `terms` (optional, comma-separated skill names that may be spoken).
Out: `{"text": "...", "duration": 42.3}`. Silence gives `text: ""`, never invented words.

## POST /evaluate
In: `question, answer, job_description, difficulty, interview_type, question_type, skill, what_to_look_for, ideal_points[], answer_duration (seconds or null), typed (bool)`
Out: a **result**:
`{status: answered|not_answered, question_type, skill, final_score 0-10, answer_quality, rubric[{id,label,weight,mark 0-2,status missing|partial|present,evidence,note,verified}], strengths[{quote,why}], fixes[{quote,issue,fix}], where_you_are, next_step, improved_answer, delivery{words,duration_sec,wpm,filler_count,filler_words,typed,tips[]}}`

## POST /evaluate/summary
In: `results[], role_name, difficulty`. Out: `{headline, strengths[], focus[{area,why,how}], next_session}`

## POST /interview/save
In: an **interview** without `id`/`created_at`. Out: `{"success": true, "id": "<id>"}`
Saving is safe to repeat: when `results[0].session.client_id` matches an interview this student already saved, its id is returned and nothing is added.

## GET /interview/history/{user_id}
Out: `{"history": [interview, ...]}`, newest first.

## GET /interview/{id}
Out: `{"interview": interview}`; 404 when it does not exist or belongs to someone else.

## Shapes the frontend stores
**interview** = one row of the `interviews` table:
`{id, role_name, job_description, interview_type, difficulty, questions[], results[], overall_score, created_at}`

**results[]** = the `/evaluate` result plus `question` and `answer` (the text). Two additions:
- `status: "not_scored"` = the student answered but scoring failed. `final_score: null`. Left out of the average and never shown as 0.
- `results[0].session = {client_id, summary, must_have_skills[]}` = session-level data, kept here because the table has no column for it. Older rows do not have it.

## Deploying
Deploy the frontend first, then the backend. The new frontend works with the 2.0 backend (typing instead of voice); the old frontend does not work with the 3.0 backend, because it sends no login. The database rules in `backend/sql/interviews_rls.sql` have steps before and after; see the README.
