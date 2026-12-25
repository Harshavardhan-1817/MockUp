// Reads questions aloud with the browser's own voices. Browsers differ a lot
// here, so nothing may depend on it: onEnd always fires, once.

export const SPEEDS = { slower: 0.78, normal: 0.95, faster: 1.15 }
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

// Joke voices that macOS lists as plain English.
const NOVELTY = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy/i
const natural = (v) => /natural|neural|online|google|enhanced|premium/i.test(v.name)

function pickVoice(voices) {
  const english = voices.filter(v => /^en/i.test(v.lang) && !NOVELTY.test(v.name))
  const rank = (v) => {
    const lang = v.lang.replace('_', '-').toLowerCase()
    const accent = lang.startsWith('en-in') ? 3 : lang.startsWith('en-gb') ? 2 : lang.startsWith('en-us') ? 1 : 0
    return (natural(v) ? 10 : 0) + accent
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

/**
 * Speaks text. onEnd gets 'ended', 'blocked' (the browser wants a click first)
 * or 'unavailable'. It is not called after stop().
 */
export function speak(text, { speed = 'normal', onEnd }) {
  if (!canSpeak()) {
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
