import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api } from '../lib/api'
import { TYPE_LABELS, LEVEL_NAMES, SUPPORT_NAMES, levelFor } from '../lib/levels'
import { markUp } from '../lib/markup'
import { errorText, interviewTitle, overallScore, prefillFrom, readResults, readSession, shortDate } from '../lib/results'
import { clearSession } from '../lib/session'
import { own, owned } from '../lib/owned'
import { LevelChip, Spinner, TopBar } from '../components/ui'
import { Checklist } from '../components/Checklist'
import { CompanyCheck } from '../components/CompanyCheck'
import { LoadError } from '../components/LoadError'
import { LooseNotes, MarkedAnswer } from '../components/MarkedAnswer'
import { ScoreMark } from '../components/ScoreMark'
import './Scorecard.css'

export default function Scorecard({ user }) {
  const { id } = useParams()
  const state = owned(user, useLocation().state)
  const passed = state?.interview
  if (passed && (!id || String(passed.id) === id)) {
    return <Card key={id || 'new'} interview={passed} unsaved={!id && !!state.unsaved} user={user} />
  }
  if (id) return <LoadCard key={id} id={id} user={user} />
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

function LoadCard({ id, user }) {
  const [load, setLoad] = useState({ status: 'loading' })
  const fetchIt = useCallback(() => (
    api.interview(user.id, id)
      .then(interview => setLoad(interview ? { status: 'ready', interview } : { status: 'missing' }))
      .catch(error => setLoad(error.status === 404 || error.status === 403 ? { status: 'missing' } : { status: 'error', error }))
  ), [id, user.id])
  useEffect(() => { fetchIt() }, [fetchIt])

  if (load.status === 'ready') return <Card interview={load.interview} user={user} />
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
    </Shell>
  )
}

function Card({ interview, unsaved, user }) {
  const navigate = useNavigate()
  usePrintOpen()
  const { questions, job_description: jd, interview_type: type, difficulty, role_name } = interview
  const session = readSession(interview)
  const results = readResults(interview)
  const score = overallScore(interview)
  const level = levelFor(score)
  const answered = results.filter(r => r.status !== 'not_answered').length
  const unscored = results.filter(r => r.status === 'not_scored').length
  const olderMarking = results.some(r => r.status === 'answered' && !r.rubric.length)
  const facts = [session.company_name, TYPE_LABELS[type], LEVEL_NAMES[difficulty], SUPPORT_NAMES[session.support], shortDate(interview.created_at)].filter(Boolean).join(' · ')

  const retrySame = () => navigate('/interview', {
    state: own(user, { questions, jd, type, difficulty, role_name, jd_profile: { must_have_skills: session.must_have_skills }, support: session.support || 'practice', company_name: session.company_name, company_about: '' }),
  })
  const goTo = (i) => {
    const el = document.getElementById(`question-${i + 1}`)
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.focus({ preventScroll: true })
    el.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' })
  }

  return (
    <Shell>
      {unsaved && <Unsaved interview={interview} user={user} />}

      <header className="sc-head">
        <div>
          <h1>{interviewTitle(interview)}</h1>
          {facts && <p className="sc-lead">{facts}</p>}
        </div>
        <div className="sc-score">
          <ScoreMark score={score} size="lg" />
          <div>
            <p aria-hidden="true">{score !== null && 'out of 10'}</p>
            <LevelChip score={score} />
          </div>
        </div>
      </header>

      <section className="sc-next" aria-label="Your result">
        {score === null && results.length > 0 && <p>We couldn’t score this interview. Your answers are below, and it doesn’t count towards your average.</p>}
        {score !== null && <p><b>{score >= 7 ? 'How to stay there.' : 'How to move up.'}</b> {level.next}</p>}
        {results.length > 0 && <p>You answered {answered} of {results.length} {results.length === 1 ? 'question' : 'questions'}.
          {unscored > 0 && score !== null && ` We couldn’t score ${unscored} of them, so ${unscored === 1 ? 'it is' : 'they are'} left out of the score.`}</p>}
        {olderMarking && <p className="hint">This interview was marked by an older version of MockUp, so don’t compare its score with newer ones.</p>}
      </section>

      {results.length > 0 && (
        <nav className="sc-grid" aria-label="Go to a question">
          {results.map((r, i) => (
            <button key={i} onClick={() => goTo(i)}
              aria-label={`Question ${i + 1}, ${r.final_score === null ? 'not scored' : `${r.final_score.toFixed(1)} out of 10`}`}>
              <span>Q{i + 1}</span>
              <b>{r.final_score === null ? '–' : r.final_score.toFixed(1)}</b>
            </button>
          ))}
        </nav>
      )}

      <div className="sc-actions no-print">
        {/* starting another interview would replace answers that aren't saved yet */}
        {!unsaved && questions?.length > 0 && <button className="btn btn-primary" onClick={retrySame}>Retry same questions</button>}
        {!unsaved && <Link className="btn btn-outline" to="/setup" state={own(user, { prefill: prefillFrom(interview) })}>New questions</Link>}
        <button className="btn btn-quiet" onClick={() => window.print()}>Print or save as PDF</button>
        {!unsaved && questions?.some?.(q => q?.type === 'company') && (
          <p className="hint">A retry can’t check your facts about the company, because we don’t keep the whole About page text.</p>
        )}
      </div>

      <Coaching user={user} interview={interview} results={results} saved={session.summary} />
      <Skills results={results} mustHave={session.must_have_skills} />

      <section aria-labelledby="sc-questions">
        <h2 id="sc-questions">Your marked answers</h2>
        {results.map((r, i) => <Question key={i} r={r} n={i + 1} company={session.company_name} />)}
        {!results.length && <p className="sc-lead">No answers were saved with this interview.</p>}
      </section>
    </Shell>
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
        <p>This interview isn’t on your dashboard. Save it before you leave this page.</p>
        <div role="alert">{error && <p><b>{error}</b></p>}</div>
      </div>
      <button className="btn btn-primary" onClick={save} disabled={busy}>
        {busy && <span className="spinner" aria-hidden="true" />}{busy ? 'Saving' : 'Try saving again'}
      </button>
    </section>
  )
}

