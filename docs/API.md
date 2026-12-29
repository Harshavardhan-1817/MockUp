# MockUp API contract

Frontend calls go through `frontend/src/lib/api.js`. Change this file first when the API changes.

Every endpoint except `GET /` needs `Authorization: Bearer <Supabase access token>`.
Errors are `{"detail": "<sentence safe to show a student>"}`:
401 login expired · 403/404 not yours or not found · 413 file too large · 422 bad input · 429 AI limit reached · 503 AI, login or database service unavailable · 500 unexpected error (safe sentence).
429 and 503 carry a `Retry-After` header in seconds. Raw exception text is never sent; it is logged.

## GET /
`{"status": "MockUp API is live", "version": "3.4", "voice": {"provider": "google|groq", "last": "not asked yet|ok|failed: <error type, status and code>"}}`
`voice` shows why the natural voice is missing, for example `model_terms_required` when Groq's terms are not accepted. It is about the last call since the server started, whoever made it.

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

## POST /speak
In: `text` (a question, 1 to 1,000 characters), `voice` (optional, an id from /voices; an unknown one gives the default). Out: the audio itself (`audio/mpeg` or `audio/wav`), a natural female voice. Nothing is stored.
Google's voice when the backend has `GOOGLE_TTS_API_KEY`, otherwise Groq's. 429 = the provider's limit or our own daily one (30,000 characters, 8,000 per student), 503 = no voice. One try, no retry. The frontend then reads the question with the browser's voice, so a failure here never stops an interview.

## GET /voices
Out: `{"voices": [{"id": "hannah", "name": "Hannah"}, ...]}`, the default first. They belong to the provider in use. Backends before 3.4 answer 404, and the frontend then shows no choice.

## POST /transcribe
Multipart: `audio` (webm, mp4, ogg, wav, m4a or mp3; at most 20 MB), `terms` (optional, comma-separated skill names that may be spoken).
Out: `{"text": "...", "duration": 42.3}`. Silence gives `text: ""`, never invented words.

## POST /evaluate
In: `question, answer, job_description, difficulty, interview_type, question_type, skill, what_to_look_for, ideal_points[], answer_duration (seconds or null), typed (bool)`, and optional `follow_up {question, answer}`, `company_name`, `company_about` (the last two only for `question_type: "company"`)
Out: a **result**:
`{status: answered|not_answered, question_type, skill, final_score 0-10, answer_quality, rubric[{id,label,weight,mark 0-2,status missing|partial|present,evidence,note,verified}], strengths[{quote,why}], fixes[{quote,issue,fix}], where_you_are, next_step, improved_answer, delivery{words,duration_sec,wpm,filler_count,filler_words,typed,tips[]}}`
- `fixes[].fix` never holds a story, number or name the student didn't give: a tip that does is replaced by a fixed one, or gets [brackets].
- `improved_answer`: a sentence about the student that they mostly didn't say comes back as `[only if true: ...]`. When the answer holds nothing of their own (behavioral, intro, company), it is a fixed outline with [brackets].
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

## Changing a saved interview
All three load the student's own interview, change one part of it and store it again. 404 when it is not theirs.
`saved: false` = the database did not allow the change (the update rule in `backend/sql/interviews_update.sql` is missing). The answer is still useful, so show it and say that it was not stored.

### POST /interview/{id}/redo
In: `index` (question, from 0), `client_id` (one per redo, reused on every retry), `result` (a result plus `question` and `answer`, as in results[]; `status` answered or not_answered, never not_scored).
Out: `{"saved": bool, "redos": [result, ...]}` (only the stored ones). At most 3 per question, a fourth is 422. `result` is at most 100,000 characters as JSON. The first answer, its score and `overall_score` never change. The redo's score is recalculated from its marks when it has the current checklist.

### POST /interview/{id}/review
"Question this mark." In: `index`, `attempt` (0 = first answer, 1-3 = that redo), `item_id` (rubric item with mark 0 or 1), `quote` (the student's own words that the marker missed), `reason` (optional, at most 500 characters).
Out: `{"saved": bool, "changed": bool, "reply": "...", "item": <rubric item>, "final_score": x, "overall_score": x}`
- 422 with a clear sentence when `quote` is not in that answer (or its follow-up answer), or the mark is already full.
- A mark can only stay or go up, and only on the words the student pointed at: they become the evidence. `reason` explains, it is not evidence. The score is recalculated by the code from the marks.
- `quote` can hold several sentences, one per line: at most 4,000 characters and 40 lines, and at least 3 words in total (2 for a closing question) unless the answer is shorter. A raised item's `evidence` is exactly the picked pieces, one per line, in the order of the answer.
- A redo that is not stored can't be reviewed.
- One review per item and attempt. Asking again gives the first decision back, without a new AI call.

### PUT /interview/{id}/summary
In: `summary` (as from /evaluate/summary). Out: `{"saved": bool}`. For interviews saved without one; an earlier one is replaced. Each text is at most 2,000 characters.

## Shapes the frontend stores
**interview** = one row of the `interviews` table:
`{id, role_name, job_description, interview_type, difficulty, questions[], results[], overall_score, created_at}`

**results[]** = the `/evaluate` result plus `question` and `answer` (the text). Additions:
- `status: "not_scored"` = the student answered but scoring failed. `final_score: null`. Left out of the average and never shown as 0.
- `follow_up {question, answer}` when one was asked (`answer: ""` = skipped), `hints_used` (0-3) in practice mode, and `source` of the question.
- `redos[]`, at most 3 = a full result each, with `client_id` and `created_at`. `overall_score` and the history count the first answers only.
- `reviews[]` on a result or redo = `{item_id, quote, reason, reply, from, to, created_at}` (`from` and `to` are marks).
- `results[0].session = {client_id, summary, must_have_skills[], support (practice|interview), company_name}` = session-level data, kept here because the table has no column for it. Older rows do not have it.

## Deploying
Deploy the frontend first, then the backend. The current frontend works with older backends and says what is missing: with 3.2 questions are read by the browser's own voice, with 3.1 redone answers, reviews and late summaries cannot be stored, with 3.0 there are no resume, company or follow-up questions, with 2.0 also no voice. The 3.0 frontend works with the 3.1 backend. The 2.0 frontend does not work with 3.x, because it sends no login. The database rules in `backend/sql/interviews_rls.sql` have steps before and after; see the README.
