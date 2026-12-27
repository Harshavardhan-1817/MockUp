// The first try at a question and its redos: what changed, what comes next, and
// how a changed mark or a new redo gets onto the page. No AI and no network here.

export const MAX_REDOS = 3
const GOOD_ENOUGH = 7
const SAME = 0.5 // AI marking wobbles by about this much
const oneDecimal = (n) => Math.round(n * 10) / 10

/** [first try, redo 1, ...] as read by readResults. */
export const attemptsOf = (result) => [{ ...result, attempt: 0 }, ...result.redos]
export const attemptName = (attempt) => (attempt ? `Redo ${attempt}` : 'First try')
export const latestOf = (result) => result.redos.at(-1) || result
export const isGoodEnough = (score) => score !== null && oneDecimal(score) >= GOOD_ENOUGH

/** The redo with the highest score, when that is not the newest one and the difference is real. Otherwise null. */
export function betterEarlierRedo(result) {
  const best = result.redos.reduce((top, x) => (x.final_score !== null && x.final_score > (top?.final_score ?? -1) ? x : top), null)
  return best && oneDecimal(best.final_score - (latestOf(result).final_score ?? 0)) > SAME ? best : null
}

/** How many redos are used up. A broken one still takes a place on the server. */
export const redosUsed = (result) => result.redos.at(-1)?.attempt || 0

/**
 * What a redo changed. `change` is
 *   'better' | 'same' | 'lower'   a difference of 0.5 or less is 'same'
 *   'blank'                       the redo was left blank
 *   'unknown'                     one of the two has no score
 * The lists hold the redo's checklist items, matched to those of the first try. They stay empty when one side has no checklist.
 */
export function compare(first, redo) {
  const from = first.final_score
  const to = redo.final_score
  const none = { from, to, diff: null, covered: [], partly: [], slipped: [], hasChecklists: false }
  if (redo.status === 'not_answered') return { ...none, change: 'blank' }
  if (from === null || to === null) return { ...none, change: 'unknown' }

  const diff = oneDecimal(to - from)
  const pairs = redo.rubric
    .map(now => ({ now, before: first.rubric.find(i => (now.id ? i.id === now.id : i.label === now.label)) }))
    .filter(p => p.before)
  const items = (test) => pairs.filter(p => test(p.before.mark, p.now.mark)).map(p => p.now)
  return {
    from, to, diff,
    change: Math.abs(diff) <= SAME ? 'same' : diff > 0 ? 'better' : 'lower',
    covered: items((a, b) => a < 2 && b === 2),
    partly: items((a, b) => a === 0 && b === 1),
    slipped: items((a, b) => b < a),
    hasChecklists: pairs.length > 0,
  }
}

/** Position of the question to redo next: the lowest score under 7 without a redo, then one that could not be scored. -1 when there is none. */
export function nextToRedo(results) {
  const open = results.map((r, at) => ({ r, at })).filter(({ r }) => r.question && !redosUsed(r))
  const scored = open.filter(({ r }) => r.final_score !== null && !isGoodEnough(r.final_score))
  const weakest = scored.reduce((low, x) => (!low || x.r.final_score < low.r.final_score ? x : low), null)
  return (weakest || open.find(({ r }) => r.final_score === null))?.at ?? -1
}

/** Position of the question with the lowest newest score, or 0. */
export function weakestQuestion(results) {
  let low = 0
  results.forEach((r, at) => {
    if ((latestOf(r).final_score ?? 11) < (latestOf(results[low]).final_score ?? 11)) low = at
  })
  return low
}

/** What the interview room needs to redo one answer. `question` is null when its words were not saved. */
export function redoLaunch(interview, result) {
  const stored = interview.questions?.[result.index]
  const newest = latestOf(result)
  const fixes = newest.fixes.filter(f => f.issue || f.fix).slice(0, 2).map(f => ({ issue: f.issue || '', fix: f.fix || '' }))
  if (!fixes.length && newest.old.missing) fixes.push({ issue: newest.old.missing, fix: '' })
  return {
    question: typeof stored?.question === 'string' && stored.question.trim() ? stored : result.question || null,
    redo: {
      interview_id: interview.id,
      index: result.index,
      attempt: Math.min(MAX_REDOS, result.redos.filter(r => !r.unstored).at(-1)?.attempt + 1 || 1),
      last: { score: newest.final_score, fixes, next_step: newest.next_step || newest.old.tip },
    },
  }
}

const LONG = 25 // words
const PIECE = 20

/**
 * Cuts an answer into pieces that can be tapped: at the end of sentences and lines. Spoken
 * text often has no full stops, so long pieces are cut again at a comma or after about 20 words.
 * Every piece is copied from the answer as it is.
 */
