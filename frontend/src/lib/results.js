// Reads saved interviews safely. Rows saved by older versions miss fields.
import { averageScore, SUPPORT_NAMES } from './levels'

const BLANK = ['', 'no answer provided', 'no answer', 'skip', 'skipped', 'pass']
const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : [])
const text = (v) => (typeof v === 'string' ? v.trim() : '')
const number = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

const SOURCES = ['jd', 'resume', 'company', 'general']

/** {question, answer}, or null when no follow-up was asked. A blank answer means it was skipped. */
function readFollowUp(f) {
  const question = text(f?.question)
  return question ? { question, answer: text(f.answer) } : null
}

/** Only what can be shown with proof: without words from both sides there is no match and no difference. */
function readCompanyCheck(items) {
  return list(items)
    .map(i => ({ quote: text(i.quote), page_quote: text(i.page_quote), verdict: i.verdict }))
    .filter(i => i.quote && (i.verdict === 'not_on_page' || (['matches', 'differs'].includes(i.verdict) && i.page_quote)))
    .map(i => (i.verdict === 'not_on_page' ? { ...i, page_quote: '' } : i))
}

function readSummary(s) {
  if (!s || typeof s !== 'object') return null
  const summary = {
    headline: text(s.headline),
    strengths: list(s.strengths).map(text).filter(Boolean),
    focus: list(s.focus).map(f => ({ area: text(f.area), why: text(f.why), how: text(f.how) })).filter(f => f.area),
    next_session: text(s.next_session),
  }
  return summary.headline || summary.strengths.length || summary.focus.length ? summary : null
}

/** What belongs to the whole interview. It is stored in the first result, see docs/API.md. */
export function readSession(interview) {
  const s = list(interview?.results)[0]?.session
  return {
    client_id: text(s?.client_id),
    summary: readSummary(s?.summary),
    must_have_skills: list(s?.must_have_skills).map(text).filter(Boolean),
    support: Object.hasOwn(SUPPORT_NAMES, s?.support) ? s.support : '',
    company_name: text(s?.company_name),
  }
}

/** Everything needed to set up the same kind of interview again. */
export function prefillFrom(interview) {
  const { support, company_name } = readSession(interview)
  return { jd: text(interview?.job_description), type: interview?.interview_type, difficulty: interview?.difficulty, role_name: text(interview?.role_name), support, company_name }
}

/** Reviews of single marks. Without a reply or an item there is nothing to show. */
function readReviews(items) {
  return list(items)
    .map(v => ({ item_id: text(v.item_id), quote: text(v.quote), reason: text(v.reason), reply: text(v.reply), from: number(v.from), to: number(v.to), unstored: v.unstored === true, earlier: v.earlier === true }))
    .filter(v => v.item_id)
}

/** `attempt` is the place in the stored list, which the server counts by, so it stays right when a broken redo is left out. */
function readRedos(items, question) {
  return (Array.isArray(items) ? items : [])
    .map((r, i) => (r && typeof r === 'object' && !Array.isArray(r) ? { ...readResult({ ...r, redos: [] }, question), attempt: i + 1, unstored: ['kept', 'lost'].includes(r.unstored) ? r.unstored : '' } : null))
    .filter(Boolean)
}

/** The mark of a checklist item, 0 to 2. */
const readMark = (item) => {
  const mark = number(item.mark)
  return [0, 1, 2].includes(mark) ? mark : Math.max(0, ['missing', 'partial', 'present'].indexOf(item.status))
}

export function readResult(raw, question) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const answer = BLANK.includes(text(r.answer).toLowerCase()) ? '' : text(r.answer)
  const score = number(r.final_score)
  let status = r.status
  if (!['answered', 'not_answered', 'not_scored'].includes(status)) {
    // An old row can have a score but no saved words. It was still answered.
    status = answer || score > 0 ? (score === null ? 'not_scored' : 'answered') : 'not_answered'
  }
  const q = question && typeof question === 'object' ? question : { question }
  return {
    ...r,
    answer,
    status,
    final_score: status === 'answered' ? score : status === 'not_answered' ? 0 : null,
    question: text(r.question) || text(q.question),
    question_type: r.question_type || q.type || '',
    skill: text(r.skill || q.skill),
    source: [r.source, q.source].find(s => SOURCES.includes(s)) || '',
    follow_up: readFollowUp(r.follow_up),
    hints_used: Math.min(3, Math.max(0, Math.floor(number(r.hints_used) ?? 0))),
    company_check: readCompanyCheck(r.company_check),
    where_you_are: text(r.where_you_are),
    next_step: text(r.next_step),
    improved_answer: text(r.improved_answer),
    rubric: list(r.rubric).filter(i => i.label).map(i => ({ ...i, mark: readMark(i) })),
    redos: readRedos(r.redos, question),
    reviews: readReviews(r.reviews),
    strengths: list(r.strengths).map(s => (typeof s === 'string' ? { quote: '', why: s } : s)),
    fixes: (list(r.fixes).length ? list(r.fixes) : list(r.improvements)).map(f => (typeof f === 'string' ? { quote: '', issue: f, fix: '' } : f)),
    tips: list(r.delivery?.tips),
    // Feedback written before the checklist existed.
    old: { note: text(r.feedback), good: text(r.what_was_good), missing: text(r.what_was_missing), tip: text(r.improvement_tip), ideal: text(r.ideal_answer_summary) },
  }
}

export function readResults(interview) {
  const questions = Array.isArray(interview?.questions) ? interview.questions : []
  const results = Array.isArray(interview?.results) ? interview.results : []
  // `index` is the place in the stored list, which the server counts by.
  return results.map((r, index) => r && { ...readResult(r, questions[index]), index }).filter(Boolean)
}

/** Overall score, or null when nothing in the interview could be scored. */
export function overallScore(interview) {
  const results = readResults(interview)
  if (results.length && results.every(r => r.status === 'not_scored')) return null
  return number(interview?.overall_score) ?? averageScore(results)
}

export function interviewTitle(interview) {
  return text(interview?.role_name) || 'Practice interview'
}

export function shortDate(value) {
  const d = new Date(value)
  if (!value || Number.isNaN(d.getTime())) return ''
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(new Date()) - day(d)) / 86400000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Error text, plus when to try again if the server asked for a longer wait. */
export function errorText(e, fallback) {
  const message = e?.name === 'ApiError' ? e.message : fallback
  if (!e?.retryAfter || e.retryAfter <= 30 || /\b(minute|second)/i.test(message)) return message
  const wait = e.retryAfter < 90 ? `${Math.ceil(e.retryAfter)} seconds` : `${Math.ceil(e.retryAfter / 60)} minutes`
  return `${message} You can try again in about ${wait}.`
}
