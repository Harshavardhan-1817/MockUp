import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useBlocker, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { latestOf, nextToRedo, noteEarlier, redoLaunch, weakestQuestion, withReview, withStoredRedo, withSummary, withUnstoredRedo } from '../lib/attempts'
import { TYPE_LABELS, LEVEL_NAMES, SUPPORT_NAMES } from '../lib/levels'
import { howToMoveUp } from '../lib/points'
import { errorText, interviewTitle, overallScore, prefillFrom, readResult, readResults, readSession, shortDate } from '../lib/results'
import { clearSession, redoSeen } from '../lib/session'
import { useRedo } from '../lib/useRedo'
import { own, owned } from '../lib/owned'
import { LevelChip, Spinner, TopBar } from '../components/ui'
import { LoadError } from '../components/LoadError'
import { LoseDialog } from '../components/LoseDialog'
import { Attempt, MarkedQuestion } from '../components/MarkedQuestion'
import { RedoNote } from '../components/RedoNote'
import { Replay } from '../components/Replay'
import { useClips } from '../lib/clips'
import { videosOf } from '../lib/videos'
import { unlockVoice } from '../lib/voice'
import { ScoreMark } from '../components/ScoreMark'
import './Scorecard.css'

export default function Scorecard({ user }) {
  const { id } = useParams()
  const state = owned(user, useLocation().state)
  const passed = state?.interview
  if (id) return <SavedCard key={id} id={id} user={user} passed={String(passed?.id) === id ? passed : null} redone={state?.redone} />
  if (passed) return <PassedCard passed={passed} unsaved={!!state.unsaved} user={user} />
  return (
    <Shell>
      <h1>No scorecard to show</h1>
      <p className="sc-lead">Open one of your past interviews from the dashboard.</p>
      <Link className="btn btn-primary" to="/dashboard">Go to dashboard</Link>
    </Shell>
  )
}

function Shell({ children, actions }) {
  return (
    <div className="page">
      <TopBar home="/dashboard">{actions}<Link className="btn btn-quiet" to="/dashboard">Dashboard</Link></TopBar>
      <main className="wrap sc">{children}</main>
    </div>
  )
}

/** An interview that could not be saved: only this page has it. */
function PassedCard({ passed, unsaved, user }) {
  const [interview, setInterview] = useState(passed)
  return <Card interview={interview} onChange={setInterview} unsaved={unsaved} user={user} />
}

const FRESH_WAIT = 5000 // how long a reply to a questioned mark may wait for the stored interview

