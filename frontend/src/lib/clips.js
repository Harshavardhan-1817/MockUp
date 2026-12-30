import { useEffect, useState } from 'react'

// Videos of spoken answers. They are kept in this browser (IndexedDB) and are never sent anywhere.
// Every video names its student, its interview and its question, so nobody else who signs in here is shown it.

const DB = 'mockup-videos'
const STORE = 'clips'
const BITS = 700_000 // about 5 MB a minute

export const partOf = (isFollowUp) => (isFollowUp ? 'follow-up' : 'main')

// Safari makes MP4, which every phone can open. In Chrome and Firefox WebM is the one that also survives a phone being turned.
const WEBM = ['video/webm;codecs=vp8,opus', 'video/webm']
const MP4 = ['video/mp4']
const formats = () => (navigator.vendor?.startsWith('Apple') ? [...MP4, ...WEBM] : [...WEBM, ...MP4])
const formatHere = () => (typeof MediaRecorder === 'undefined' ? '' : formats().find(t => MediaRecorder.isTypeSupported?.(t)) || '')
export const canFilm = () => !!formatHere() && typeof indexedDB !== 'undefined'

/** Films an answer: the camera's picture with the microphone's sound. stop() gives {blob, seconds}, or null when nothing came. */
export function film(camera, mic) {
  const mimeType = formatHere()
  const rec = new MediaRecorder(new MediaStream([...camera.getVideoTracks(), ...mic.getAudioTracks()]), { mimeType, videoBitsPerSecond: BITS, audioBitsPerSecond: 64000 })
  const chunks = []
  const startedAt = performance.now()
  let seconds = null
  const ended = () => { seconds ??= (performance.now() - startedAt) / 1000 }
  const stopped = new Promise(resolve => { rec.onstop = () => { ended(); resolve() } })
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
  rec.start(1000)
  let result = null
  return {
    stop: () => {
      result ??= (async () => {
        ended()
        if (rec.state !== 'inactive') rec.stop()
        await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 5000))])
        return chunks.length ? { blob: new Blob(chunks, { type: mimeType.split(';')[0] }), seconds } : null
      })()
      return result
    },
  }
}

// ---- storage ----

let opening = null
function openDb() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('user', 'user')
    req.onsuccess = () => {
      req.result.onclose = () => { opening = null } // the browser cleared the site's data
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
  })
  opening.catch(() => { opening = null })
  return opening
}

/** Runs `use(store)` in one transaction and gives what its request found, once everything is written. */
async function withStore(mode, use) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = use(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(req?.result)
    tx.onerror = tx.onabort = () => reject(tx.error || req?.error || new Error('aborted'))
  })
}

// One step at a time and in order, so a video that is deleted while it is being saved stays deleted.
let last = Promise.resolve()
function inTurn(step) {
  const now = last.then(step)
  last = now.catch(() => {})
  return now
}

const watchers = new Set()
const tell = () => watchers.forEach(fn => fn())
const readAll = (user) => withStore('readonly', store => store.index('user').getAll(user))

/**
 * Keeps the video of one answer, in place of an earlier one of the same answer. `about` = {user, interview, index, part}.
 * Gives false when there is no video or this browser could not store it; then its `blob` is null.
 */
export function saveClip(about, filmed) {
  return inTurn(async () => {
    const id = [about.user, about.interview, about.index, about.part].join(':')
    try {
      const clip = await filmed
      if (!clip) throw new Error('empty')
      await withStore('readwrite', store => store.put({ ...about, id, ...clip, createdAt: Date.now() }))
      return true
    } catch {
      // A note without a video, so the scorecard can say it. It also replaces an earlier video, whose words are gone now.
      const note = { ...about, id, blob: null, seconds: 0, createdAt: Date.now() }
      await withStore('readwrite', store => store.delete(id)).then(() => withStore('readwrite', store => store.put(note))).catch(() => {})
      return false
    } finally { tell() }
  })
}

/** Deletes this student's videos that `test` picks. Gives false when that failed. */
export function deleteClips(user, test = () => true) {
  if (typeof indexedDB === 'undefined') return Promise.resolve(true)
  return inTurn(async () => {
    try {
      const ids = (await readAll(user)).filter(test).map(c => c.id)
      if (ids.length) await withStore('readwrite', store => { ids.forEach(id => store.delete(id)) })
      return true
    } catch { return false } finally { tell() }
  })
}

export const deleteClip = ({ user, interview, index, part }) => deleteClips(user, c => c.interview === interview && c.index === index && c.part === part)
export const deleteInterviewClips = (user, interview) => (interview ? deleteClips(user, c => c.interview === interview) : Promise.resolve(true))

/** All videos this student has in this browser: null while loading. `failed` = they could not be read. */
export function useClips(user) {
  const [state, setState] = useState(() => ({ clips: typeof indexedDB === 'undefined' ? [] : null, failed: false }))
  useEffect(() => {
    if (typeof indexedDB === 'undefined') return
    let over = false
    const load = () => {
      inTurn(() => readAll(user)).then(
        clips => { if (!over) setState({ clips, failed: false }) },
        () => { if (!over) setState({ clips: null, failed: true }) },
      )
    }
    load()
    watchers.add(load)
    return () => { over = true; watchers.delete(load) }
  }, [user])
  return state
}

export const sizeText = (clips) => `${Math.max(1, Math.round(clips.reduce((sum, c) => sum + (c.blob?.size || 0), 0) / 1e6))} MB`
