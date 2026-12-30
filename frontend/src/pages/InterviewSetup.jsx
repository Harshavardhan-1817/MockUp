import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { LEVEL_NAMES, TYPE_LABELS } from '../lib/levels'
import { clearSession, describeUnfinished, getPref, hasProgress, loadSession, setPref } from '../lib/session'
import { MAX_CHARS, countWords, limitNote } from '../lib/limits'
import { loadResume, watchResume } from '../lib/resume'
import { own, owned } from '../lib/owned'
import { canRecord, micError, openMic } from '../lib/recorder'
import { canFilm } from '../lib/clips'
import { unlockVoice } from '../lib/voice'
import { ResumeField } from '../components/ResumeField'
import { Orb } from '../components/Orb'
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
const SUPPORT = [
  ['practice', 'Practice', 'Up to 3 hints per question. They never change your score.'],
  ['interview', 'Interview', 'No hints, and no note on why a question is asked.'],
]
// Minutes per question, from a short answer to one that uses the full time.
const MINUTES = { behavioral: [1.5, 2.5], technical: [1.5, 3.5], mixed: [1.5, 3] }
const MAX_FOLLOW_UPS = 3 // possible from 3 questions up: a closing question, which never gets one, only comes with 6 or more
const FOLLOW_UP_MINUTES = 1.5
const SHORT_JD = 30
const MAX_COMPANY = 80

const pick = (options, value, fallback) => (options.some(([id]) => id === value) ? value : fallback)

const join = (parts) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}`)

/** What the student asked for and didn't get, as one text, or null when nothing is missing. */
function noticeFor({ questions, tailored }, sent) {
  const noResume = !!sent.resume && !questions.some(q => q.source === 'resume')
  const noCompany = !!sent.company_name && !questions.some(q => q.type === 'company')
  const general = tailored === false
  if (!noResume && !noCompany && !general) return null
  const extras = [noResume && 'your resume', noCompany && sent.company_name].filter(Boolean)
  // Only backends from 3.1 say where a question came from.
  const old = extras.length > 0 && !questions.some(q => q.source)
  const later = old ? ` Questions about ${join(extras)} aren't ready on our server yet.` : ''
  const plain = questions.filter(q => q.source === 'general').length
  if (general && plain && questions.some(q => q.source === 'jd')) {
    const some = `${plain} of your ${questions.length} questions ${plain === 1 ? 'is a general one' : 'are general ones'}, not about this job.`
    return {
      text: `We couldn't write ${extras.length ? `a question about ${join(extras)}` : 'all your questions'} just now, so ${some} Try again, or start with what we have.`,
      go: extras.length ? 'Start without them' : 'Start anyway',
    }
  }
  if (general) {
    return {
      text: `We couldn't build questions from ${join(['this job description', ...(old ? [] : extras)])} just now.${later} Try again, or practise with general questions that are not about this job.`,
      go: 'Use general questions',
    }
  }
  return {
    text: old
      ? `${later.trim()} The other questions are ready. Start without them, or try again later.`
      : `We couldn't write a question about ${join(extras)} just now. The other questions are ready. Try again, or start without ${extras.length > 1 ? 'them' : 'it'}.`,
    go: 'Start without them',
  }
}

