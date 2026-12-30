import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { TYPE_LABELS, LEVEL_NAMES } from '../lib/levels'
import { interviewTitle, overallScore, prefillFrom, readSession, shortDate } from '../lib/results'
import { signOut } from '../lib/authErrors'
import { own } from '../lib/owned'
import { clearSession, loadSession } from '../lib/session'
import { useRedo } from '../lib/useRedo'
import { deleteClips, deleteInterviewClips, sizeText, useClips } from '../lib/clips'
import { LevelChip, Spinner, TopBar } from '../components/ui'
import { Orb } from '../components/Orb'
import { LoadError } from '../components/LoadError'
import { LoseDialog } from '../components/LoseDialog'
import { ScoreChart } from '../components/ScoreChart'
import './Dashboard.css'

const TYPES = ['all', 'technical', 'behavioral', 'mixed']
const CHART_LIMIT = 20

function nameOf(user) {
  const meta = user.user_metadata || {}
  const name = meta.name || meta.full_name || (user.email || '').split('@')[0]
  return name ? name[0].toUpperCase() + name.slice(1) : 'there'
}

export default function Dashboard({ user }) {
  const [state, setState] = useState({ status: 'loading' })
  const [problem, setProblem] = useState('')
  const [filter, setFilter] = useState('all')
  const { clips } = useClips(user.id)
  const kept = clips?.filter(c => c.blob) || []
  const filmed = new Set(kept.map(c => c.interview))

  const load = useCallback(() => (
    api.history(user.id)
      .then(rows => setState({
        status: 'ready',
        rows: rows.map(interview => ({
          id: interview.id,
          interview,
          score: overallScore(interview),
          title: interviewTitle(interview),
          date: shortDate(interview.created_at),
        })),
      }))
      .catch(error => setState({ status: 'error', error }))
  ), [user.id])

  useEffect(() => { load() }, [load])

  const retry = () => { setState({ status: 'loading' }); load() }
  const rows = state.rows || []
  const scored = rows.filter(r => r.score !== null)
  const average = scored.length ? scored.reduce((sum, r) => sum + r.score, 0) / scored.length : null
  const best = scored.length ? Math.max(...scored.map(r => r.score)) : null
  const list = filter === 'all' ? rows : rows.filter(r => r.interview.interview_type === filter)

  return (
    <div className="page">
      <TopBar home="/dashboard">
        {/* App.jsx sends signed-out users to the login page */}
        <button className="btn btn-quiet" onClick={async () => setProblem(await signOut())}>Sign out</button>
        {rows.length > 0 && <Link className="btn btn-primary" to="/setup">New interview</Link>}
      </TopBar>

      <main className="wrap db">
        <h1>Hi, {nameOf(user)}</h1>
        <div role="alert" className="db-alert">{problem && <p className="notice notice-bad">{problem}</p>}</div>
        <Unfinished userId={user.id} />

        {state.status === 'loading' && <Loading />}
        {state.status === 'error' && <LoadError title="We couldn't load your past interviews" error={state.error} onRetry={retry} />}

        {state.status === 'ready' && rows.length === 0 && (
          <section className="db-empty">
            <div>
              <h2>No interviews yet</h2>
              <p>Paste a job description and answer a few questions. Your marked answers will be saved here.</p>
              <Link className="btn btn-primary btn-lg" to="/setup">Start your first interview</Link>
            </div>
            <Orb />
          </section>
        )}

        {rows.length > 0 && (
          <>
            <section className={scored.length > 1 ? 'db-scores db-progress' : 'db-scores'} aria-labelledby="db-scores">
              <div>
                <h2 id="db-scores" className="sr-only">Your scores</h2>
                <dl className="db-stats">
                  <div><dt>Average</dt><dd>{average === null ? 'Not scored yet' : <>{average.toFixed(1)} <small>out of 10</small></>}</dd></div>
                  <div><dt>Best</dt><dd>{best === null ? 'Not scored yet' : <>{best.toFixed(1)} <small>out of 10</small></>}</dd></div>
                  <div><dt>Interviews done</dt><dd>{rows.length}</dd></div>
                </dl>
              </div>
              {scored.length > 1 && (
                <div className="db-chart">
                  <h3>{scored.length > CHART_LIMIT ? `Your last ${CHART_LIMIT} scores` : 'Your scores over time'}</h3>
                  <p className="db-goal">7 or more means interview ready</p>
                  <ScoreChart points={scored.slice(0, CHART_LIMIT).reverse()} user={user} />
                </div>
              )}
            </section>

            <section aria-labelledby="db-past">
              <div className="db-head">
                <h2 id="db-past">Past interviews</h2>
                <div className="db-filter" role="group" aria-label="Show interviews by type">
                  {TYPES.map(t => (
                    <button key={t} aria-pressed={filter === t} onClick={() => setFilter(t)}>
                      {t === 'all' ? 'All' : TYPE_LABELS[t]}
                    </button>
                  ))}
                </div>
              </div>
              {list.length
                ? <ul className="db-list">{list.map(row => <Row key={row.id} row={row} user={user} filmed={filmed.has(readSession(row.interview).client_id)} />)}</ul>
                : <p className="db-none">You haven’t done a {filter} interview yet.</p>}
            </section>
          </>
        )}
        <Videos userId={user.id} kept={kept} />
      </main>
    </div>
  )
}

