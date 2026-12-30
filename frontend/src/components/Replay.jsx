import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { canFilm, deleteClips } from '../lib/clips'
import { LoseDialog } from './LoseDialog'
import './Replay.css'

const clock = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`

function download(video, title) {
  const url = URL.createObjectURL(video.clip.blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${`${title} ${video.name}`.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').slice(0, 80)}.${video.clip.blob.type.includes('mp4') ? 'mp4' : 'webm'}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

/** The interview played back, one answer after the other. `videos` is null while they are read. `watching` = {id, at} once the student picked a video. */
export function Replay({ user, title, videos, failed, watching, onWatch }) {
  const [asking, setAsking] = useState(false)
  const [notDeleted, setNotDeleted] = useState(false)
  const kept = (videos || []).filter(v => v.clip.blob)
  if (failed) return <p className="notice notice-bad no-print" role="status">We couldn’t open the videos saved in this browser. Refresh the page to try again.</p>
  if (!videos) return null
  if (!videos.length) return (
    <section className="rp no-print" id="sc-video" tabIndex={-1} aria-labelledby="rp-title">
      <h2 id="rp-title">Watch your interview</h2>
      <p><b>{canFilm() ? 'There is no video of this interview in this browser.' : 'This browser can’t record video.'}</b> {canFilm() && 'That happens when:'}</p>
      {canFilm() && (
        <ul className="rp-why">
          <li>you typed your answers, or the camera or video recording was off</li>
          <li>you did the interview in another browser or on another device</li>
          <li>you did it before MockUp could record video, on 30 December 2026</li>
          <li>the videos were deleted, or cleared by the browser</li>
        </ul>
      )}
      {canFilm() && <p>To get a video, keep your camera on and answer aloud. A red REC mark shows while it records.</p>}
    </section>
  )
  const now = kept.find(v => v.id === watching?.id) || kept[0]
  const next = kept[kept.indexOf(now) + 1]

  const remove = async () => {
    setAsking(false)
    const ids = videos.map(v => v.id)
    setNotDeleted(!await deleteClips(user.id, c => ids.includes(c.id)))
  }

  return (
    <section className="rp no-print" id="sc-video" tabIndex={-1} aria-labelledby="rp-title">
      <h2 id="rp-title">Watch your interview</h2>
      <div className="rp-in">
        {now && (
          <div>
            <Player video={now} picked={watching?.at || 0} onEnd={() => next && onWatch({ id: next.id, at: Date.now() })} />
            <p className="rp-now">{now.question || now.name}</p>
          </div>
        )}
        <ol className="rp-list">
          {videos.map(v => (
            <li key={v.id}>
              {v.clip.blob
                ? <button aria-current={v === now || undefined} onClick={() => onWatch({ id: v.id, at: Date.now() })}>{v.name}{' '}<span>{clock(v.clip.seconds)}</span></button>
                : <p>{v.name}: this video couldn’t be saved.</p>}
            </li>
          ))}
        </ol>
      </div>
      {now && (
        <div className="rp-row">
          <button className="btn btn-outline" onClick={() => download(now, title)}>Download this video</button>
          <button className="btn btn-quiet" onClick={() => setAsking(true)}>Delete these videos</button>
        </div>
      )}
      <div role="alert">{notDeleted && <p className="notice notice-bad">We couldn’t delete them. Please try again.</p>}</div>
      {now && <p className="hint">These videos are only in this browser, so you won’t see them on another device. Your browser can clear them, so download the ones you want to keep. They don’t count towards your score.</p>}
      {asking && (
        <LoseDialog title="Delete the videos of this interview?" detail="They are only in this browser, so they can’t be brought back. Your answers and scores stay."
          stay="Keep them" leave="Delete videos" onStay={() => setAsking(false)} onLeave={remove} />
      )}
    </section>
  )
}

/** One player for all videos: phones only let one that was started by hand go on with the next. `picked` = when the student chose this video, or 0. */
function Player({ video, picked, onEnd }) {
  const ref = useRef(null)
  const measuredRef = useRef(false)
  const [broken, setBroken] = useState('') // the id of a video that can't be played
  const name = `${video.id}-${video.clip.createdAt}` // the blob is a new object each time the videos are read
  const newUrl = useEffectEvent(() => URL.createObjectURL(video.clip.blob))
  useEffect(() => {
    const el = ref.current
    const url = newUrl()
    measuredRef.current = false
    const start = () => { measuredRef.current = true; if (picked) el.play().catch(() => {}) } // a browser that says no still shows the play button
    // Recorded files often don't say how long they are. Jumping to the end makes the browser find out, so the student can seek.
    const measured = () => {
      if (!Number.isFinite(el.duration)) return
      el.removeEventListener('durationchange', measured)
      el.currentTime = 0
      start()
    }
    const loaded = () => {
      if (Number.isFinite(el.duration)) { start(); return }
      el.addEventListener('durationchange', measured)
      el.currentTime = 1e101
    }
    el.addEventListener('loadedmetadata', loaded, { once: true })
    el.src = url
    return () => {
      el.removeEventListener('loadedmetadata', loaded)
      el.removeEventListener('durationchange', measured)
      el.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [name, picked])
  return (
    <>
      <video ref={ref} controls playsInline aria-label={`Your answer to ${video.name}`} onError={() => setBroken(video.id)}
        onEnded={() => { if (measuredRef.current && ref.current.ended) onEnd() }} />
      {broken === video.id && <p className="notice notice-bad" role="alert">This browser can’t play this video. Download it and open it in another app.</p>}
    </>
  )
}
