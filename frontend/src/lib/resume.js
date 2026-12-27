import { MAX_CHARS } from './limits'

// The resume text lives only in this browser, one per student, until they remove
// it or somebody signs out here. The PDF itself is never kept.
const PREFIX = 'mockup:resume:'
const memory = new Map() // used when localStorage is full or blocked

export function loadResume(userId) {
  if (memory.has(userId)) return memory.get(userId)
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + userId))
    return typeof saved?.text === 'string' ? saved.text.slice(0, MAX_CHARS) : ''
  } catch {
    return ''
  }
}

/** Returns false when the browser could not store it, so it only lasts until the page is closed. */
export function saveResume(userId, text) {
  clearResume(userId) // first, so a failed save never leaves an older version behind
  if (!text.trim()) return true
  try {
    localStorage.setItem(PREFIX + userId, JSON.stringify({ text }))
    return true
  } catch {
    memory.set(userId, text)
    return false
  }
}

export function clearResume(userId) {
  memory.delete(userId)
  try { localStorage.removeItem(PREFIX + userId) } catch { /* storage blocked: nothing was stored */ }
}

/** For sign-out: everybody's, because the next person may be using the same computer. */
export function clearAllResumes() {
  memory.clear()
  try {
    Object.keys(localStorage).filter(key => key.startsWith(PREFIX)).forEach(key => localStorage.removeItem(key))
  } catch { /* storage blocked: nothing was stored */ }
}

/** Calls `onChange` with the new text when another tab changes or removes the resume. Returns a function that stops it. */
export function watchResume(userId, onChange) {
  const heard = (e) => {
    if (e.key !== null && e.key !== PREFIX + userId) return
    memory.delete(userId)
    onChange(loadResume(userId))
  }
  window.addEventListener('storage', heard)
  return () => window.removeEventListener('storage', heard)
}
