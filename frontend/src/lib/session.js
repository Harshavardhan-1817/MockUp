import { api, isOffline } from './api'
import { MAX_CHARS, countWords } from './limits'
import { averageScore } from './levels'
import { deleteInterviewClips } from './clips'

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
const watchers = new Set() // pages that only show how a redo is doing, see redoNow
let telling = false
/** Tells them a moment later, because the room can change while another page is drawn. */
function tellWatchers() {
  if (telling) return
  telling = true
  queueMicrotask(() => { telling = false; watchers.forEach(fn => fn()) })
}
const newId = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` // randomUUID needs https
// Names this page. sessionStorage tells which page was here before a refresh: what that one left is ours.
const PAGE = newId()
let pageBefore = null
try {
  pageBefore = sessionStorage.getItem('mockup:page')
  sessionStorage.setItem('mockup:page', PAGE)
} catch { /* then a crash while recording looks like another tab, and the student can still continue */ }
const TAB_REPLY = 600 // how long another tab gets to say that it is still in use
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

/** What a redo of one saved answer needs, or null when we can't tell which answer it belongs to. */
function cleanRedo(raw, questions) {
  const id = ['string', 'number'].includes(typeof raw?.interview_id) ? String(raw.interview_id).trim() : ''
  if (!id || !Number.isInteger(raw.index) || raw.index < 0) return null
  if (questions?.length !== 1 || !line(questions[0]?.question ?? questions[0])) return null
  const last = raw.last && typeof raw.last === 'object' ? raw.last : {}
  return {
    interview_id: id,
    index: raw.index,
    attempt: [1, 2, 3].includes(raw.attempt) ? raw.attempt : 1,
    last: {
      score: Number.isFinite(last.score) ? last.score : null,
      fixes: (Array.isArray(last.fixes) ? last.fixes : []).map(f => ({ issue: line(f?.issue), fix: line(f?.fix) })).filter(f => f.issue || f.fix).slice(0, 2),
      next_step: line(last.next_step),
    },
  }
}

/** Whether there is something in it that the student would miss. */
export const hasProgress = (session) => !!session && !!(session.answers.length || session.draft)

/** The words for a session that is not finished: {title, detail}. */
export function describeUnfinished(session) {
  const { redo, answers, questions } = session
  if (redo) {
    const state = answers[0]?.state === 'scored' ? 'Your new answer is marked, but not stored yet.'
      : answers.length ? "Your new answer isn't marked yet."
        : session.draft ? 'You started a new answer.' : 'You have not answered it again yet.'
    return { title: 'You have an unfinished redo', detail: `“${questions[0].question}” ${state}` }
  }
  return { title: 'You have an unfinished interview', detail: `${session.role_name || 'Your last interview'}: ${answers.length} of ${questions.length} questions answered.` }
}

/** Rebuilds a safe session from stored data, or null when it cannot be used. */
function clean(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== VERSION || !Array.isArray(raw.questions) || !raw.questions.length) return null
  if (raw.questions.some(q => typeof q?.question !== 'string')) return null
  const redo = 'redo' in raw ? cleanRedo(raw.redo, raw.questions) : undefined
  if (redo === null) return null // it must never be saved as an interview of its own
  // Answers are given in order, so the first gap marks where the student is.
  const answers = []
  for (let index = 0; index < raw.questions.length; index++) {
    const a = Array.isArray(raw.answers) ? raw.answers.find(x => x?.index === index) : null
    if (!a || typeof a.text !== 'string') break
    const lost = !ANSWER_STATES.includes(a.state) || (a.state === 'scored' && !a.result)
    answers.push(lost ? { ...a, state: 'pending', result: null } : a)
  }
  const { page: _page, stamp: _stamp, busy: _busy, ...rest } = raw // about the page that saved it, see saveSession
  answers.forEach((a, i) => { answers[i] = { ...a, followUp: cleanFollowUp(a.followUp, i === answers.length - 1 && a.state === 'pending') } })
  return {
    ...rest,
    ...(redo && { redo }),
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

/** What is in storage now, with the marks of the page that wrote it. */
function readStored(userId) {
  try {
    return JSON.parse(localStorage.getItem(keyFor(userId)))
  } catch {
    return null
  }
}

/** `busy` = when this tab started to take an answer that is not saved yet, so other tabs keep out. */
function saveSession(userId, session, busy = 0) {
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify({ ...session, savedAt: Date.now(), page: PAGE, stamp: newId(), busy: busy || undefined }))
    memory.delete(userId)
  } catch {
    memory.set(userId, session)
  }
}

const busyElsewhere = (raw) => !!raw?.busy && raw.page !== PAGE && raw.page !== pageBefore

/** Whether another tab got further than `mine`, which happens when this one was frozen in the background. */
function wentFurther(raw, mine, busySince) {
  const other = clean(raw)
  if (!other) return false
  if (raw.busy) return raw.busy > busySince || (raw.busy === busySince && raw.page > PAGE)
  if (other.startedAt !== mine.startedAt) return !!(other.answers.length || other.draft)
  const settled = (s) => s.answers.length * 2 - (openFollowUp(s) ? 1 : 0)
  return settled(other) > settled(mine) || (!!other.draft && other.draft !== mine.draft)
}

export function clearSession(userId) {
  memory.delete(userId)
  try { localStorage.removeItem(keyFor(userId)) } catch { /* storage blocked: nothing was stored */ }
  rooms.get(userId)?.forget()
  tellWatchers()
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

// elsewhere: '', 'open' = another tab has the interview, 'busy' = an answer is being given there.
// tabCheck: '', 'asking' that tab, or 'refused' = it is still busy.
// finish: 'idle', 'summary', 'saving', 'saved', 'failed', 'nothing' = no score to save, 'left' = a redo was cancelled,
//   or 'kept' = the database refused the redo while the student was on another page, so it stays on this device.
// refused: '' or why a redo can't be stored: 'gone' = no such interview, 'no' = trying again won't help.
// redone: which redo was finished or left {interview_id, index, saved, result, redos}, for the way back to its scorecard.
// waiting: '', 'busy' or 'unreachable' = trying again soon. offline = paused until the connection is back.
const EMPTY = { session: null, active: null, waiting: '', offline: false, needLogin: false, elsewhere: '', tabCheck: '', finish: 'idle', finishError: '', refused: '', redone: null, interview: null, offer: null }

/** One per student and tab. It outlives the page component, so scoring carries on while they look at another page. */
class Room {
  constructor(userId) {
    this.userId = userId
    this.state = EMPTY
    this.listeners = new Set() // the interview page
    this.running = false
    this.owner = false // this page was the last to save the interview, as far as it knows
    this.busy = 0 // since when an answer is being given that is not saved yet
    this.asking = '' // names the answer that is being looked at
    this.noFollowUps = false // backends before 3.1 cannot ask them
  }

  subscribe = (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn) }
  getState = () => this.state
  set(patch) { this.state = { ...this.state, ...patch }; this.listeners.forEach(fn => fn()); tellWatchers() }
  forget() { this.busy = 0; this.owner = false; this.set(EMPTY) }

  save(session) {
    this.checkOwner()
    if (this.state.elsewhere) return
    this.write(session)
  }

  write(session) {
    this.owner = true
    saveSession(this.userId, session, this.busy)
    this.set({ session })
  }

  /** A tab that was frozen in the background can save before it hears about the other tab. */
  checkOwner() {
    if (!this.owner || this.state.elsewhere) return
    const raw = readStored(this.userId)
    if (raw && raw.page !== PAGE) this.otherTabWrote()
  }

  /** While an answer is recorded or written down, this tab keeps the interview. */
  setBusy = (on) => {
    if (on === !!this.busy) return
    if (!on) this.checkOwner() // while the answer still counts as being given
    this.busy = on ? Date.now() : 0
    if (this.state.session) this.save(this.state.session)
  }

  /** The page is closing, so nothing is being answered here any more. */
  leaveBusy() {
    if (this.busy && this.state.session && readStored(this.userId)?.page === PAGE) saveSession(this.userId, this.state.session)
  }

  /** Another tab saved or removed the interview. Reads storage, because the event itself can be old. */
  otherTabWrote() {
    const { session, elsewhere, offer } = this.state
    if (!session) return
    const raw = readStored(this.userId)
    if (raw?.page === PAGE && !elsewhere) return // already answered with our own save
    if (raw && raw.page === pageBefore) pageBefore = null // a copied tab: the page it was copied from is still open
    if (this.busy && !elsewhere && !wentFurther(raw, session, this.busy)) {
      this.write(this.keepScores(session, raw))
      return
    }
    const busy = busyElsewhere(raw)
    // A new interview that could not start here is offered again later.
    const mine = busy && !elsewhere && !offer && !session.answers.length && raw.startedAt !== session.startedAt
    this.set({ elsewhere: busy ? 'busy' : 'open', ...(mine && { offer: { launch: session, key: session.launchKey } }), ...(!busy && this.state.tabCheck === 'refused' && { tabCheck: '' }) })
  }

  /** Scores that only the other tab has are not asked for twice. */
  keepScores(mine, raw) {
    const other = raw?.startedAt === mine.startedAt ? clean(raw) : null
    if (!other) return mine
    return { ...mine, answers: mine.answers.map((a, i) => {
      const b = other.answers[i]
      return a.state !== 'scored' && b?.state === 'scored' && b.text === a.text && (b.followUp?.text || '') === (a.followUp?.text || '') ? b : a
    }) }
  }

  isCurrent(startedAt) { return !this.state.elsewhere && this.state.session?.startedAt === startedAt }

  begin = ({ questions, jd = '', type = 'mixed', difficulty = 'fresher', role_name = '', jd_profile = null, support, company_name = '', company_about = '', redo }, launchKey) => {
    deleteInterviewClips(this.userId, this.state.session?.client_id) // the one this replaces
    this.state = EMPTY
    this.owner = false
    this.save({
      version: VERSION, startedAt: Date.now(), launchKey,
      client_id: newId(), // lets the server recognise a repeated save
      questions: questions.map(q => (typeof q === 'string' ? { question: q } : q)), // the oldest interviews stored plain text
      jd: (jd || '').slice(0, MAX_CHARS), type: type || 'mixed', difficulty: difficulty || 'fresher', role_name, jd_profile,
      support: support === 'interview' ? 'interview' : 'practice',
      company_name: line(company_name), company_about: line(company_about).slice(0, MAX_CHARS),
      currentQ: 0, draft: '', draftDuration: null, hints: 0, answers: [],
      ...(redo && { redo: cleanRedo(redo, questions) }),
    })
  }

  keepCurrent = () => this.set({ offer: null })

  /** Tell other tabs this one is in use, then score anything still waiting. */
  resume = () => {
    if (!this.state.session || this.state.elsewhere) return
    const finish = ['failed', 'nothing', 'kept'].includes(this.state.finish) ? 'idle' : this.state.finish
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
    // Only when the student is on the page, so results never open or move behind their back. A redo opens nothing.
    if (finish === 'failed' && this.saveUnreachable && (s.redo || this.listeners.size)) this.finish(true)
  }

  takeOver = async () => {
    if (this.state.tabCheck === 'asking') return
    const raw = readStored(this.userId)
    if (busyElsewhere(raw)) {
      // That tab answers at once if it is still there. If it was closed or crashed, nobody does.
      this.set({ tabCheck: 'asking' })
      try { localStorage.setItem(keyFor(this.userId), JSON.stringify({ ...raw, page: PAGE, stamp: newId(), busy: undefined })) } catch { /* then the other tab can't know */ }
      await sleep(TAB_REPLY)
      if (this.state.tabCheck !== 'asking') return // signed out or left meanwhile
      if (busyElsewhere(readStored(this.userId))) { this.set({ elsewhere: 'busy', tabCheck: 'refused' }); return }
    }
    const { offer } = this.state
    this.owner = false
    this.state = { ...EMPTY, session: loadSession(this.userId), offer }
    if (offer && !this.state.session) { this.begin(offer.launch, offer.key); return }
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
    return !s.redo && !this.noFollowUps && !isOffline() && type !== 'closing' && countWords(answer.text) >= minWords(type)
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
    // A marked redo is stored right away, also when the student is on another page. finish() checks if it is ready.
    if (this.state.session?.redo && this.state.finish === 'idle' && !this.state.needLogin) this.finish()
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
    if (s.redo) { await this.finishRedo(s); return }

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

  /** Stores a redone answer in the interview it belongs to. One that could not be scored is never stored. */
  async finishRedo(s) {
    const result = s.answers[0].result
    if (!result) { this.set({ finish: 'nothing' }); return }
    const { interview_id, index } = s.redo
    const { role_name, startedAt } = s
    // The id lets the scorecard see that a stored redo and this one are the same, after a lost reply.
    const redone = { interview_id, index, role_name, startedAt, saved: false, result: { ...result, client_id: s.client_id } }
    this.set({ finish: 'saving', finishError: '', refused: '', redone })
    let saved = false
    let redos = null
    try {
      const reply = await api.saveRedo(this.userId, interview_id, { index, client_id: s.client_id, result })
      saved = reply?.saved === true
      redos = reply?.redos
    } catch (e) {
      if (!this.isCurrent(s.startedAt)) return
      if (e.status !== 405) { // 405 = a backend from before redos, which is the same as saved: false
        this.saveUnreachable = !e.status
        if (e.status === 404) this.save({ ...this.state.session, gone: true }) // still known after a refresh
        const refused = e.status === 404 ? 'gone' : e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status) ? 'no' : ''
        this.set({ finish: 'failed', offline: !e.status && isOffline(), finishError: e.message, refused, needLogin: e.status === 401 })
        return
      }
    }
    if (!this.isCurrent(s.startedAt)) return
    const { offer } = this.state
    // Not stored and nobody here to see it: keep it on the device until they come back.
    if (!saved && (offer || !this.listeners.size)) { this.set({ finish: 'kept' }); return }
    this.endRedo('saved', { ...redone, saved, redos })
    // The student was asked whether this redo may make way for something new. It is stored, so it can.
    if (offer) this.begin(offer.launch, offer.key)
  }

  endRedo(finish, redone) {
    clearSession(this.userId)
    this.set({ finish, redone })
  }

  /** The result is only shown, because the server will never store it. */
  showRefused = () => { if (this.state.session?.redo && this.state.refused === 'no') this.endRedo('saved', this.state.redone) }

  /** Drops the redo, with what was written for it. The saved interview stays as it is. */
  cancelRedo = () => {
    const { session, elsewhere } = this.state
    if (!session?.redo || elsewhere) return
    deleteInterviewClips(this.userId, session.client_id)
    this.endRedo('left', { interview_id: session.redo.interview_id, index: session.redo.index })
  }
}

// ---- for the pages that show a redo while the room works on it ----

export function watchRedo(fn) {
  watchers.add(fn)
  return () => watchers.delete(fn)
}

const seen = new Map() // the last answer of redoNow, given again until something changes

/**
 * The student's redo that is not finished, or was finished and not shown yet; null when there is none.
 * {state, interview_id, index, role_name, company_name, startedAt, result, redos, error}. `result` is there once it is marked. States:
 *   'draft'      not submitted yet              'elsewhere'  answered, but not in the care of this tab
 *   'marking', 'storing', 'offline', 'login'    'unmarked'   marking failed
 *   'unstored'   storing failed, worth another try           'kept', 'refused'  it can't be stored
 *   'gone'       the interview does not exist   'stored'     done, `redos` is the list the server has now
 *   'lost'       done, but it can't be stored and only this page still has it
 */
export function redoNow(userId) {
  const state = rooms.get(userId)?.state
  let raw = null
  try { raw = localStorage.getItem(keyFor(userId)) } catch { /* then it is in memory */ }
  const last = seen.get(userId)
  if (last && last.state === state && last.raw === raw) return last.redo
  const redo = readRedo(userId, state)
  seen.set(userId, { state, raw, redo })
  return redo
}

function readRedo(userId, state) {
  if (state?.finish === 'saved' && !state.session && state.redone) return { ...state.redone, state: state.redone.saved ? 'stored' : 'lost' }
  const mine = !!state?.session && !state.elsewhere
  const session = mine ? state.session : loadSession(userId)
  if (!session?.redo || !hasProgress(session)) return null
  const answer = session.answers[0]
  const result = answer?.state === 'scored' ? { ...answer.result, client_id: session.client_id } : null
  const about = { interview_id: session.redo.interview_id, index: session.redo.index, role_name: session.role_name, company_name: session.company_name, startedAt: session.startedAt, result, error: state?.finishError || '' }
  const how = () => {
    if (!answer) return 'draft'
    if (session.gone && result) return 'gone'
    if (!mine) return 'elsewhere'
    if (state.needLogin) return 'login'
    if (state.offline) return 'offline'
    if (!result) return answer.state === 'failed' ? 'unmarked' : 'marking'
    if (state.finish === 'kept') return 'kept'
    if (state.finish === 'failed') return state.refused === 'no' ? 'refused' : 'unstored'
    return 'storing'
  }
  return { ...about, state: how() }
}

/** The scorecard has taken over a redo that is 'stored' or 'lost'. */
export function redoSeen(userId) {
  const room = rooms.get(userId)
  if (room?.state.finish === 'saved' && room.state.redone && !room.state.session) room.set(EMPTY)
}

/**
 * Goes on with an answered redo after a refresh or a new login, without its page. One that another tab
 * worked on last is left alone, because that tab may still be busy with it.
 */
export function carryOnRedo(userId) {
  let room = rooms.get(userId)
  if (!room) {
    const session = loadSession(userId)
    if (!session?.redo || !session.answers.length || session.gone || !pageBefore || readStored(userId)?.page !== pageBefore) return
    room = new Room(userId)
    room.state = { ...EMPTY, session }
    rooms.set(userId, room)
    room.resume()
  } else if (room.state.session?.redo && room.state.session.answers.length && (room.state.needLogin || (room.state.offline && !isOffline()))) room.resume()
}

/** "Try again" outside the interview page: marks or stores the redo. */
export function retryRedo(userId) {
  const room = rooms.get(userId)
  if (!room?.state.session?.redo) return
  if (room.state.session.answers[0]?.state === 'failed') room.retry()
  else room.resume()
}

/**
 * The room for this student. `launch` holds the questions of a new interview and
 * `key` names that one navigation; without them the saved interview is resumed.
 */
export function openRoom(userId, launch, key) {
  if (launch?.redo !== undefined && !cleanRedo(launch.redo, launch.questions)) launch = null
  let room = rooms.get(userId)
  if (!room) {
    room = new Room(userId)
    room.state = { ...EMPTY, session: loadSession(userId) }
    rooms.set(userId, room)
  } else if (room.state.elsewhere || !room.state.session) {
    const session = loadSession(userId)
    room.owner = false
    room.state = session || room.state.finish === 'left' ? { ...EMPTY, session } : { ...room.state, elsewhere: '', session }
  }
  const taken = !room.busy && busyElsewhere(readStored(userId))
  if (taken) room.state = { ...room.state, elsewhere: 'busy' }
  if (!launch) room.state = { ...room.state, offer: null }
  const current = room.state.session
  if (launch?.questions?.length && current?.launchKey !== key) {
    // Never throw away answers without asking, nor a prepared interview for the redo of one answer.
    if (current && (taken || hasProgress(current) || (launch.redo && !current.redo))) room.state = { ...room.state, offer: { launch, key } }
    else room.begin(launch, key)
  }
  return room
}

// Two tabs writing the same interview would overwrite each other, so the older one steps back,
// unless an answer is being given there: then it takes the interview back.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => rooms.forEach(room => room.reconnect()))
  window.addEventListener('storage', (e) => {
    for (const [userId, room] of rooms) if (e.key === keyFor(userId)) room.otherTabWrote()
    tellWatchers()
  })
  window.addEventListener('pagehide', () => rooms.forEach(room => room.leaveBusy()))
}
