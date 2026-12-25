import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { LEVEL_NAMES, TYPE_LABELS } from '../lib/levels'
import { clearSession, loadSession } from '../lib/session'
import { MAX_CHARS, limitNote } from '../lib/limits'
import { own, owned } from '../lib/owned'
import { canRecord, micError, openMic } from '../lib/recorder'
import { Spinner, TopBar } from '../components/ui'
import './InterviewSetup.css'

const TYPES = [
  ['behavioral', 'Behavioral', 'How you work, using examples from your life'],
  ['technical', 'Technical', 'The skills this job asks for'],
  ['mixed', 'Mixed', 'Some of both, like most first rounds'],
]
const LEVELS = [
  ['fresher', 'Fresher', 'Student or first job'],
  ['mid', 'Mid-level', 'A few years of work'],
  ['senior', 'Senior', 'You lead people or projects'],
]
// Minutes per question, from a short answer to one that uses the full time.
const MINUTES = { behavioral: [1.5, 2.5], technical: [1.5, 3.5], mixed: [1.5, 3] }
const SHORT_JD = 30

const pick = (options, value, fallback) => (options.some(([id]) => id === value) ? value : fallback)

export default function InterviewSetup({ user }) {
  const navigate = useNavigate()
  const prefill = owned(user, useLocation().state)?.prefill
  const [unfinished] = useState(() => loadSession(user.id))
  const [startNew, setStartNew] = useState(false)

  const [jd, setJd] = useState((prefill?.jd || '').slice(0, MAX_CHARS))
  const [type, setType] = useState(() => pick(TYPES, prefill?.type, 'behavioral'))
  const [difficulty, setDifficulty] = useState(() => pick(LEVELS, prefill?.difficulty, 'fresher'))
  const [count, setCount] = useState(5)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [missingJd, setMissingJd] = useState(false)
  const [general, setGeneral] = useState(null)
  const [server, setServer] = useState('') // '', 'waking' or 'down'

  const busyRef = useRef(false)
  const mountedRef = useRef(false)
  const jdRef = useRef(null)

  useEffect(() => {
    mountedRef.current = true
    let over = false
    const slow = setTimeout(() => setServer('waking'), 3000)
    api.wake().then(ok => {
      clearTimeout(slow)
      if (!over) setServer(ok ? '' : 'down')
    })
    return () => { over = true; mountedRef.current = false; clearTimeout(slow) }
  }, [])

  const words = jd.trim() ? jd.trim().split(/\s+/).length : 0
  const jdLimit = limitNote(jd.length)
  const [least, most] = MINUTES[type].map(m => Math.round(m * count))

  const launch = (data) => {
    clearSession(user.id)
    navigate('/interview', {
      state: own(user, { questions: data.questions, role_name: data.role_name || prefill?.role_name || '', jd_profile: data.jd_profile || null, jd, type, difficulty }),
    })
  }

  const start = async (e) => {
    e?.preventDefault()
    if (busyRef.current) return
    if (!words) { setMissingJd(true); jdRef.current?.focus(); return }
    busyRef.current = true
    setLoading(true)
    setError('')
    setGeneral(null)
    try {
      const data = await api.generateQuestions(user.id, { job_description: jd, interview_type: type, difficulty, count })
      if (!mountedRef.current) return
      if (!data?.questions?.length) setError("We didn't get any questions back. Please try again.")
      else if (data.tailored === false) setGeneral(data) // the student decides, we don't swap them in quietly
      else launch(data)
    } catch (err) {
      if (mountedRef.current) setError(err.message)
    } finally {
      busyRef.current = false
      if (mountedRef.current) setLoading(false)
    }
  }

  return (
    <div className="page">
      <TopBar home="/dashboard"><Link className="btn btn-quiet" to="/dashboard">Dashboard</Link></TopBar>
      <main className="wrap wrap-narrow su">
        {unfinished && !startNew ? (
          <Unfinished session={unfinished} onResume={() => navigate('/interview')} onStartNew={() => setStartNew(true)} />
        ) : (
          <>
            <h1>Set up your interview</h1>
            <p className="su-lead">Paste the job you want. Your questions come from what it asks for.</p>
            {prefill?.role_name && <p className="notice su-gap">Practising again for {prefill.role_name}. Change anything you like.</p>}

            <form onSubmit={start} noValidate>
              <div className="field">
                <label htmlFor="jd">Job description</label>
                <textarea
                  id="jd" ref={jdRef} className="input su-jd" value={jd} maxLength={MAX_CHARS} rows={9} aria-describedby="jd-hint" aria-invalid={missingJd}
                  onChange={(e) => { setJd(e.target.value); setMissingJd(false) }}
                  placeholder="Paste everything: responsibilities, skills and requirements."
                />
                <p id="jd-hint" className="hint" role="status">
                  {missingJd ? <span className="su-bad">Paste a job description first. Any job post you would apply to works.</span>
                    : !words ? 'From LinkedIn, Naukri, a college placement notice or anywhere else.'
                      : words < SHORT_JD ? <span className="su-warn">{words} {words === 1 ? 'word' : 'words'}. Paste the full job description for better questions.</span>
                        : <>{words} words{jdLimit && <span className="su-warn"> ({jdLimit})</span>}</>}
                </p>
              </div>

              <Choices legend="Interview type" name="type" options={TYPES} value={type} onChange={setType} />
              <Choices legend="Level" name="level" options={LEVELS} value={difficulty} onChange={setDifficulty} />

              <div className="field su-count">
                <label htmlFor="count">Number of questions</label>
                <div className="su-slider">
                  <input id="count" type="range" min={3} max={10} value={count} onChange={(e) => setCount(Number(e.target.value))} aria-valuetext={`${count} questions, about ${least} to ${most} minutes`} />
                  <output htmlFor="count">{count}</output>
                </div>
                <p className="hint">About {least} to {most} minutes. You can leave and come back to it.</p>
              </div>

              <MicCheck />

              {server === 'waking' && <p className="notice su-gap su-server" role="status"><Spinner label="Waking" />The server is waking up. It is a free one, so this can take up to a minute.</p>}
              {server === 'down' && <p className="notice notice-warn su-gap" role="status">We can&apos;t reach the server right now. Check your connection, then try starting anyway.</p>}
              {error && <p className="notice notice-bad su-gap" role="alert">{error}</p>}
              {general && (
                <div className="notice notice-warn su-gap" role="alert">
                  <p>We couldn&apos;t build questions from this job description just now. Try again, or practise with general questions that are not about this job.</p>
                  <div className="su-row">
                    <button type="submit" className="btn btn-primary">Try again</button>
                    <button type="button" className="btn btn-outline" onClick={() => launch(general)}>Use general questions</button>
                  </div>
                </div>
              )}

              {!general && (
                <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={loading}>
                  {loading ? <><Spinner label="Loading" />Writing your questions</> : 'Start interview'}
                </button>
              )}
              <p className="hint su-after" role="status">{loading ? 'Reading the job description. This can take a little while, so keep this page open.' : 'You can answer by voice or by typing.'}</p>
            </form>
          </>
        )}
      </main>
    </div>
  )
}

