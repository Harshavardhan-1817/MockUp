// Reads questions aloud: with the natural voice from our server, or else with the
// browser's own. Both can fail, so nothing may depend on it: onEnd always fires, once.
import { api } from './api'

export const SPEEDS = { slower: 0.78, normal: 0.95, faster: 1.15 }
const SOUND_SPEEDS = { slower: 0.85, normal: 1, faster: 1.2 } // the natural voice is already at talking speed
const hasBrowserVoice = () => 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window
export const canSpeak = () => 'Audio' in window || hasBrowserVoice()

// Joke voices that macOS lists as plain English.
const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy/i
const FEMALE = /female|woman|google us english|neerja|heera|veena|aria|jenny|michelle|libby|sonia|maisie|zira|hazel|susan|samantha|karen|moira|tessa|kate|serena|martha|allison|\bava\b|\bemma\b|\bana\b|joelle|nicky|catherine|natasha|clara|raveena|aditi|kajal/i
const natural = (v) => /natural|neural|online|google|enhanced|premium/i.test(v.name)

function pickVoice(voices) {
  const english = voices.filter(v => /^en/i.test(v.lang) && !NOVELTY.test(v.name))
  const rank = (v) => {
    const lang = v.lang.replace('_', '-').toLowerCase()
    const accent = lang.startsWith('en-in') ? 3 : lang.startsWith('en-gb') ? 2 : lang.startsWith('en-us') ? 1 : 0
    return (FEMALE.test(v.name) ? 20 : 0) + (natural(v) ? 10 : 0) + accent
  }
  return english.sort((a, b) => rank(b) - rank(a))[0] || null
}

/** Chrome stops long speech after about 15 seconds, so speak short pieces. */
function pieces(text) {
  const out = []
  for (const sentence of text.match(/[^.!?;:]+[.!?;:]*\s*/g) || [text]) {
    let line = ''
    for (const word of sentence.trim().split(/\s+/)) {
      if (line.length + word.length > 150) { out.push(line); line = '' }
      line = line ? `${line} ${word}` : word
    }
    if (line) out.push(line)
  }
  return out
}

function whenVoicesReady() {
  const synth = window.speechSynthesis
  if (synth.getVoices().length) return Promise.resolve(synth.getVoices())
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); synth.removeEventListener?.('voiceschanged', done); resolve(synth.getVoices()) }
    const timer = setTimeout(done, 700)
    synth.addEventListener?.('voiceschanged', done)
  })
}

function browserSpeak(text, { speed, onStart, onEnd }) {
  if (!hasBrowserVoice()) {
    const timer = setTimeout(() => onEnd('unavailable'))
    return { stop: () => clearTimeout(timer), level: () => 0 }
  }
  const synth = window.speechSynthesis
  const rate = SPEEDS[speed] || SPEEDS.normal
  let over = false
  let timer = null
  let lastWord = 0
  let current = null // kept so the browser does not discard it before onend

  const finish = (reason) => {
    if (over) return
    over = true
    clearTimeout(timer)
    current = null
    synth.cancel()
    onEnd(reason)
  }

  const run = async () => {
    const voice = pickVoice(await whenVoicesReady())
    if (over) return
    const queue = pieces(text)
    const next = () => {
      if (over) return
      const piece = queue.shift()
      if (!piece) { finish('ended'); return }
      const utt = new SpeechSynthesisUtterance(piece)
      current = utt
      if (voice) utt.voice = voice
      utt.lang = voice?.lang || 'en-GB'
      utt.rate = rate
      const later = (ms, fn) => { clearTimeout(timer); timer = setTimeout(fn, ms) }
      utt.onstart = () => {
        lastWord = performance.now()
        onStart?.({ natural: false })
        // Some browsers never fire onend: move on once the piece must be over.
        later(3000 + (piece.length * 110) / rate, next)
      }
      utt.onboundary = () => { lastWord = performance.now() }
      utt.onend = () => { if (utt === current) next() }
      utt.onerror = (e) => { if (utt === current) finish(e.error === 'not-allowed' ? 'blocked' : 'unavailable') }
      synth.speak(utt)
      later(3000, () => finish('unavailable'))
    }
    synth.cancel()
    timer = setTimeout(next, 60) // Chrome drops speech queued right after cancel()
  }
  run()

  return {
    stop: () => {
      if (over) return
      over = true
      clearTimeout(timer)
      current = null
      synth.cancel()
    },
    /** Rough loudness for the drawing, 0 to 1: rises on each word, falls between them. */
    level: () => {
      if (!lastWord || over) return 0
      const now = performance.now()
      const since = now - lastWord
      if (since > 900) return 0.4 + 0.3 * Math.sin(now / 130) * Math.sin(now / 410)
      return 0.25 + 0.55 * Math.exp(-since / 220)
    },
  }
}