export default function InterviewSetup({ user }) {
  const navigate = useNavigate()
  const prefill = owned(user, useLocation().state)?.prefill
  const [unfinished] = useState(() => {
    const session = loadSession(user.id)
    return session?.redo && !hasProgress(session) ? null : session // a redo that was only opened is no loss
  })
  const [startNew, setStartNew] = useState(false)

  const [jd, setJd] = useState((prefill?.jd || '').slice(0, MAX_CHARS))
  const [type, setType] = useState(() => pick(TYPES, prefill?.type, 'behavioral'))
  const [difficulty, setDifficulty] = useState(() => pick(LEVELS, prefill?.difficulty, 'fresher'))
  const [count, setCount] = useState(5)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [missingJd, setMissingJd] = useState(false)
  const [resume, setResume] = useState(() => loadResume(user.id))
  const [reading, setReading] = useState(false)
  const [failedPdf, setFailedPdf] = useState('') // '', 'new' = Start must mention it, 'told'
  const [company, setCompany] = useState((prefill?.company_name || '').slice(0, MAX_COMPANY))
  const [about, setAbout] = useState('')
  const [missingName, setMissingName] = useState(false)
  const [opened, setOpened] = useState({ resume: false, company: false })
  const [support, setSupport] = useState(() => pick(SUPPORT, prefill?.support, pick(SUPPORT, getPref('support', 'practice'), 'practice')))
  const [offer, setOffer] = useState(null) // questions that miss something the student asked for: they decide
  const [server, setServer] = useState('') // '', 'waking' or 'down'

  const busyRef = useRef(false)
  const mountedRef = useRef(false)
  const launchedRef = useRef(false)
  const jdRef = useRef(null)
  const companyRef = useRef(null)
  const messageRef = useRef(null)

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

  useEffect(() => watchResume(user.id, setResume), [user.id])
  useEffect(() => { if (error || offer) { messageRef.current?.focus({ preventScroll: true }); messageRef.current?.scrollIntoView({ block: 'nearest' }) } }, [error, offer])
  useEffect(() => { if (missingName) companyRef.current?.focus() }, [missingName]) // after its section has opened

  const words = countWords(jd)
  const jdLimit = limitNote(jd.length)
  const least = Math.round(MINUTES[type][0] * count)
  const most = Math.round(MINUTES[type][1] * count + MAX_FOLLOW_UPS * FOLLOW_UP_MINUTES)
  const open = (name) => (e) => { const isOpen = e.currentTarget.open; setOpened(o => ({ ...o, [name]: isOpen })) }

  const resumeFailed = (failed) => {
    if (failed) setOpened(o => ({ ...o, resume: true })) // the reason is shown in there
    else if (failedPdf === 'told') setError('')
    setFailedPdf(failed ? 'new' : '')
  }

  // `sent` is what the questions were written from, even if the form was changed since.
  const launch = (data, sent) => {
    if (launchedRef.current) return
    launchedRef.current = true
    clearSession(user.id)
    navigate('/interview', {
      state: own(user, {
        questions: data.questions, role_name: data.role_name || prefill?.role_name || '', jd_profile: data.jd_profile || null,
        jd: sent.job_description, type: sent.interview_type, difficulty: sent.difficulty,
        support, company_name: sent.company_name || '', company_about: sent.company_about || '',
      }),
    })
  }

  const start = async (e) => {
    e?.preventDefault()
    if (busyRef.current) return
    if (!words) { setMissingJd(true); jdRef.current?.focus(); return }
    const name = company.trim().replace(/\s+/g, ' ')
    if (!name && about.trim()) {
      setOpened(o => ({ ...o, company: true }))
      setMissingName(true)
      companyRef.current?.focus()
      return
    }
    if (reading) { setError('We are still reading your resume. Wait a moment, or cancel it in the resume section.'); return }
    // Another tab may have changed or removed it a moment ago.
    const resumeNow = loadResume(user.id)
    setResume(resumeNow)
    if (failedPdf === 'new') {
      setFailedPdf('told')
      setError(resumeNow.trim()
        ? "We couldn't use the PDF you chose, so your questions will come from the resume text you already have. Check it in the resume section, or press Start interview again to go on."
        : "We couldn't use your resume PDF, so no question will be about your resume. Add it in the resume section, or press Start interview again to go on without it.")
      return
    }
    unlockVoice()
    busyRef.current = true
    setLoading(true)
    setError('')
    setOffer(null)
    const sent = {
      job_description: jd, interview_type: type, difficulty, count,
      ...(resumeNow.trim() && { resume: resumeNow }),
      ...(name && { company_name: name }),
      ...(name && about.trim() && { company_about: about }),
    }
    try {
      const data = await api.generateQuestions(user.id, sent)
      if (!mountedRef.current) return
      const notice = data?.questions?.length ? noticeFor(data, sent) : null
      if (!data?.questions?.length) setError("We didn't get any questions back. Please try again.")
      else if (notice) setOffer({ data, sent, ...notice })
      else launch(data, sent)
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
      <main className="wrap su">
        <div className="su-form">
        {unfinished && !startNew ? (
          <Unfinished session={unfinished} onResume={() => { unlockVoice(); navigate('/interview') }} onStartNew={() => setStartNew(true)} />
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

              <Extra title="Your resume" status={reading ? 'Reading your resume' : failedPdf ? "We couldn't use that PDF" : resume.trim() ? `Added, ${countWords(resume)} words` : 'Get questions about your own work'} open={opened.resume} onToggle={open('resume')}>
                <ResumeField userId={user.id} text={resume} setText={setResume} reading={reading} setReading={(on) => { setReading(on); if (!on) setError('') }} onFailed={resumeFailed} />
              </Extra>
              <Extra title="The company" status={company.trim() || 'Get a question about the company'} open={opened.company} onToggle={open('company')} last>
                <div className="field">
                  <label htmlFor="company">Company name</label>
                  <input
                    id="company" ref={companyRef} className="input" value={company} maxLength={MAX_COMPANY} autoComplete="off" aria-invalid={missingName} aria-describedby="company-hint"
                    onChange={(e) => { setCompany(e.target.value); setMissingName(false) }}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }}
                  />
                  <p id="company-hint" className="hint" role="status">
                    {missingName ? <span className="su-bad">Add the company name too, or clear the About page text.</span> : 'One of your questions will be about this company.'}
                  </p>
                </div>
                <div className="field">
                  <label htmlFor="about">Text from its About page</label>
                  <textarea
                    id="about" className="input" rows={4} value={about} maxLength={MAX_CHARS} aria-describedby="about-hint"
                    onChange={(e) => { setAbout(e.target.value); setMissingName(false) }}
                  />
                  <p id="about-hint" className="hint">
                    {about.trim() ? 'We compare what you say about the company with this text.' : "Paste it and we compare what you say with it. Without it you still get the question, but we don't check your facts."}
                    {limitNote(about.length) && <span className="su-warn"> {limitNote(about.length)}.</span>}
                  </p>
                </div>
              </Extra>

              <Choices legend="Interview type" name="type" options={TYPES} value={type} onChange={setType} />
              <Choices legend="Level" name="level" options={LEVELS} value={difficulty} onChange={setDifficulty} />

              <div className="field su-count">
                <label htmlFor="count">Number of questions</label>
                <div className="su-slider">
                  <input id="count" type="range" min={3} max={10} value={count} onChange={(e) => setCount(Number(e.target.value))} aria-valuetext={`${count} questions, about ${least} to ${most} minutes`} />
                  <output htmlFor="count">{count}</output>
                </div>
                <p className="hint">About {least} to {most} minutes, with up to {MAX_FOLLOW_UPS} short follow-up questions. You can leave and come back to it.</p>
              </div>

              <Choices legend="Help during the interview" name="support" options={SUPPORT} value={support} onChange={(v) => { setSupport(v); setPref('support', v) }} />

              <MicCheck />
              {canFilm() && <p className="hint su-video">With your camera on, your spoken answers are also recorded as videos for you to watch later. They stay in this browser and are never scored. You can switch this off in the interview.</p>}

              {server === 'waking' && <p className="notice su-gap su-server" role="status"><Spinner label="Waking" />The server is waking up. It is a free one, so this can take up to a minute.</p>}
              {server === 'down' && <p className="notice notice-warn su-gap" role="status">We can&apos;t reach the server right now. Check your connection, then try starting anyway.</p>}
              {error && <p ref={messageRef} tabIndex={-1} className="notice notice-bad su-gap su-inview" role="alert">{error}</p>}
              {offer && (
                <div ref={messageRef} tabIndex={-1} className="notice notice-warn su-gap su-inview" role="alert">
                  <p>{offer.text}</p>
                  <div className="su-row">
                    <button type="submit" className="btn btn-primary">Try again</button>
                    <button type="button" className="btn btn-outline" onClick={() => launch(offer.data, offer.sent)}>{offer.go}</button>
                  </div>
                </div>
              )}

              {!offer && (
                <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={loading}>
                  {loading ? <><Spinner label="Loading" />Writing your questions</> : 'Start interview'}
                </button>
              )}
              <p className="hint su-after" role="status">{loading ? 'This can take a little while, so keep this page open.' : 'You can answer by voice or by typing.'}</p>
            </form>
          </>
        )}
        </div>
        <div className="su-art" aria-hidden="true"><Orb /></div>
      </main>
    </div>
  )
}