function Unfinished({ session, onResume, onStartNew }) {
  const total = session.questions.length
  const answered = session.currentQ
  return (
    <section className="sheet su-unfinished">
      <h1>You have an unfinished interview</h1>
      <p className="su-role">{session.role_name || 'Interview'}</p>
      <p>
        {TYPE_LABELS[session.type]}, {LEVEL_NAMES[session.difficulty]}.{' '}
        {answered >= total ? 'You answered every question, but the results were not saved yet.'
          : answered ? `You answered ${answered} of ${total} questions.` : `${total} questions, none answered yet.`}
      </p>
      <div className="su-row">
        <button className="btn btn-primary btn-lg" onClick={onResume}>{answered >= total ? 'Finish it' : 'Resume'}</button>
        <button className="btn btn-outline btn-lg" onClick={onStartNew}>Start new</button>
      </div>
      <p className="hint">Starting a new interview replaces this one.</p>
    </section>
  )
}

function Choices({ legend, name, options, value, onChange }) {
  return (
    <fieldset className="su-choices">
      <legend className="legend">{legend}</legend>
      <div className="su-options">
        {options.map(([id, title, detail]) => (
          <label key={id} className="su-option">
            <input type="radio" name={name} value={id} checked={value === id} onChange={() => onChange(id)} />
            <span><strong>{title}</strong><small>{detail}</small></span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function MicCheck() {
  const [state, setState] = useState('off') // off, opening, on
  const [heard, setHeard] = useState(false)
  const [silent, setSilent] = useState(false)
  const [error, setError] = useState('')
  const micRef = useRef(null)
  const barRef = useRef(null)
  const goneRef = useRef(false)

  useEffect(() => {
    goneRef.current = false
    return () => { goneRef.current = true; micRef.current?.close() }
  }, [])

  useEffect(() => {
    if (state !== 'on') return
    const tick = setInterval(() => {
      const mic = micRef.current
      if (barRef.current) barRef.current.style.transform = `scaleX(${mic.level()})`
      if (mic.heard) setHeard(true)
      setSilent(mic.silentFor(5))
    }, 60)
    return () => clearInterval(tick)
  }, [state])

  const check = async () => {
    setError('')
    setHeard(false)
    setState('opening')
    try {
      const mic = await openMic()
      if (goneRef.current) { mic.close(); return }
      micRef.current = mic
      setState('on')
    } catch (err) {
      setError(micError(err).replace('type your answer', 'type your answers'))
      setState('off')
    }
  }
  const stop = () => { micRef.current?.close(); micRef.current = null; setState('off') }

  if (!canRecord()) return <p className="notice su-gap">This browser can&apos;t record sound. You can still type your answers.</p>

  return (
    <div className="su-mic">
      <div>
        <p className="legend">Microphone</p>
        <p className={`hint ${error || (silent && !heard) ? 'su-bad' : heard ? 'su-good' : ''}`} role="status">
          {error || (state === 'opening' ? 'Allow the microphone if your browser asks.'
            : heard ? 'We can hear you.'
              : state === 'on' ? (silent ? "We can't hear you. Check your microphone." : 'Say a few words.')
                : 'Check that it works before you start.')}
        </p>
      </div>
      <button type="button" className="btn btn-outline" onClick={state === 'on' ? stop : check} disabled={state === 'opening'}>
        {state === 'on' ? 'Stop' : heard ? 'Check again' : 'Check microphone'}
      </button>
      {state === 'on' && <div className="su-level" aria-hidden="true"><span ref={barRef} /></div>}
    </div>
  )
}
