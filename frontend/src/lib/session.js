import { api, isOffline } from './api'
import { MAX_CHARS, countWords } from './limits'
import { averageScore } from './levels'

// The interview in progress. It lives in localStorage so a refresh, a crash or
// a lost connection never costs the student an answer. Answers are scored here,
// one at a time in the background, so nobody waits between questions.

const VERSION = 1
const MAX_TRIES = 3
const MAX_TRIES_UNREACHABLE = 5 // about half a minute
const LONGEST_WAIT = 90 // seconds; a longer Retry-After is shown as "couldn't score" instead
const SUMMARY_WAIT = 20000
const ANSWER_STATES = ['pending', 'scored', 'failed']
const MAX_FOLLOW_UPS = 3
const FOLLOW_UP_WAIT = 12000 // the server answers within about 8 seconds
const FOLLOW_UP_TRIES = 2 // a refresh may ask once more
export const MAX_HINTS = 3

const keyFor = (userId) => `mockup:interview:${userId}`
const memory = new Map() // used when localStorage is full or blocked
const rooms = new Map()
const newId = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` // randomUUID needs https
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

export const minWords = (type) => (type === 'closing' ? 3 : 8) // the backend counts anything shorter as not answered

const line = (value) => (typeof value === 'string' ? value.trim() : '')
const isUnsettled = (a) => ['checking', 'open'].includes(a?.followUp?.state)

/** The last answer while its follow-up is being decided or answered, otherwise null. */
export function openFollowUp(session) {
  const last = session?.answers.at(-1)
  return isUnsettled(last) ? last : null
}

function cleanFollowUp(raw, isLast) {
  if (!raw || typeof raw !== 'object') return undefined
  const question = line(raw.question)
  if (raw.state === 'checking' && isLast) return { state: 'checking', tries: Number(raw.tries) || 0 }
  if (!question || !['open', 'done'].includes(raw.state)) return { state: 'none' }
  const asked = { question, quote: line(raw.quote) }
  if (raw.state === 'open' && isLast) return { ...asked, state: 'open' }
  return { ...asked, state: 'done', text: line(raw.text), duration: raw.duration ?? null, typed: !!raw.typed }
}

/** Rebuilds a safe session from stored data, or null when it cannot be used. */
function clean(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== VERSION || !Array.isArray(raw.questions) || !raw.questions.length) return null
  if (raw.questions.some(q => typeof q?.question !== 'string')) return null
  // Answers are given in order, so the first gap marks where the student is.
  const answers = []
  for (let index = 0; index < raw.questions.length; index++) {
    const a = Array.isArray(raw.answers) ? raw.answers.find(x => x?.index === index) : null
    if (!a || typeof a.text !== 'string') break
    const lost = !ANSWER_STATES.includes(a.state) || (a.state === 'scored' && !a.result)
    answers.push(lost ? { ...a, state: 'pending', result: null } : a)
  }
  answers.forEach((a, i) => { answers[i] = { ...a, followUp: cleanFollowUp(a.followUp, i === answers.length - 1 && a.state === 'pending') } })
  return {
    ...raw,
    client_id: raw.client_id || newId(),
    jd: raw.jd || '',
    type: raw.type || 'mixed',
    difficulty: raw.difficulty || 'fresher',
    draft: typeof raw.draft === 'string' ? raw.draft : '',
    draftDuration: raw.draftDuration ?? null,
    support: ['practice', 'interview'].includes(raw.support) ? raw.support : '', // '' = started before there was a choice
    company_name: line(raw.company_name),
    company_about: line(raw.company_about),
    hints: Math.min(MAX_HINTS, Math.max(0, Math.floor(Number(raw.hints)) || 0)),
    answers,
    currentQ: answers.length,
  }
}

export function loadSession(userId) {
  if (memory.has(userId)) return memory.get(userId)
  try {
    return clean(JSON.parse(localStorage.getItem(keyFor(userId))))
  } catch {
    return null
  }
}

export function saveSession(userId, session) {
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify({ ...session, savedAt: Date.now() }))
    memory.delete(userId)
  } catch {
    memory.set(userId, session)
  }
}

export function clearSession(userId) {
  memory.delete(userId)
  try { localStorage.removeItem(keyFor(userId)) } catch { /* storage blocked: nothing was stored */ }
  rooms.get(userId)?.forget()
}

/** Small remembered choices, such as the reading speed. */
export function getPref(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem(`mockup:pref:${name}`)) ?? fallback
  } catch {
    return fallback
  }
}
export function setPref(name, value) {
  try { localStorage.setItem(`mockup:pref:${name}`, JSON.stringify(value)) } catch { /* not remembered, still works */ }
}

const QUESTION_TYPES = ['intro', 'technical', 'behavioral', 'closing', 'company']
export function questionType(question, interviewType) {
  if (QUESTION_TYPES.includes(question?.type)) return question.type
  return interviewType === 'technical' ? 'technical' : 'behavioral'
}

/** What a result keeps besides the marks, scored or not. */
function resultDetails(s, answer) {
  const q = s.questions[answer.index]
  const f = answer.followUp
  return {
    ...(f?.question && { follow_up: { question: f.question, answer: f.text || '' } }),
    ...(s.support === 'practice' && { hints_used: answer.hints_used || 0 }),
    ...(q.source && { source: q.source }),
  }
}

// waiting: '', 'busy' or 'unreachable' = trying again soon. offline = paused until the connection is back.
const EMPTY = { session: null, active: null, waiting: '', offline: false, needLogin: false, elsewhere: false, finish: 'idle', finishError: '', interview: null, offer: null }

/** One per student and tab. It outlives the page component, so scoring carries on while they look at another page. */
class Room {
  constructor(userId) {
    this.userId = userId
    this.state = EMPTY
    this.listeners = new Set()
    this.running = false
    this.asking = '' // names the answer that is being looked at
    this.noFollowUps = false // backends before 3.1 cannot ask them
  }

  subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  getState = () => this.state
  set(patch) { this.state = { ...this.state, ...patch }; this.listeners.forEach(fn => fn()) }
  forget() { this.set(EMPTY) }

  save(session) {
    if (this.state.elsewhere) return
    saveSession(this.userId, session)
    this.set({ session })
  }

  isCurrent(startedAt) { return !this.state.elsewhere && this.state.session?.startedAt === startedAt }

  begin = ({ questions, jd = '', type = 'mixed', difficulty = 'fresher', role_name = '', jd_profile = null, support, company_name = '', company_about = '' }, launchKey) => {
    this.state = EMPTY
    this.save({
      version: VERSION, startedAt: Date.now(), launchKey,
      client_id: newId(), // lets the server recognise a repeated save
      questions: questions.map(q => (typeof q === 'string' ? { question: q } : q)), // the oldest interviews stored plain text
      jd: (jd || '').slice(0, MAX_CHARS), type: type || 'mixed', difficulty: difficulty || 'fresher', role_name, jd_profile,
      support: support === 'interview' ? 'interview' : 'practice',
      company_name: line(company_name), company_about: line(company_about).slice(0, MAX_CHARS),
      currentQ: 0, draft: '', draftDuration: null, hints: 0, answers: [],
    })
  }

  keepCurrent = () => this.set({ offer: null })

  /** Tell other tabs this one is in use, then score anything still waiting. */
  resume = () => {
    if (!this.state.session) return
    const finish = ['failed', 'nothing'].includes(this.state.finish) ? 'idle' : this.state.finish
    this.set({ needLogin: false, offline: false, finish })
    this.save(this.state.session)
    this.askFollowUp()
    this.score()
  }

  /** The connection came back: carry on with whatever it interrupted. */
  reconnect() {
    const { session: s, finish, elsewhere, needLogin } = this.state
    if (!s || elsewhere || needLogin) return
    this.set({ offline: false })
    if (s.answers.some(a => a.state === 'failed' && a.unreachable)) {
      this.save({ ...s, answers: s.answers.map(a => (a.state === 'failed' && a.unreachable ? { ...a, state: 'pending', error: '' } : a)) })
    }
    this.score()
    // Only when the student is on the page, so results never open or move behind their back.
    if (finish === 'failed' && this.saveUnreachable && this.listeners.size) this.finish(true)
  }

  takeOver = () => {
    this.state = { ...EMPTY, session: loadSession(this.userId) }
    this.set({})
    this.resume()
  }

  saveDraft = (draft, draftDuration = null) => this.save({ ...this.state.session, draft, draftDuration })

  /** Returns false when this question already has an answer (double click, timer and button together). */
  submit = (index, { text, duration = null, typed = false }) => {
    const s = this.state.session
    if (!s || this.state.elsewhere || s.currentQ !== index || openFollowUp(s)) return false
    const answer = { index, text: text.trim().slice(0, MAX_CHARS), duration, typed, state: 'pending', result: null, hints_used: s.hints || 0 }
    if (this.mayFollowUp(s, answer)) answer.followUp = { state: 'checking', tries: 0 }
    this.save({ ...s, draft: '', draftDuration: null, hints: 0, currentQ: index + 1, answers: [...s.answers, answer] })
    this.set({ needLogin: false, offline: false }) // signing in from another tab may have fixed it
    this.askFollowUp()
    this.score()
    return true
  }

  showHint = (index) => {
    const s = this.state.session
    if (s?.support === 'practice' && s.currentQ === index && !openFollowUp(s)) this.save({ ...s, hints: Math.min(MAX_HINTS, (s.hints || 0) + 1) })
  }

  mayFollowUp(s, answer) {
    const type = questionType(s.questions[answer.index], s.type)
    return !this.noFollowUps && !isOffline() && type !== 'closing' && countWords(answer.text) >= minWords(type)
      && s.answers.filter(a => a.followUp?.question).length < MAX_FOLLOW_UPS
  }

  /** Asks the server whether the interviewer wants to know more. Always ends, so the interview never waits for it long. */
  async askFollowUp() {
    const s = this.state.session
    const answer = openFollowUp(s)
    if (this.state.elsewhere || answer?.followUp.state !== 'checking') return
    const { index } = answer
    const name = `${s.startedAt}-${index}`
    if (this.asking === name) return
    const tries = answer.followUp.tries + 1
    let found = null
    if (tries <= FOLLOW_UP_TRIES) {
      this.asking = name
      this.setAnswer(s.startedAt, index, { followUp: { state: 'checking', tries } })
      const q = s.questions[index]
      try {
        found = await Promise.race([
          api.followUp(this.userId, {
            question: q.question,
            answer: answer.text,
            question_type: questionType(q, s.type),
            difficulty: s.difficulty,
            skill: q.skill || '',
            what_to_look_for: q.what_to_look_for || '',
            ideal_points: q.ideal_answer_points || [],
          }),
          sleep(FOLLOW_UP_WAIT).then(() => null),
        ])
      } catch (e) {
        // An extra, so a failure only means that nothing is asked.
        if (e.status === 404 || e.status === 405) this.noFollowUps = true
        if (e.status === 401 && this.isCurrent(s.startedAt)) this.set({ needLogin: true })
      } finally {
        if (this.asking === name) this.asking = ''
      }
    }
    const question = line(found?.question)
    if (this.isCurrent(s.startedAt)) {
      this.settle(index, 'checking', question ? { state: 'open', question, quote: line(found.quote) } : { state: 'none' })
    }
  }

  /** Changes the follow-up only when it is still in the state the caller saw, so repeated clicks and late replies do nothing. */
  settle(index, from, followUp) {
    const answer = openFollowUp(this.state.session)
    if (this.state.elsewhere || answer?.index !== index || answer.followUp.state !== from) return false
    this.setAnswer(this.state.session.startedAt, index, { followUp })
    this.score()
    return true
  }

  /** Go to the next question without waiting for the interviewer. */
  stopChecking = (index) => this.settle(index, 'checking', { state: 'none' })

  submitFollowUp = (index, { text, duration = null, typed = false }) => {
    const s = this.state.session
    const answer = openFollowUp(s)
    if (this.state.elsewhere || answer?.index !== index || answer.followUp.state !== 'open') return false
    this.set({ needLogin: false, offline: false })
    const { question, quote } = answer.followUp
    const followUp = { state: 'done', question, quote, text: text.trim().slice(0, MAX_CHARS), duration, typed }
    // In one save, so a refresh never finds the draft under the next question.
    this.save({ ...s, draft: '', draftDuration: null, answers: s.answers.map(a => (a.index === index ? { ...a, followUp } : a)) })
    this.score()
    return true
  }

  skipFollowUp = (index) => this.submitFollowUp(index, { text: '' })

  loginExpired = () => this.set({ needLogin: true })

  retry = (index) => {
    const s = this.state.session
    if (!s) return
    this.set({ needLogin: false, offline: false, finish: 'idle', finishError: '' })
    this.save({ ...s, answers: s.answers.map(a => (a.state === 'failed' && (index === undefined || a.index === index) ? { ...a, state: 'pending', error: '' } : a)) })
    this.score()
  }

  setAnswer(startedAt, index, patch) {
    if (!this.isCurrent(startedAt)) return
    const s = this.state.session
    this.save({ ...s, summary: null, summaryDone: false, answers: s.answers.map(a => (a.index === index ? { ...a, ...patch } : a)) })
  }

  async score() {
    if (this.running) return
    this.running = true
    try {
      for (;;) {
        const s = this.state.session
        const next = !this.state.elsewhere && !this.state.needLogin && !this.state.offline && s?.answers.find(a => a.state === 'pending' && !isUnsettled(a))
        if (!next) break
        this.set({ active: next.index, waiting: '' })
        await this.scoreOne(s, next)
      }
    } finally {
      this.running = false
      this.set({ active: null, waiting: '' })
    }
  }

  async scoreOne(s, answer) {
    const q = s.questions[answer.index]
    const question_type = questionType(q, s.type)
    for (let attempt = 1; this.isCurrent(s.startedAt); attempt++) {
      try {
        const data = await api.evaluate(this.userId, {
          question: q.question,
          answer: answer.text,
          job_description: s.jd,
          difficulty: s.difficulty,
          interview_type: s.type,
          question_type,
          skill: q.skill || '',
          what_to_look_for: q.what_to_look_for || '',
          ideal_points: q.ideal_answer_points || [],
          answer_duration: answer.typed ? null : answer.duration,
          typed: answer.typed,
          ...(answer.followUp?.text && { follow_up: { question: answer.followUp.question, answer: answer.followUp.text } }),
          ...(question_type === 'company' && s.company_name && { company_name: s.company_name, company_about: s.company_about }),
        })
        const usable = data && typeof data === 'object' && typeof data.final_score === 'number'
        this.setAnswer(s.startedAt, answer.index, usable
          ? { state: 'scored', result: { ...data, question: q.question, answer: answer.text, skill: q.skill || data.skill || '', question_type, ...resultDetails(s, answer) } }
          : { state: 'failed', error: 'The score came back empty.' })
        return
      } catch (e) {
        if (e.status === 401) { this.set({ needLogin: true }); return }
        if (!e.status && isOffline()) { this.set({ offline: true }); return } // not a try: nothing was sent
        const temporary = !e.status || e.status === 429 || e.status >= 500
        if (!temporary || attempt >= (e.status ? MAX_TRIES : MAX_TRIES_UNREACHABLE) || e.retryAfter > LONGEST_WAIT) {
          this.setAnswer(s.startedAt, answer.index, { state: 'failed', error: e.message, unreachable: !e.status })
          return
        }
        if (this.isCurrent(s.startedAt)) this.set({ waiting: e.status ? 'busy' : 'unreachable' })
        await sleep(Math.max((e.retryAfter || 0) * 1000, 2000 * 2 ** (attempt - 1)))
        if (this.isCurrent(s.startedAt)) this.set({ waiting: '' })
      }
    }
  }

  /** Builds and saves the interview. `force` leaves unscored answers in as "not scored". */
  finish = async (force = false) => {
    const s = this.state.session
    if (!s || this.state.elsewhere || ['summary', 'saving', 'saved'].includes(this.state.finish)) return
    if (s.currentQ < s.questions.length || openFollowUp(s) || (!force && s.answers.some(a => a.state !== 'scored'))) return

    const results = s.answers.map(a => a.result || {
      status: 'not_scored',
      final_score: null,
      question: s.questions[a.index].question,
      answer: a.text,
      question_type: questionType(s.questions[a.index], s.type),
      skill: s.questions[a.index].skill || '',
      rubric: [], strengths: [], fixes: [],
      delivery: null,
      ...resultDetails(s, a),
    })
    const overall_score = averageScore(results)
    if (overall_score === null) { this.set({ finish: 'nothing' }); return }

    const role_name = s.role_name || 'Interview session'
    this.set({ finish: 'summary', finishError: '' })
    let { summary = null, summaryDone = false } = s
    if (!summaryDone) {
      // Asked for once. Saving again must not wait for it a second time, and the scorecard can write a missing one.
      const answer = (value) => ({ summary: value, summaryDone: true })
      ;({ summary, summaryDone } = await Promise.race([
        api.summary(this.userId, { results, role_name, difficulty: s.difficulty })
          .then(answer, e => ({ summary: null, summaryDone: !!e.status && e.status !== 401 })),
        sleep(SUMMARY_WAIT).then(() => answer(null)),
      ]))
      if (!this.isCurrent(s.startedAt)) return
      this.save({ ...this.state.session, summary, summaryDone })
    }

    results[0] = { ...results[0], session: { client_id: s.client_id, summary, must_have_skills: s.jd_profile?.must_have_skills || [], ...(s.support && { support: s.support }), company_name: s.company_name || '' } }
    const row = { role_name, job_description: s.jd, interview_type: s.type, difficulty: s.difficulty, questions: s.questions, results, overall_score }
    this.set({ finish: 'saving', interview: { ...row, created_at: new Date().toISOString() } })
    try {
      const id = await api.saveInterview(this.userId, row)
      const interview = { ...this.state.interview, id }
      if (this.isCurrent(s.startedAt)) {
        clearSession(this.userId)
        this.set({ finish: 'saved', interview })
      }
    } catch (e) {
      this.saveUnreachable = !e.status
      if (this.isCurrent(s.startedAt)) this.set({ finish: 'failed', offline: !e.status && isOffline(), finishError: e.message, needLogin: e.status === 401 })
    }
  }
}

/**
 * The room for this student. `launch` holds the questions of a new interview and
 * `key` names that one navigation; without them the saved interview is resumed.
 */
export function openRoom(userId, launch, key) {
  let room = rooms.get(userId)
  if (!room) {
    room = new Room(userId)
    room.state = { ...EMPTY, session: loadSession(userId) }
    rooms.set(userId, room)
  } else if (room.state.elsewhere || !room.state.session) {
    const session = loadSession(userId)
    room.state = session ? { ...EMPTY, session } : { ...room.state, elsewhere: false, session }
  }
  if (!launch) room.state = { ...room.state, offer: null }
  const current = room.state.session
  if (launch?.questions?.length && current?.launchKey !== key) {
    // Never throw away answers without asking.
    if (current && (current.answers.length || current.draft)) room.state = { ...room.state, offer: { launch, key } }
    else room.begin(launch, key)
  }
  return room
}

// Two tabs writing the same interview would overwrite each other, so the older one steps back.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => rooms.forEach(room => room.reconnect()))
  window.addEventListener('storage', (e) => {
    for (const [userId, room] of rooms) {
      if (e.key === keyFor(userId) && room.state.session) room.set({ elsewhere: true })
    }
  })
}
