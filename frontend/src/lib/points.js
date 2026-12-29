// Where the points of a score went. The same sum as in backend/app/evaluate.py, but only for showing it.
import { levelFor } from './levels'

const CREDIT = [0, 0.6, 1] // missing, partly covered, covered
const oneDecimal = (n) => Math.round(n * 10) / 10

const TIPS = {
  answers_question: 'Start each answer with one sentence that answers exactly what was asked.',
  situation: 'Say which project, course or internship it was, and what the problem was.',
  own_actions: 'Say what you did yourself, step by step, and what you used for it.',
  result: 'End each story with what came out of it: a number, a grade, or what people said.',
  specifics: 'Add real details: names of tools, numbers and how long it took.',
  reflection: 'End with one thing you learned, or would do differently next time.',
  correctness: 'Go over the topics you were unsure of, and say only what you are sure of.',
  reasoning: 'Explain how it works, and why you would choose it.',
  tradeoffs_example: 'Name one alternative and say when it would be better.',
  clarity: 'Give the answer first, then explain it, then stop.',
  relevant_background: 'Name the courses, projects or experience that fit this role.',
  highlight: 'Pick one project and say what you built and what came out of it.',
  role_fit: 'Say why you want this role at this company, and link it to something you have done.',
  structure: 'Keep your introduction to three parts: where you are now, what you have done, and why this role.',
  asked_questions: 'Prepare one question you really want answered.',
  role_specific: 'Ask about something in the job description, such as the team’s work or tools.',
  engagement: 'Say what interests you about the role before you ask your question.',
  company_facts: 'Learn one product, customer or recent project of the company.',
  own_link: 'Connect one thing about the company to a project, skill or goal of yours.',
}

const PREPARE = { behavioral: 'Prepare one true story for this kind of question', technical: 'Go over this topic' }

/** The points each item cost, by its place in the checklist. Null when they don't add up to the score, as in older interviews. */
export function lostPoints(result) {
  const { rubric, final_score: score, status } = result
  const total = rubric.reduce((sum, i) => sum + (Number(i.weight) || 0), 0)
  if (status !== 'answered' || score === null || !total) return null
  const lost = rubric.map(i => ((Number(i.weight) || 0) * (1 - CREDIT[i.mark]) * 10) / total)
  return Math.abs(10 - lost.reduce((a, b) => a + b, 0) - score) < 0.06 ? lost : null
}

/** [{label, points}] with the most expensive item first. */
export function costliest(result) {
  const lost = lostPoints(result)
  if (!lost) return []
  return result.rubric.map((item, i) => ({ id: item.id, label: item.label, points: oneDecimal(lost[i]) }))
    .filter(i => i.points > 0).sort((a, b) => b.points - a.points)
}

/** What would raise the overall score the most, from these first tries. Falls back to the general tip of the level. */
export function howToMoveUp(results, score) {
  const scored = results.map((r, i) => ({ r, n: i + 1 })).filter(x => x.r.final_score !== null)
  const low = scored.filter(x => x.r.final_score < 4)
  const rest = scored.filter(x => x.r.final_score >= 4)
  if (rest.length && low.length) {
    const average = rest.reduce((sum, x) => sum + x.r.final_score, 0) / rest.length
    const { r, n } = low.reduce((a, b) => (b.r.final_score < a.r.final_score ? b : a))
    const others = rest.length === 1 ? `Your other answer scored ${average.toFixed(1)}.` : `Your other answers average ${average.toFixed(1)}.`
    if (low.length > 1) return `Questions ${low.slice(0, -1).map(x => x.n).join(', ')} and ${low.at(-1).n} pulled your score down. ${others} Work on question ${n} first.`
    if (r.status === 'not_answered') return `Question ${n} scored 0 because it has no real answer. ${others} Even a short, honest answer earns points.`
    return `Question ${n} pulled your score down with ${r.final_score.toFixed(1)}. ${others} ${PREPARE[r.question_type] || 'Practise this one'}, then answer it again.`
  }
  const items = new Map()
  for (const { r } of scored) {
    for (const { id, label, points } of costliest(r)) {
      const item = items.get(id) || { id, label, points: 0, count: 0 }
      items.set(id, { ...item, points: item.points + points, count: item.count + 1 })
    }
  }
  const worst = [...items.values()].filter(i => Object.hasOwn(TIPS, i.id)).sort((a, b) => b.points - a.points)[0]
  if (!worst) return levelFor(score).next
  const where = scored.length === 1 ? '' : `, in ${worst.count} of ${scored.length} answers`
  return `“${worst.label}” cost you the most points${where}. ${TIPS[worst.id]}`
}
