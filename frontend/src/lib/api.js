import axios from 'axios'
import API_BASE from '../config'
import { supabase } from '../supabase'

const NO_CONNECTION = "We can't reach the server. Check your connection and try again."
const LOGIN_EXPIRED = 'Your login expired. Please sign in again.'

export const isOffline = () => navigator.onLine === false

/** The login of `owner`, checked right before sending: someone else may have signed in since the work started. */
async function authHeaders(owner) {
  const { data, error } = await supabase.auth.getSession()
  const session = data?.session
  if (!session && error?.name === 'AuthRetryableFetchError') throw new ApiError(NO_CONNECTION, 0)
  if (!session || session.user?.id !== owner) throw new ApiError(LOGIN_EXPIRED, 401)
  return { Authorization: `Bearer ${session.access_token}` }
}

/** Error with a message that is safe to show, plus status and retryAfter (seconds). */
export class ApiError extends Error {
  constructor(message, status = 0, retryAfter = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.retryAfter = retryAfter
  }
}

function toApiError(e) {
  if (e instanceof ApiError) return e
  const status = e.response?.status || 0
  const detail = e.response?.data?.detail
  const retryAfter = Number(e.response?.headers?.['retry-after']) || null
  if (status === 401) return new ApiError(LOGIN_EXPIRED, 401)
  if (typeof detail === 'string' && status !== 500) return new ApiError(detail, status, retryAfter)
  if (!status) return new ApiError(isOffline() ? "You're offline. Reconnect and try again." : NO_CONNECTION, 0)
  return new ApiError('Something went wrong on our side. Please try again.', status, retryAfter)
}

async function request(owner, config) {
  try {
    const login = await authHeaders(owner)
    const res = await axios({ baseURL: API_BASE, timeout: 90000, ...config, headers: { ...config.headers, ...login } })
    return res.data
  } catch (e) {
    throw toApiError(e)
  }
}

/** Backends before 3.2 have no such address. A 404 with our own sentence means the interview is gone. */
function notReady(e) {
  if (e.status === 405 || (e.status === 404 && /^not found$/i.test(e.message))) throw new ApiError("This isn't ready on the server yet. Try again after the next update.", 405)
  throw e
}

// One place for every backend call. `owner` is the id of the student the data belongs to.
export const api = {
  /** The free server sleeps when idle; call this early so it is awake when needed. */
  wake: () => axios.get(`${API_BASE}/`, { timeout: 90000 }).then(() => true).catch(() => false),
  generateQuestions: (owner, body) => request(owner, { method: 'post', url: '/questions/generate', data: body }),
  transcribe: (owner, blob, { filename, terms = '' }) => {
    const form = new FormData()
    form.append('audio', blob, filename)
    form.append('terms', terms)
    return request(owner, { method: 'post', url: '/transcribe', data: form }).catch(e => {
      // Backend 2.0 has no voice.
      if (e.status === 404 || e.status === 405) throw new ApiError("Voice isn't ready on the server yet. Type your answer for now.", e.status)
      throw e
    })
  },
  /** The voices to choose from: [{id, name}], the default first. Empty when there is no choice. */
  voices: (owner) => request(owner, { url: '/voices', timeout: 20000 }).then(d => (Array.isArray(d?.voices) ? d.voices : []), () => []),
  /** The question as sound. Backends before 3.3 can't (404); voice.js then uses the browser's voice. */
  speak: (owner, text, voice) => request(owner, { method: 'post', url: '/speak', data: { text, voice }, responseType: 'blob', timeout: 20000 }),
  /** Text of a PDF resume: {text, shortened}. */
  readResume: (owner, file) => {
    const form = new FormData()
    form.append('file', file)
    return request(owner, { method: 'post', url: '/resume/read', data: form }).catch(e => {
      // Backends before 3.1 cannot read files, and ignore the resume in /questions/generate.
      if (e.status === 404 || e.status === 405) throw new ApiError("Resume questions aren't ready on the server yet. You can start without them.", e.status)
      throw e
    })
  },
  /** {question, quote}, or null when there is nothing to ask. Throws only when it could not be asked at all. */
  followUp: (owner, body) => request(owner, { method: 'post', url: '/follow-up', data: body, timeout: 12000 }).then(d => (d?.follow_up?.question ? d.follow_up : null)),
  evaluate: (owner, body) => request(owner, { method: 'post', url: '/evaluate', data: body }),
  summary: (owner, body) => request(owner, { method: 'post', url: '/evaluate/summary', data: body }),
  /** Gives the id of the saved interview. */
  saveInterview: (owner, body) => request(owner, { method: 'post', url: '/interview/save', data: body }).then(d => {
    const id = d?.id ?? d?.data?.[0]?.id // backend 2.0 sends the saved rows
    if (!id) throw new ApiError('The server did not confirm the save.')
    return id
  }),
  /** These three change a saved interview. `saved: false` = the database refused, so nothing was stored. */
  saveRedo: (owner, id, body) => request(owner, { method: 'post', url: `/interview/${id}/redo`, data: body }).catch(notReady),
  review: (owner, id, body) => request(owner, { method: 'post', url: `/interview/${id}/review`, data: body }).catch(notReady),
  saveSummary: (owner, id, summary) => request(owner, { method: 'put', url: `/interview/${id}/summary`, data: { summary } }).catch(notReady),
  history: (owner) => request(owner, { url: `/interview/history/${owner}` }).then(d => d.history || []),
  interview: (owner, id) => request(owner, { url: `/interview/${id}` }).then(d => d.interview).catch(async (e) => {
    if (e.status !== 404) throw e
    // Backend 2.0 cannot open a single interview, so look in the list before giving up.
    const found = (await api.history(owner)).find(row => String(row.id) === String(id))
    if (!found) throw e
    return found
  }),
}
