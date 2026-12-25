// Microphone and recording. Works in any browser with MediaRecorder; turning
// the audio into text happens on the server, not in the browser.

const FORMATS = [
  ['audio/webm;codecs=opus', 'webm'],
  ['audio/mp4', 'mp4'],
  ['audio/ogg;codecs=opus', 'ogg'],
  ['audio/webm', 'webm'],
]
const HEARD = 0.25 // level that counts as a voice

export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

export function micError(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'The microphone is blocked. Allow it from the icon in the address bar and try again, or type your answer.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone was found. Plug one in and try again, or type your answer.'
    case 'NotReadableError':
    case 'AbortError':
      return 'Another app is using the microphone. Close it and try again, or type your answer.'
    default:
      return "The microphone didn't start. Try again, or type your answer."
  }
}

/** Opens the microphone. Call it straight from a click: Safari needs that for the level meter. */
export async function openMic() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  let ctx = null
  try { ctx = AudioCtx ? new AudioCtx() : null } catch { /* no meter, recording still works */ }
  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  } catch (err) {
    ctx?.close().catch(() => {})
    throw err
  }

  let analyser = null
  let samples = null
  if (ctx) {
    ctx.resume().catch(() => {})
    analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    samples = new Uint8Array(analyser.fftSize)
    ctx.createMediaStreamSource(stream).connect(analyser)
  }
  const [track] = stream.getAudioTracks()
  const openedAt = performance.now()

  // Fans, traffic and automatic gain make "silence" loud, so the level is
  // measured from the quietest sound heard in the last while.
  let floor = -50
  let measuredAt = openedAt

  /** Loudness now, 0 to 1. Quiet speech is about 0.3, loud speech about 0.8, a steady hum 0. */
  const level = () => {
    if (!analyser) return 0
    analyser.getByteTimeDomainData(samples)
    let sum = 0
    for (const s of samples) sum += ((s - 128) / 128) ** 2
    const db = 20 * Math.log10(Math.sqrt(sum / samples.length) + 1e-6)
    const now = performance.now()
    floor = db < floor ? Math.max(db, -65) : Math.min(-35, floor + ((now - measuredAt) / 1000) * 3)
    measuredAt = now
    const quiet = floor + 10
    return Math.min(1, Math.max(0, (db - quiet) / (-12 - quiet)))
  }

  const mic = {
    stream,
    track,
    level,
    heard: false,
    /** True when nothing has come through for `seconds`, so the student can fix it early. */
    silentFor: (seconds) => {
      if (track.muted || track.readyState === 'ended') return true
      return !mic.heard && ctx?.state === 'running' && performance.now() - openedAt > seconds * 1000
    },
    close: () => {
      clearInterval(watch)
      stream.getTracks().forEach(t => t.stop())
      ctx?.close().catch(() => {})
    },
  }
  let loud = 0
  const watch = setInterval(() => { if (level() > HEARD && ++loud > 2) mic.heard = true }, 100) // a click or a knock is not a voice
  return mic
}

/** Starts recording. stop() gives {blob, filename, duration}; the caller closes the mic. */
export function record(mic) {
  const [mimeType, ext] = FORMATS.find(([type]) => MediaRecorder.isTypeSupported?.(type)) || ['', '']
  const rec = new MediaRecorder(mic.stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 48000 })
  const chunks = []
  const startedAt = performance.now()
  let endedAt = null
  const stopped = new Promise(resolve => {
    rec.onstop = () => { endedAt ??= performance.now(); resolve() }
  })
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
  rec.start(1000)

  return {
    stop: async () => {
      endedAt ??= performance.now()
      if (rec.state !== 'inactive') rec.stop()
      await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 3000))])
      const type = (rec.mimeType || mimeType || 'audio/webm').split(';')[0]
      const extension = ext || (type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : 'webm')
      return { blob: new Blob(chunks, { type }), filename: `answer.${extension}`, duration: Math.round((endedAt - startedAt) / 100) / 10 }
    },
  }
}
