import axios from 'axios'
import API_BASE from '../config'
import { supabase } from '../supabase'

// One place for every backend call. Each one carries the student's login.
async function authHeaders() {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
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
  const status = e.response?.status || 0
  const detail = e.response?.data?.detail
  const retryAfter = Number(e.response?.headers?.['retry-after']) || null
  if (status === 401) return new ApiError('Your login expired. Please sign in again.', 401)
  if (typeof detail === 'string' && status !== 500) return new ApiError(detail, status, retryAfter)
  if (!status) return new ApiError("We can't reach the server. Check your connection and try again.", 0)
  return new ApiError('Something went wrong on our side. Please try again.', status, retryAfter)
}

async function request(config) {
  try {
    const res = await axios({ baseURL: API_BASE, timeout: 90000, ...config, headers: { ...config.headers, ...(await authHeaders()) } })
    return res.data
  } catch (e) {
    throw toApiError(e)
  }
}

export const api = {
  /** The free server sleeps when idle; call this early so it is awake when needed. */
  wake: () => axios.get(`${API_BASE}/`, { timeout: 90000 }).then(() => true).catch(() => false),
  generateQuestions: (body) => request({ method: 'post', url: '/questions/generate', data: body }),
  transcribe: (blob, { filename, terms = '' }) => {
    const form = new FormData()
    form.append('audio', blob, filename)
    form.append('terms', terms)
    return request({ method: 'post', url: '/transcribe', data: form })
  },
  evaluate: (body) => request({ method: 'post', url: '/evaluate', data: body }),
  summary: (body) => request({ method: 'post', url: '/evaluate/summary', data: body }),
  saveInterview: (body) => request({ method: 'post', url: '/interview/save', data: body }),
  history: (userId) => request({ url: `/interview/history/${userId}` }).then(d => d.history || []),
  interview: (id) => request({ url: `/interview/${id}` }).then(d => d.interview),
}