/** `redone` = the redo the student comes back from: {index, saved, result}, or {index, waiting} when it is not finished. */
function SavedCard({ id, user, passed, redone }) {
  const navigate = useNavigate()
  const [lostHere, setLostHere] = useState(null)
  const lost = lostHere || (redone && redone.saved !== true && !redone.waiting ? redone : null) // only this page still has it
  const anyRedo = useRedo(user.id)
  const redo = anyRedo?.interview_id === id ? anyRedo : null
  const [load, setLoad] = useState(passed ? { status: 'ready', interview: passed } : { status: 'loading' })
  const [arrived, setArrived] = useState(null) // a redo that was stored while this page was open
  const changes = useRef(0) // a copy that was asked for before the last change is out of date
  const fetchIt = useCallback(() => (
    api.interview(user.id, id)
      .then(interview => setLoad(interview ? { status: 'ready', interview } : { status: 'missing' }))
      .catch(error => setLoad(error.status === 404 || error.status === 403 ? { status: 'missing' } : { status: 'error', error }))
  ), [id, user.id])
  // Redos and questioned marks change an interview, so refresh and Back must load it
  // again instead of showing the copy in the browser history.
  const [loadFirst] = useState(!passed)
  useEffect(() => {
    if (loadFirst) fetchIt()
    else navigate({ hash: window.location.hash }, { replace: true, state: null })
  }, [loadFirst, fetchIt, navigate])

  const withLost = (interview) => (lost ? withUnstoredRedo(interview, lost) : interview)
  const change = (fn) => {
    changes.current++
    setLoad(now => (now.interview ? { ...now, interview: fn(withLost(now.interview)) } : now))
  }
  /** The interview as it is stored now, or null when it can't be had or the page changed meanwhile. */
  const getFresh = async () => {
    const asked = ++changes.current
    const fresh = await api.interview(user.id, id).catch(() => null)
    return fresh && asked === changes.current ? fresh : null
  }
  const onReview = async (asked, reply) => {
    // One mark is looked at once, so the reply can be the first decision, about words chosen in another tab.
    const fresh = reply.saved === true
      ? await Promise.race([getFresh(), new Promise(resolve => setTimeout(() => resolve(null), FRESH_WAIT))]) : null
    change(now => (fresh ? noteEarlier(fresh, asked) : withReview(now, asked, reply)))
  }

  const seenAs = useRef('')
  const followRedo = useEffectEvent(() => {
    const before = seenAs.current
    seenAs.current = redo?.state || ''
    if (redo?.state === 'stored') {
      change(now => withStoredRedo(now, redo))
      if (before && before !== 'stored') setArrived(redo)
      redoSeen(user.id)
    } else if (redo?.state === 'lost') {
      setLostHere(redo) // the student left the interview page just before the reply
      redoSeen(user.id)
    } else if (!redo && before && !['stored', 'lost'].includes(before)) {
      // Another tab stored or deleted it.
      getFresh().then(fresh => { if (fresh) change(() => fresh) })
    }
  })
  const ready = load.status === 'ready'
  useEffect(() => { if (ready) followRedo() }, [ready, redo])

  if (ready) {
    const interview = withLost(load.interview)
    const shown = !redo?.result ? interview : redo.state === 'stored' ? withStoredRedo(interview, redo) : withUnstoredRedo(interview, redo, redo.state !== 'lost')
    return <Card interview={shown} onChange={change} onReview={onReview} user={user} redone={redone} pending={redo && !['stored', 'lost'].includes(redo.state) ? redo : arrived} />
  }
  if (load.status === 'missing' && redo) return <GoneCard user={user} redo={redo} />
  return (
    <Shell>
      {load.status === 'loading' && (
        <div className="sc-loading"><Spinner label="Loading your scorecard" /><p>Loading your scorecard. If the free server was asleep, this can take up to a minute.</p></div>
      )}
      {load.status === 'missing' && (
        <>
          <h1>We couldn’t find that scorecard</h1>
          <p className="sc-lead">The link may be wrong, or the interview belongs to another account.</p>
          <Link className="btn btn-primary" to="/dashboard">Go to dashboard</Link>
        </>
      )}
      {load.status === 'error' && (
        <LoadError title="We couldn't load this scorecard" error={load.error} onRetry={() => { setLoad({ status: 'loading' }); fetchIt() }} />
      )}
      {load.status === 'error' && redo && <RedoNote user={user} redo={redo} />}
      {load.status === 'error' && lost && <p>Your redo isn’t lost. You’ll see it here when the scorecard loads, so keep this page open.</p>}
    </Shell>
  )
}

/** The interview does not exist any more, but this device still has a redo of one of its answers. */
function GoneCard({ user, redo }) {
  const a = redo.result && readResult(redo.result)
  usePrintOpen()
  return (
    <Shell>
      <header>
        <h1>This interview is gone</h1>
        <p className="sc-lead">
          {a ? 'It’s no longer on your account, so your redo can’t be stored with it. Your redo is below. Only this device has it, so print the page if you want to keep it.'
            : 'It’s no longer on your account, so a redo can’t be stored with it.'}
        </p>
      </header>
      {a ? (
        <article className="sc-q" aria-labelledby="sc-gone">
          <div className="sc-q-head">
            <div>
              <p className="sc-q-type">Your redo of question {redo.index + 1}</p>
              <h2 id="sc-gone">{a.question}</h2>
            </div>
            <ScoreMark score={a.final_score} />
          </div>
          <div className="sc-attempt"><Attempt a={a} company={redo.company_name} isNewest={false} review={() => null} /></div>
        </article>
      ) : <RedoNote user={user} redo={redo} />}
      <div className="sc-actions no-print">
        <Link className="btn btn-primary" to="/dashboard">Go to dashboard</Link>
        {a && <button className="btn btn-outline" onClick={() => window.print()}>Print or save as PDF</button>}
      </div>
    </Shell>
  )
}