function Row({ row: { id, interview, score, title, date }, user, filmed }) {
  const count = interview.questions?.length || interview.results?.length || 0
  const facts = [
    readSession(interview).company_name,
    TYPE_LABELS[interview.interview_type],
    LEVEL_NAMES[interview.difficulty],
    count > 0 && `${count} ${count === 1 ? 'question' : 'questions'}`,
    date,
  ].filter(Boolean)
  return (
    <li>
      <div className="db-role">
        <Link to={`/scorecard/${id}`} state={own(user, { interview })}>{title}</Link>
        <p>{facts.join(' · ')}</p>
        {filmed && <Link className="db-watch" to={`/scorecard/${id}#sc-video`} state={own(user, { interview })}><span aria-hidden="true">▶</span> Watch video<span className="sr-only"> of {title}</span></Link>}
      </div>
      <div className="db-score">
        {score !== null && <b>{score.toFixed(1)}<span className="sr-only"> out of 10</span></b>}
        <LevelChip score={score} />
      </div>
      <Link className="btn btn-outline" to="/setup" state={own(user, { prefill: prefillFrom(interview) })} aria-label={`Practise again: ${title}`}>Practise again</Link>
    </li>
  )
}

function Unfinished({ userId }) {
  const redo = useRedo(userId)
  const [session, setSession] = useState(() => loadSession(userId))
  const discard = () => {
    deleteInterviewClips(userId, loadSession(userId)?.client_id)
    clearSession(userId)
    setSession(null)
  }
  if (redo) return <UnfinishedRedo redo={redo} onDiscard={discard} />
  if (!session?.questions?.length || session.redo) return null // a redo that was only opened is nothing to finish

  const total = session.questions.length
  const at = (session.currentQ || 0) + 1
  const place = at > total ? 'all questions answered, results not opened yet' : `question ${at} of ${total}`
  return (
    <ResumeBox title="Continue your interview" text={`${interviewTitle(session)}, ${place}. ${startedOn(session)}`}
      ask="Discard this interview?" warning="Your answers so far will be deleted. This can’t be undone." onDiscard={discard}>
      <Link className="btn btn-primary" to="/interview">Continue</Link>
    </ResumeBox>
  )
}

const startedOn = ({ startedAt }) => `Started ${shortDate(startedAt).toLowerCase() || 'earlier'}.`

const REDO_PLACE = { draft: 'not submitted yet', marking: 'being marked now', storing: 'being stored now', offline: 'waiting for a connection', unmarked: 'not marked yet' }

function UnfinishedRedo({ redo, onDiscard }) {
  const which = `Redo of question ${redo.index + 1} from ${interviewTitle(redo)}`
  const card = `/scorecard/${redo.interview_id}`
  if (['stored', 'lost'].includes(redo.state)) return (
    <ResumeBox title="Your redo is marked" text={`${which}. ${redo.state === 'stored' ? 'It’s stored with the interview.' : 'It couldn’t be stored on your account, so read it before you close or refresh this page.'}`}><Link className="btn btn-primary" to={`${card}#question-${redo.index + 1}`}>See the result</Link></ResumeBox>
  )
  const gone = redo.state === 'gone'
  return (
    <ResumeBox title={gone ? 'Your redo is still on this device' : 'Finish your redo'}
      text={gone ? `${which}. That interview is no longer on your account, so the redo can’t be stored with it. You can still read it.`
        : `${which}, ${REDO_PLACE[redo.state] || 'answered, not stored yet'}. ${startedOn(redo)}`}
      ask="Discard this redo?" warning={`Your new answer will be deleted.${gone ? ' This can’t be undone.' : ' The interview it belongs to stays as it is.'}`} onDiscard={onDiscard}>
      {gone ? <Link className="btn btn-primary" to={card}>See your redo</Link> : <Link className="btn btn-primary" to="/interview">Continue</Link>}
    </ResumeBox>
  )
}

/** `children` = the way on. Discarding asks first. */
function ResumeBox({ title, text, ask, warning, onDiscard, children }) {
  const [asking, setAsking] = useState(false)
  return (
    <section className="notice db-resume" aria-labelledby="db-resume">
      <div>
        <h2 id="db-resume">{asking ? ask : title}</h2>
        <p>{asking ? warning : text}</p>
      </div>
      <div className="db-actions">
        {asking
          ? <>
              <button className="btn btn-outline" onClick={() => setAsking(false)} autoFocus>Keep it</button>
              <button className="btn btn-red" onClick={onDiscard}>Discard</button>
            </>
          : <>
              {onDiscard && <button className="btn btn-quiet" onClick={() => setAsking(true)}>Discard</button>}
              {children}
            </>}
      </div>
    </section>
  )
}

/** How much room the interview videos take in this browser, and the way to delete them all. */
function Videos({ userId, kept }) {
  const [asking, setAsking] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!kept.length) return null
  const remove = async () => {
    setAsking(false)
    setFailed(!await deleteClips(userId))
  }
  return (
    <section className="db-videos" aria-labelledby="db-videos">
      <div>
        <h2 id="db-videos">Your interview videos</h2>
        <p>{kept.length} {kept.length === 1 ? 'video takes' : 'videos take'} up {sizeText(kept)} in this browser. Press “Watch video” on an interview above to play them. They stay here when you sign out, so delete them if you share this device.</p>
        <div role="alert">{failed && <p className="notice notice-bad">We couldn’t delete them. Please try again.</p>}</div>
      </div>
      <button className="btn btn-outline" onClick={() => setAsking(true)}>Delete all videos</button>
      {asking && (
        <LoseDialog title="Delete all your interview videos?" detail="They are only in this browser, so they can’t be brought back. Your answers and scores stay."
          stay="Keep them" leave="Delete all" onStay={() => setAsking(false)} onLeave={remove} />
      )}
    </section>
  )
}

function Loading() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 5000)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="db-loading">
      <Spinner label="Loading your interviews" />
      <p role="status">{slow ? 'Still loading. The free server may be waking up, which can take up to a minute.' : 'Loading your interviews'}</p>
    </div>
  )
}