function Coaching({ user, interview, results, saved }) {
  const [summary, setSummary] = useState(saved || null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef(null)
  const scored = results.filter(r => r.status !== 'not_scored')
  if (!summary && !scored.some(r => r.status === 'answered')) return null

  const write = async () => {
    setBusy(true)
    setError('')
    try {
      setSummary(await api.summary(user.id, {
        results: scored,
        role_name: interview.role_name || 'this role',
        difficulty: interview.difficulty || 'fresher',
      }))
      heading.current?.focus()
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
          {!saved && <p className="hint no-print">This summary isn’t stored with the interview. Save the page as a PDF if you want to keep it.</p>}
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

function Question({ r, n, company }) {
  const covered = r.rubric.filter(i => i.status === 'present').length
  const facts = [TYPE_LABELS[r.question_type], r.skill && r.skill.toLowerCase() !== 'general' && r.question_type !== 'company' && r.skill, r.source === 'resume' && 'From your resume'].filter(Boolean)
  const blank = r.status === 'not_answered'
  const good = r.strengths.length || !r.old.good ? r.strengths : [{ quote: '', why: r.old.good }]
  const fixes = r.fixes.length || !r.old.missing ? r.fixes : [{ quote: '', issue: r.old.missing, fix: '' }]
  const markup = markUp([r.answer, r.follow_up?.answer], { strengths: good, fixes })
  const noteFor = (i) => markup.notes.find(m => m.kind === 'fix' && m.index === i)
  const nextStep = r.next_step || r.old.tip

  return (
    <article className="sc-q" id={`question-${n}`} tabIndex={-1} aria-labelledby={`q-title-${n}`}>
      <div className="sc-q-head">
        <div>
          <p className="sc-q-type">Question {n}{facts.length > 0 && ` · ${facts.join(' · ')}`}</p>
          <h3 id={`q-title-${n}`}>{r.question || 'This question wasn’t saved'}</h3>
        </div>
        <ScoreMark score={r.final_score} />
      </div>

      {r.status === 'not_scored' && <p className="notice">We couldn’t score this one. It doesn’t count towards your average.</p>}
      {blank && (
        <p className="notice">{r.answer
          ? 'This answer was too short to mark, so it scores 0. A few honest sentences can earn more.'
          : 'You left this one blank, so it scores 0. That’s fine for practice. A few honest sentences can earn more.'}</p>
      )}
      {r.status === 'answered' && (r.where_you_are || r.old.note) && <p>{r.where_you_are || r.old.note}</p>}

      {r.answer
        ? <MarkedAnswer segments={markup.parts[0]} notes={markup.notes.filter(m => m.part === 0)} strengths={good} fixes={fixes} />
        : !blank && <p className="hint">The words of this answer weren’t saved.</p>}
      {r.follow_up && (
        <section className="sc-follow" aria-label="Follow-up question">
          <h4>Follow-up: {r.follow_up.question}</h4>
          {r.follow_up.answer
            ? <MarkedAnswer segments={markup.parts[1]} notes={markup.notes.filter(m => m.part === 1)} strengths={good} fixes={fixes} />
            : <p className="hint">You skipped this one. That doesn’t lower your score.</p>}
        </section>
      )}
      {(r.answer || r.follow_up?.answer) && <LooseNotes strengths={good} notes={markup.notes} />}
      {!r.answer && !r.follow_up?.answer && !blank && good.map((s, i) => s.why && <p key={i}><b>Good.</b> {s.why}</p>)}

      {fixes.length > 0 && (
        <div>
          <h4>What to fix first</h4>
          <ol className="sc-fixes">
            {/* a fix marked on the answer already says what is wrong in its note */}
            {fixes.map((f, i) => (noteFor(i) && f.fix
              ? <li key={i}>{f.fix} <span>See note {noteFor(i).n} on your {noteFor(i).part ? 'follow-up answer' : 'answer'}.</span></li>
              : <li key={i}><b>{f.issue}</b>{f.fix && <span>{f.fix}</span>}</li>
            ))}
          </ol>
        </div>
      )}
      {nextStep && <div><h4>Next time</h4><p>{nextStep}</p></div>}

      {r.question_type === 'company' && r.status === 'answered' && <CompanyCheck company={company} items={r.company_check} />}
      {r.hints_used > 0 && <p className="hint">You used {r.hints_used} {r.hints_used === 1 ? 'hint' : 'hints'} on this question. Hints don’t change your score.</p>}

      <div className="sc-more">
        {r.rubric.length > 0 && !blank && (
          <details>
            <summary>Checklist <span>{covered} of {r.rubric.length} fully covered</span></summary>
            <Checklist items={r.rubric} />
          </details>
        )}
        {blank && r.rubric.length > 0 && (
          <details>
            <summary>What a good answer covers</summary>
            <ul className="sc-bullets">{r.rubric.map((i, k) => <li key={k}>{i.label}</li>)}</ul>
          </details>
        )}
        {r.improved_answer && (
          <details>
            <summary>Your answer, improved</summary>
            <p className="sc-improved"><Brackets text={r.improved_answer} /></p>
            <p className="hint">An AI wrote this from your answer, so keep only what is true.{r.improved_answer.includes('[') && ' Words in [brackets] are facts only you know. Fill them in with what really happened.'}</p>
          </details>
        )}
        {!r.improved_answer && r.old.ideal && (
          <details>
            <summary>What a strong answer includes</summary>
            <p className="sc-improved">{r.old.ideal}</p>
          </details>
        )}
        {r.tips.length > 0 && (
          <details>
            <summary>How you said it <span>not part of your score</span></summary>
            <ul className="sc-bullets">{r.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>
            {r.follow_up?.answer && <p className="hint">This is about your first answer, not the follow-up.</p>}
          </details>
        )}
      </div>
    </article>
  )
}

function Brackets({ text }) {
  return text.split(/(\[[^\]]+\])/).map((part, i) => (part.startsWith('[') ? <span key={i} className="sc-gap">{part}</span> : part))
}
