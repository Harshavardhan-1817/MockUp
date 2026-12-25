# MockUp API contract

Frontend calls go through `frontend/src/lib/api.js`. Change this file first when the API changes.

Every endpoint except `GET /` needs `Authorization: Bearer <Supabase access token>`.
Errors are `{"detail": "<sentence safe to show a student>"}`:
401 login expired · 403/404 not yours or not found · 413 file too large · 422 bad input · 429 AI limit reached · 503 AI, login or database service unavailable · 500 unexpected error (safe sentence).
429 and 503 carry a `Retry-After` header in seconds. Raw exception text is never sent; it is logged.

## GET /
`{"status": "MockUp API is live", "version": "3.1"}`

## POST /questions/generate
In: `job_description, interview_type (technical|behavioral|mixed), difficulty (fresher|mid|senior), count (3-10)`, and optional `resume` (text, at most 20,000 characters), `company_name` (at most 80), `company_about` (text of the company's About page, at most 20,000)
Out: `questions[], role_name, tailored (false = at least one question is general, not from the job description), jd_profile {must_have_skills, nice_to_have_skills, responsibilities}`
Question: `{type (intro|technical|behavioral|closing|company), source (jd|resume|company|general), skill, jd_reason, question, what_to_look_for, ideal_answer_points[]}`
- With `resume`: one question about the student's own work (two from 6 questions up), `source: "resume"`. `jd_reason` is then the words of the resume it came from, checked by the code. The type is technical or behavioral, as usual.
- With `company_name`: one `type: "company"` question. Its wording is fixed, not written by the AI. `company_about` without a name is a 422.
- `source` tells the frontend what it really got. No `"resume"` question after sending a resume means that part failed: say so. Backends before 3.1 send no `source` and ignore the new fields.

## POST /resume/read
Multipart: `file` (PDF, at most 5 MB, first 6 pages are read). Out: `{"text": "...", "shortened": false}`, at most 20,000 characters. No AI, nothing is stored. Email addresses, phone numbers and links are taken out where they are recognised. 422 when it is not a readable PDF, is password protected, or has no text (a scan): the sentence says to paste the text instead.

## POST /follow-up
In: `question, answer, question_type, difficulty, skill, what_to_look_for, ideal_points[]`
Out: `{"follow_up": null}` or `{"follow_up": {"question": "...", "quote": "<the student's words it builds on>"}}`
null = the answer was clear enough, blank, a closing answer, or the AI could not help in time. It is an extra, so AI problems are null and never an error. One small-model call, no retry, answered within about 8 seconds.

## POST /transcribe
Multipart: `audio` (webm, mp4, ogg, wav, m4a or mp3; at most 20 MB), `terms` (optional, comma-separated skill names that may be spoken).
Out: `{"text": "...", "duration": 42.3}`. Silence gives `text: ""`, never invented words.

## POST /evaluate
In: `question, answer, job_description, difficulty, interview_type, question_type, skill, what_to_look_for, ideal_points[], answer_duration (seconds or null), typed (bool)`, and optional `follow_up {question, answer}`, `company_name`, `company_about` (the last two only for `question_type: "company"`)
Out: a **result**:
`{status: answered|not_answered, question_type, skill, final_score 0-10, answer_quality, rubric[{id,label,weight,mark 0-2,status missing|partial|present,evidence,note,verified}], strengths[{quote,why}], fixes[{quote,issue,fix}], where_you_are, next_step, improved_answer, delivery{words,duration_sec,wpm,filler_count,filler_words,typed,tips[]}}`
- `follow_up`: both answers are marked together against one checklist, so the follow-up counts. Quotes can come from either. A blank follow-up answer is ignored. `delivery` is about the first answer only.
- `company` questions add `company_check[{quote, page_quote, verdict matches|differs|not_on_page}]`: things the student said about the company, compared with the pasted page. `differs` and `matches` always carry real words from both sides. Empty without `company_about`.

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

**results[]** = the `/evaluate` result plus `question` and `answer` (the text). Additions:
- `status: "not_scored"` = the student answered but scoring failed. `final_score: null`. Left out of the average and never shown as 0.
- `follow_up {question, answer}` when one was asked (`answer: ""` = skipped), `hints_used` (0-3) in practice mode, and `source` of the question.
- `results[0].session = {client_id, summary, must_have_skills[], support (practice|interview), company_name}` = session-level data, kept here because the table has no column for it. Older rows do not have it.

## Deploying
Deploy the frontend first, then the backend. The frontend works with 3.0 (no resume, company or follow-up questions, and it says so) and the 3.0 frontend works with 3.1. Between 2.0 and 3.x: The new frontend works with the 2.0 backend (typing instead of voice); the old frontend does not work with the 3.0 backend, because it sends no login. The database rules in `backend/sql/interviews_rls.sql` have steps before and after; see the README.