function Unfinished({ session, onResume, onStartNew }) {
  const total = session.questions.length
  const answered = session.currentQ
  if (session.redo) {
    const { title, detail } = describeUnfinished(session)
    return (
      <section className="sheet su-unfinished">
        <h1>{title}</h1>
        {session.role_name && <p className="su-role">{session.role_name}</p>}
        <p>{detail}</p>
        <div className="su-row">
          <button className="btn btn-primary btn-lg" onClick={onResume}>{answered >= total ? 'Finish it' : 'Resume'}</button>
          <button className="btn btn-outline btn-lg" onClick={onStartNew}>Start new</button>
        </div>
        <p className="hint">Starting a new interview replaces this redo. Your saved interview stays as it is.</p>
      </section>
    )
  }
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

/** An optional part of the form. Closed it is one line, so the page stays short on a phone. */
function Extra({ title, status, open, onToggle, last, children }) {
  return (
    <details className={last ? 'su-extra su-extra-last' : 'su-extra'} open={open} onToggle={onToggle}>
      <summary><span><strong>{title}</strong> <small>optional</small></span><span className="su-status">{status}</span></summary>
      <div className="su-extra-in">{children}</div>
    </details>
  )
}

function Choices({ legend, name, options, value, onChange }) {
  return (
    <fieldset className="su-choices">
      <legend className="legend">{legend}</legend>
      <div className="su-options" data-options={options.length}>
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
