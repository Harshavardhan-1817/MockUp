// Reads saved interviews safely. Rows saved by older versions miss fields.
import { averageScore } from './levels'

const BLANK = ['', 'no answer provided', 'no answer', 'skip', 'skipped', 'pass']
const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : [])
const text = (v) => (typeof v === 'string' ? v.trim() : '')
const number = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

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
    rubric: list(r.rubric).filter(i => i.label),
    strengths: list(r.strengths).map(s => (typeof s === 'string' ? { quote: '', why: s } : s)),
    fixes: (list(r.fixes).length ? list(r.fixes) : list(r.improvements)).map(f => (typeof f === 'string' ? { quote: '', issue: f, fix: '' } : f)),
    tips: list(r.delivery?.tips),
    // Feedback written before the checklist existed.
    old: { note: text(r.feedback), good: text(r.what_was_good), missing: text(r.what_was_missing), tip: text(r.improvement_tip), ideal: text(r.ideal_answer_summary) },
  }
}

export function readResults(interview) {
  const questions = list(interview?.questions)
  return list(interview?.results).map((r, i) => readResult(r, questions[i]))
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