// One player for everything: iPhones only let a player start by itself after it was once started by a tap.
let player = null
const getPlayer = () => (player ??= new Audio())
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA=='

/** Call this in the click that leads to a question. */
export function unlockVoice() {
  if (!('Audio' in window)) return
  getPlayer().src = SILENCE
  player.play().catch(() => {}) // then the room asks for a click
}

function play(blob, { speed, onStart, onEnd, onBroken }) {
  const sound = getPlayer()
  const url = URL.createObjectURL(blob)
  let over = false
  let started = 0
  const close = () => {
    over = true
    sound.onpause = sound.onended = sound.onerror = null
    sound.pause()
    sound.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
  const finish = (tell) => { if (!over) { close(); tell() } }
  sound.src = url
  sound.playbackRate = sound.defaultPlaybackRate = SOUND_SPEEDS[speed] || 1
  sound.onended = () => finish(() => onEnd('ended'))
  sound.onpause = sound.onended // a phone call, or the pause key of a headset
  sound.onerror = () => finish(onBroken)
  sound.play().then(() => { if (!over) { started = performance.now(); onStart?.({ natural: true }) } }, (e) => {
    finish(() => (e.name === 'NotAllowedError' ? onEnd('blocked') : onBroken()))
  })
  return {
    stop: () => { if (!over) close() },
    level: () => {
      if (!started || over) return 0
      const now = performance.now() - started
      return 0.4 + 0.3 * Math.sin(now / 130) * Math.sin(now / 410)
    },
  }
}

const MAX_WAIT = 6000 // for the natural voice, then the browser reads

/** The interviewer's voice in one room. The sound belongs to `owner` and goes away with the room. */
export function createVoice(owner) {
  const sounds = new Map() // voice and text -> promise of the sound
  let offUntil = 0

  const load = (text, who) => {
    const key = `${who}\n${text}`
    if (!('Audio' in window) || Date.now() < offUntil) return Promise.reject(new Error('no voice'))
    if (!sounds.has(key)) {
      const sound = api.speak(owner, text, who)
      sounds.set(key, sound)
      sound.catch(e => {
        sounds.delete(key)
        if ([404, 405, 429, 503].includes(e.status)) offUntil = Date.now() + (e.retryAfter || 3600) * 1000
      })
    }
    return sounds.get(key)
  }

  return {
    /** Fetches the sound early, so a later question starts without a wait. */
    prepare: (text, who = '') => { load(text, who).catch(() => {}) },
    /**
     * Speaks text. onStart: the sound begins, {natural: false} = in the browser's voice. onEnd gets 'ended', 'blocked' (the browser
     * wants a click first) or 'unavailable'. Neither is called after stop().
     */
    speak: (text, { who = '', speed = 'normal', onStart, onEnd }) => {
      let over = false
      let current = null
      const useBrowser = () => { current = browserSpeak(text, { speed, onStart, onEnd }) }
      let timer = null
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('too slow')), MAX_WAIT) })
      Promise.race([load(text, who), late]).then(
        (blob) => { if (!over) current = play(blob, { speed, onStart, onEnd, onBroken: useBrowser }) },
        () => { if (!over) useBrowser() },
      ).finally(() => clearTimeout(timer))
      return {
        stop: () => { over = true; clearTimeout(timer); current?.stop() },
        level: () => current?.level() || 0,
      }
    },
  }
}