/** `onChange` gets a function that changes the interview. `pending` = a redo of one of these answers that is not finished, or just was. */
function Card({ interview, onChange, onReview, unsaved, user, redone, pending }) {
  const navigate = useNavigate()
  usePrintOpen()
  const { questions, job_description: jd, interview_type: type, difficulty, role_name } = interview
  const session = readSession(interview)
  const results = readResults(interview)
  const score = overallScore(interview)
  const answered = results.filter(r => r.status !== 'not_answered').length
  const unscored = results.filter(r => r.status === 'not_scored').length
  const olderMarking = results.some(r => r.status === 'answered' && !r.rubric.length)
  const facts = [session.company_name, TYPE_LABELS[type], LEVEL_NAMES[difficulty], SUPPORT_NAMES[session.support], shortDate(interview.created_at)].filter(Boolean).join(' · ')

  const onlyHere = results.some(r => r.redos.some(x => x.unstored === 'lost'))
  // Asks before every way out inside the app, also the logo and the back button.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => onlyHere && currentLocation.pathname !== nextLocation.pathname)
  const retrySame = () => {
    unlockVoice()
    navigate('/interview', {
      state: own(user, { questions, jd, type, difficulty, role_name, jd_profile: { must_have_skills: session.must_have_skills }, support: session.support || 'practice', company_name: session.company_name, company_about: '' }),
    })
  }
  const redo = (r) => {
    unlockVoice()
    const { question, redo: launch } = redoLaunch(interview, r)
    navigate('/interview', {
      state: own(user, { redo: launch, questions: [question], jd, type, difficulty, role_name, jd_profile: { must_have_skills: session.must_have_skills }, support: 'practice', company_name: session.company_name, company_about: '' }),
    })
  }

  const redoneAt = redone ? results.findIndex(r => r.index === redone.index) : -1
  const [open, setOpen] = useState(() => {
    if (redoneAt >= 0) return [redoneAt]
    const linked = Number(/^#question-(\d+)$/.exec(window.location.hash)?.[1]) - 1
    return [results[linked] ? linked : weakestQuestion(results)]
  })
  const showQuestion = (i, behavior) => {
    const el = document.getElementById(`question-${i + 1}`)
    el?.focus({ preventScroll: true })
    el?.scrollIntoView({ behavior })
  }
  const goTo = (i) => {
    flushSync(() => setOpen(now => (now.includes(i) ? now : [...now, i])))
    showQuestion(i, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')
  }
  const [arriveAt] = useState(() => (redoneAt >= 0 || /^#question-\d+$/.test(window.location.hash) ? open[0] : -1))
  useEffect(() => {
    if (arriveAt >= 0) showQuestion(arriveAt, 'auto')
    else window.scrollTo(0, 0) // the page before it may have been scrolled down
  }, [arriveAt])

  const { clips, failed: noVideos } = useClips(user.id)
  const videos = videosOf(session.client_id, results, clips || [])
  const [watching, setWatching] = useState(null) // {id, at}: the video that was picked, and when
  const watch = (id) => {
    flushSync(() => setWatching({ id, at: Date.now() }))
    const el = document.getElementById('sc-video')
    el?.focus({ preventScroll: true })
    el?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  // The dashboard links straight to the videos, which are read a moment after the page opens.
  const read = !!clips
  useEffect(() => { if (read && window.location.hash === '#sc-video') document.getElementById('sc-video')?.scrollIntoView() }, [read])

  const nextAt = nextToRedo(results)
  const next = nextAt < 0 ? null : { n: nextAt + 1, score: results[nextAt].final_score }
  const anyRedo = results.some(r => r.redos.length)

  return (
    <Shell>
      {unsaved && <Unsaved interview={interview} user={user} />}
      {blocker.state === 'blocked' && (
        <LoseDialog title="Leave without your redo?" detail="Your last redo couldn’t be stored on your account, so only this page has it. If you go on, its answer and marks are gone. To keep them, stay here and print the page first."
          stay="Stay here" leave="Go on without it" onStay={blocker.reset} onLeave={blocker.proceed} />
      )}

      <header className="sc-head">
        <div>
          <h1>{interviewTitle(interview)}</h1>
          {facts && <p className="sc-lead">{facts}</p>}
          <div className="sc-score">
            <ScoreMark score={score} size="lg" />
            <div>
              <p aria-hidden="true">{score !== null && 'out of 10'}</p>
              <LevelChip score={score} />
            </div>
          </div>
        </div>
        {results.length > 0 && <ScoreBars results={results} onPick={goTo} />}
      </header>

      <Replay user={user} title={interviewTitle(interview)} videos={clips && videos} failed={noVideos} watching={watching} onWatch={setWatching} />

      <section className="sc-next" aria-label="Your result">
        {score === null && results.length > 0 && <p>We couldn’t score this interview. Your answers are below, and it doesn’t count towards your average.</p>}
        {score !== null && <p className="sc-up"><b>{score >= 7 ? 'How to go higher.' : 'How to move up.'}</b> {howToMoveUp(results, score)}</p>}
        {results.length > 0 && <p>You answered {answered} of {results.length} {results.length === 1 ? 'question' : 'questions'}.
          {unscored > 0 && score !== null && ` We couldn’t score ${unscored} of them, so ${unscored === 1 ? 'it is' : 'they are'} left out of the score.`}</p>}
        {anyRedo && score !== null && <p>Your overall score is the average of your first tries. Redos don’t change it.</p>}
        {olderMarking && <p className="hint">This interview was marked by an older version of MockUp, so don’t compare its score with newer ones.</p>}
      </section>

      <div className="sc-actions no-print">
        {/* starting another interview would replace answers that aren't saved yet */}
        {!unsaved && questions?.length > 0 && <button className="btn btn-primary" onClick={retrySame}>Retry same questions</button>}
        {!unsaved && <Link className="btn btn-outline" to="/setup" state={own(user, { prefill: prefillFrom(interview) })}>New questions</Link>}
        <button className="btn btn-quiet" onClick={() => window.print()}>Print or save as PDF</button>
        {!unsaved && questions?.some?.(q => q?.type === 'company') && (
          <p className="hint">A retry can’t check your facts about the company, because we don’t keep the whole About page text.</p>
        )}
      </div>

      <Coaching user={user} interview={interview} results={results} summary={session.summary} onSummary={summary => onChange(now => withSummary(now, summary))} />

      <section className="sc-questions" aria-labelledby="sc-questions">
        <h2 id="sc-questions">Your marked answers</h2>
        {results.map((r, i) => (
          <MarkedQuestion key={i} user={user} interviewId={interview.id} r={r} n={i + 1} company={session.company_name}
            open={open.includes(i)} onToggle={() => setOpen(now => (now.includes(i) ? now.filter(x => x !== i) : [...now, i]))}
            fresh={i === redoneAt} next={next} alone={results.length === 1} onNext={() => goTo(nextAt)}
            onWatch={videos.some(v => v.index === r.index && v.clip.blob) ? () => watch(videos.findLast(v => v.index === r.index && v.clip.blob && v.part === 'main')?.id ?? videos.find(v => v.index === r.index && v.clip.blob).id) : null}
            onRedo={interview.id && r.question ? () => redo(r) : null}
            onReview={onReview} pending={pending?.index === r.index ? pending : null} />
        ))}
        {!results.length && <p className="sc-lead">No answers were saved with this interview.</p>}
      </section>

      <Skills results={results} mustHave={session.must_have_skills} />
    </Shell>
  )
}

const scoreText = (r) => (r.final_score === null ? '–' : r.final_score.toFixed(1))
const scoreWords = (r) => (r.final_score === null ? 'not scored' : `${r.final_score.toFixed(1)} out of 10`)

/** One bar for each first try. A press goes to that question. */
function ScoreBars({ results, onPick }) {
  return (
    <div className="sc-bars">
      <nav className="sc-grid" aria-label="Go to a question">
        {results.map((r, i) => (
          <button key={i} onClick={() => onPick(i)}
            aria-label={`Question ${i + 1}, ${scoreWords(r)}${r.redos.length ? `, newest redo ${scoreWords(latestOf(r))}` : ''}`}>
            <span className="sc-bar">
              <b>{scoreText(r)}</b>
              <i className={r.final_score === null ? 'is-none' : r.final_score >= 7 ? 'is-ready' : ''} style={{ '--part': (r.final_score || 0) / 10 }} />
            </span>
            <span className="sc-bar-name">Q{i + 1}</span>
            {r.redos.length > 0 && <small>redo {scoreText(latestOf(r))}</small>}
          </button>
        ))}
      </nav>
      <p className="sc-key">Solid blue is 7 or more: interview ready.</p>
    </div>
  )
}

/** Opens every closed section while printing, then puts it back. */
function usePrintOpen() {
  useEffect(() => {
    let opened = []
    const before = () => {
      opened = [...document.querySelectorAll('.sc details:not([open])')]
      opened.forEach(d => { d.open = true })
    }
    const after = () => { opened.forEach(d => { d.open = false }); opened = [] }
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after) }
  }, [])
}

function Unsaved({ interview, user }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const { id: _id, created_at: _created, ...row } = interview // the server sets both
      const id = await api.saveInterview(user.id, row)
      clearSession(user.id)
      navigate(`/scorecard/${id}`, { replace: true, state: own(user, { interview: { ...interview, id } }) })
    } catch (e) {
      setError(errorText(e, 'It still didn’t save. Please try again.'))
      setBusy(false)
    }
  }

  return (
    <section className="notice notice-warn sc-unsaved no-print" aria-labelledby="sc-unsaved">
      <div>
        <h2 id="sc-unsaved">Not saved yet</h2>
        <p>This interview isn’t on your dashboard. Save it before you leave this page. After that you can redo answers and question marks.</p>
        <div role="alert">{error && <p><b>{error}</b></p>}</div>
      </div>
      <button className="btn btn-primary" onClick={save} disabled={busy}>
        {busy && <span className="spinner" aria-hidden="true" />}{busy ? 'Saving' : 'Try saving again'}
      </button>
    </section>
  )
}

function Coaching({ user, interview, results, summary, onSummary }) {
  const [unstored, setUnstored] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef(null)
  const scored = results.filter(r => r.status !== 'not_scored')
  if (!summary && !scored.some(r => r.status === 'answered')) return null

  const write = async () => {
    setBusy(true)
    setError('')
    try {
      const written = await api.summary(user.id, {
        results: scored,
        role_name: interview.role_name || 'this role',
        difficulty: interview.difficulty || 'fresher',
      })
      onSummary(written)
      heading.current?.focus()
      // An interview that isn't saved yet takes its summary along when it is saved.
      if (interview.id) api.saveSummary(user.id, interview.id, written).then(d => setUnstored(d?.saved !== true), () => setUnstored(true))
    } catch (e) {
      setError(errorText(e, 'We couldn’t write your summary. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  const focus = summary?.focus?.filter(f => f?.area) || []
  return (
    <section className={summary ? 'sheet sc-coach' : 'sheet sc-coach no-print'} aria-labelledby="sc-coach">
      <h2 id="sc-coach" ref={heading} tabIndex={-1}>Coaching summary</h2>
      {!summary && (
        <>
          <p>This interview has no summary yet. We can write one from your marked answers.</p>
          <div role="alert">{error && <p className="notice notice-bad">{error}</p>}</div>
          <button className="btn btn-outline" onClick={write} disabled={busy}>
            {busy && <span className="spinner" aria-hidden="true" />}{busy ? 'Writing your summary' : 'Write a coaching summary'}
          </button>
        </>
      )}
      {summary && (
        <>
          {summary.headline && <p className="sc-headline">{summary.headline}</p>}
          <div className="sc-coach-cols">
            {summary.strengths?.length > 0 && (
              <div>
                <h3>Keep doing</h3>
                <ul>{summary.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
              </div>
            )}
            {focus.length > 0 && (
              <div>
                <h3>Work on next</h3>
                <ol>
                  {focus.map((f, i) => (
                    <li key={i}><b>{f.area}.</b> {f.why}{f.how && <span className="sc-how">{f.how}</span>}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
          {summary.next_session && <p><b>Next session.</b> {summary.next_session}</p>}
          {unstored && <p className="hint no-print" role="status">This summary isn’t stored with the interview. Save the page as a PDF if you want to keep it.</p>}
        </>
      )}
    </section>
  )
}

function Skills({ results, mustHave }) {
  const tested = new Map()
  const fromJd = mustHave.map(s => s.toLowerCase())
  results.forEach(r => {
    if (!r.skill || r.skill.toLowerCase() === 'general') return
    const key = r.skill.toLowerCase()
    // The skill of a resume or company question may not be in the job description.
    if ((r.source === 'resume' || r.question_type === 'company') && !fromJd.includes(key)) return
    const best = tested.get(key)?.score ?? null
    const score = r.final_score === null ? best : Math.max(best ?? 0, r.final_score)
    tested.set(key, { name: tested.get(key)?.name || r.skill, score })
  })
  const untested = mustHave.filter(s => !tested.has(s.toLowerCase()))
  if (!tested.size && !untested.length) return null
  return (
    <section aria-labelledby="sc-skills">
      <h2 id="sc-skills">Skills from the job description</h2>
      {tested.size > 0 && (
        <ul className="sc-skills">
          {[...tested.values()].map(s => (
            <li key={s.name}><span>{s.name}</span><LevelChip score={s.score} /></li>
          ))}
        </ul>
      )}
      {untested.length > 0 && <p className="sc-untested"><b>Not tested this time:</b> {untested.join(', ')}. Choose “New questions” to try for these.</p>}
    </section>
  )
}