export function splitSentences(answer) {
  const found = String(answer ?? '').match(/[^\n]*?(?:[.!?]+["'”’)]*(?=\s|$)|[।॥。！？]+|\n|$)/gu) || []
  const sentences = []
  found.forEach((part, i) => {
    if (i && goesOn(sentences.at(-1), part)) sentences[sentences.length - 1] += part
    else sentences.push(part)
  })
  return sentences.flatMap(cutLong).map(s => s.trim()).filter(s => /[\p{L}\p{N}]/u.test(s))
}

// Something always follows these. The second list can also end a sentence, so there the next letter decides.
const SHORT = /^(?:e\.?g|i\.?e|dr|mr|mrs|ms|prof|sr|jr|st|smt|vs|fig|डॉ|प्रो)$/iu
const MAYBE_SHORT = /^(?:etc|approx|dept|govt|univ|inc|ltd|pvt|co|no|vol|b\.?tech|m\.?tech|b\.?sc|m\.?sc|b\.?com|m\.?com|b\.?e|m\.?e|ph\.?d)$/iu

/** Whether the full stop at the end of `before` belongs to a short form, an initial or a list number. */
function goesOn(before, after) {
  const word = /(?:^|[\s([{"'“‘])([^\s([{"'“‘]+)\.$/u.exec(before)?.[1]
  const next = after.trimStart()
  if (!word || !next) return false
  if (SHORT.test(word) || /^(?:\p{L}\.)+\p{L}$/u.test(word)) return true
  if (/^\p{Lu}$/u.test(word)) return word !== 'I' || /^\p{Lu}\./u.test(next)
  if (/^no$/i.test(word)) return /^\p{N}/u.test(next)
  if (MAYBE_SHORT.test(word)) return /^[\p{Ll}\p{N}(,]/u.test(next)
  return /^\p{N}+$/u.test(word) && before.trim() === `${word}.` // "1. First I ..."
}

function cutLong(sentence) {
  const words = sentence.match(/\S+\s*/g) || []
  if (words.length <= LONG) return [sentence]
  const pieces = [[]]
  words.forEach((word, i) => {
    const piece = pieces.at(-1)
    piece.push(word)
    const left = words.length - i - 1
    const pause = piece.length >= 8 && /[,;:،]\s*$/.test(word)
    if (left >= 5 && (pause || piece.length >= PIECE) && !goesOn(word.trimEnd(), words[i + 1])) pieces.push([])
  })
  return pieces.map(p => p.join(''))
}

// ---- the stored interview with one thing changed. The original stays as it is. ----

function changeResult(interview, index, change) {
  return { ...interview, results: interview.results.map((r, i) => (i === index ? change(r) : r)) }
}

/** A redo that is not on the account, added for this visit. `kept` = it is still on this device. */
export function withUnstoredRedo(interview, { index, result }, kept) {
  if (!result || typeof result !== 'object' || !interview.results?.[index]) return interview
  return changeResult(interview, index, (r) => {
    const redos = Array.isArray(r.redos) ? r.redos : []
    const known = result.client_id && redos.some(x => x?.client_id === result.client_id)
    return known ? r : { ...r, redos: [...redos, { ...result, unstored: kept ? 'kept' : 'lost' }] }
  })
}

/** A redo that was stored while the page was open. `redos` = the list the server has now. */
export function withStoredRedo(interview, { index, result, redos }) {
  if (!interview.results?.[index]) return interview
  return changeResult(interview, index, (r) => {
    const now = Array.isArray(r.redos) ? r.redos : []
    if (now.some(x => x?.client_id === result.client_id)) return r // the page has it already, maybe with newer marks
    return { ...r, redos: Array.isArray(redos) && redos.length > now.length ? redos : [...now, result] }
  })
}

const plain = (text) => (String(text ?? '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).join(' ')

/**
 * The server only looks at a mark once and then repeats its first decision. When what it stored is about
 * other words or another reason, that review is marked as `earlier`. It may leave out a line of only "um".
 */
export function noteEarlier(interview, { index, attempt, item_id, quote, reason }) {
  const at = (r) => (attempt ? r?.redos?.[attempt - 1] : r)
  const stored = at(interview.results?.[index])?.reviews?.find?.(v => v?.item_id === item_id)
  if (!stored) return interview
  const mine = plain(quote)
  const theirs = plain(stored.quote)
  const ours = plain(stored.reason) === plain(reason) && String(stored.quote ?? '').split('\n').every(l => mine.includes(plain(l)))
    && quote.split('\n').map(plain).every(l => l.split(' ').length < 4 || theirs.includes(l))
  if (ours) return interview
  const mark = (r) => ({ ...r, reviews: r.reviews.map(v => (v === stored ? { ...v, earlier: true } : v)) })
  return changeResult(interview, index, r => (attempt ? { ...r, redos: r.redos.map((x, i) => (i === attempt - 1 ? mark(x) : x)) } : mark(r)))
}

/** Puts the reply to a questioned mark on the page: the item, the scores and the review itself. */
export function withReview(interview, { index, attempt, item_id, quote, reason, from }, reply) {
  const item = reply.item && typeof reply.item === 'object' ? reply.item : null
  const score = Number.isFinite(reply.final_score) ? reply.final_score : null
  const review = (r) => ({
    ...r,
    ...(score !== null && { final_score: score }),
    ...(item && { rubric: (r.rubric || []).map(i => (i?.id === item_id ? { ...i, ...item, id: i.id, label: i.label } : i)) }),
    reviews: [...(Array.isArray(r.reviews) ? r.reviews : []), {
      item_id, quote, reason, reply: reply.reply, from, to: item?.mark ?? from, unstored: reply.saved !== true,
    }],
  })
  const changed = changeResult(interview, index, r => (attempt === 0
    ? review(r)
    : { ...r, redos: r.redos.map((x, i) => (i === attempt - 1 ? review(x) : x)) }))
  return attempt === 0 && Number.isFinite(reply.overall_score) ? { ...changed, overall_score: reply.overall_score } : changed
}

/** A summary written after the interview, kept where readSession finds it. */
export function withSummary(interview, summary) {
  const at = (interview.results || []).findIndex(Boolean)
  return at < 0 ? interview : changeResult(interview, at, r => ({ ...r, session: { ...r.session, summary } }))
}
