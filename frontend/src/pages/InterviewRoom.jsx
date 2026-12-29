import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useBlocker, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { signOut } from '../lib/authErrors'
import { TYPE_LABELS } from '../lib/levels'
import { MAX_CHARS, countWords, limitNote } from '../lib/limits'
import { own, owned } from '../lib/owned'
import { MAX_HINTS, describeUnfinished, getPref, hasProgress, minWords, openFollowUp, openRoom, questionType, setPref } from '../lib/session'
import { canRecord, micError, openMic, record } from '../lib/recorder'
import { canSpeak, createVoice } from '../lib/voice'
import { LoseDialog } from '../components/LoseDialog'
import { Logo, Spinner } from '../components/ui'
import './InterviewRoom.css'

// Seconds allowed per spoken answer, by question type. Typing has no limit: it is much slower than speaking.
const ANSWER_SECONDS = { intro: 90, behavioral: 120, technical: 180, closing: 60, company: 90 }
const FOLLOW_UP_SECONDS = 60
const THINK_SECONDS = 30

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
// A follow-up is a turn of its own, so its screen never shares a key with the question before or after it.
const turnOf = (session) => (openFollowUp(session) ? `${session.answers.length - 1}-follow-up` : `${session.currentQ}`)

const STRUCTURE_TIPS = {
  intro: 'Say who you are, then one thing you have built or done, then why this role fits you.',
  technical: 'Start with your approach. Then say why you chose it, and give one example from your own work.',
  behavioral: 'Use one real example. Say what the situation was, what you did yourself, and how it ended.',
  closing: 'Ask one question about the team or the work, and say why you want to know.',
  company: 'Say one or two things you know about the company. Then connect one of them to yourself.',
}
/** Up to three hints from what we already know about the question. One without data is left out. */
function hintsFor(question, type) {
  const points = (Array.isArray(question.ideal_answer_points) ? question.ideal_answer_points : []).filter(p => typeof p === 'string' && p.trim())
  return [
    { label: 'How to build your answer', text: STRUCTURE_TIPS[type] },
    question.what_to_look_for && { label: 'What the interviewer listens for', text: question.what_to_look_for },
    points.length > 0 && { label: 'Points a strong answer has', points },
  ].filter(Boolean).slice(0, MAX_HINTS)
}

/** What the scorecard needs to show the redo. */
const redoneState = ({ index, saved, result }) => ({ redone: { index, saved, result } })
/** The way to its question while the redo is still on this device. The scorecard gets everything else from the room. */
const waitingState = (user, { index }) => own(user, { redone: { index, waiting: true } })

export default function InterviewRoom({ user }) {
  const { state, key } = useLocation()
  const launch = owned(user, state)
  const navigate = useNavigate()
  const [room] = useState(() => openRoom(user.id, launch, key))
  const [voice] = useState(() => createVoice(user.id))
  const [voices, setVoices] = useState([])
  const [browserReads, setBrowserReads] = useState(false) // the last question was read by the browser, not by a chosen voice
  useEffect(() => {
    let over = false
    api.voices(user.id).then(found => { if (!over) setVoices(found) })
    return () => { over = true }
  }, [user.id])
  const { session, active, waiting, offline, needLogin, elsewhere, tabCheck, finish, finishError, refused, redone, interview, offer } = useSyncExternalStore(room.subscribe, room.getState)
  // Arriving without questions means a refresh or the Resume button.
  const [resumedAt] = useState(() => (launch?.questions || !session ? null : turnOf(session)))
  const [unsaved, setUnsaved] = useState(false)
  // Asks before every way out inside the app: links, the back button and the phone's back gesture.
  const blocker = useBlocker(unsaved)
  const [signingIn, setSigningIn] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const [micProblem, setMicProblem] = useState('')

  useEffect(() => {
    // Drop the questions from the browser history, so a refresh resumes instead of starting over.
    if (state) navigate('/interview', { replace: true, state: null })
    room.resume()
  }, [room, state, navigate])

  useEffect(() => {
    if (finish === 'left' && !unsaved) navigate(`/scorecard/${redone.interview_id}`, { replace: true })
    if (finish !== 'saved') return
    if (redone) navigate(`/scorecard/${redone.interview_id}`, { replace: true, state: own(user, redoneState(redone)) })
    else navigate(`/scorecard/${interview.id}`, { replace: true, state: own(user, { interview }) })
  }, [finish, interview, redone, unsaved, navigate, user])

  useEffect(() => {
    if (!unsaved) return
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  // The answer was handed over while the question was on screen: nothing left to lose.
  useEffect(() => { if (!unsaved && blocker.state === 'blocked') blocker.reset() }, [unsaved, blocker])

  if (finish === 'saved' || finish === 'left') return <div className="rm rm-center"><Spinner label="Opening your scorecard" /></div>

  if (!session) return (
    <div className="rm rm-center">
      <div className="rm-message">
        <h1>No interview is open</h1>
        <p>Set one up and it will start here. Finished interviews are on your dashboard.</p>
        <div className="rm-row">
          <Link className="btn rm-primary" to="/setup">Set up an interview</Link>
          <Link className="btn rm-secondary" to="/dashboard">Go to dashboard</Link>
        </div>
      </div>
    </div>
  )

  if (elsewhere === 'busy') return (
    <div className="rm rm-center">
      <div className="rm-message">
        <h1>You are giving an answer in another tab</h1>
        <p>{session.redo ? 'This redo' : 'This interview'} is open there. Finish that answer first, then you can continue here.</p>
        <p>If you closed that tab, continue here. An answer that wasn&apos;t submitted there may be lost.</p>
        {tabCheck === 'refused' && <p className="rm-note is-bad" role="alert">The other tab is still taking your answer. Go to that tab and finish it first.</p>}
        <button className="btn rm-primary" onClick={room.takeOver} aria-disabled={tabCheck === 'asking'}>
          {tabCheck === 'asking' ? <><Spinner label="Checking" />Checking the other tab</> : 'Continue in this tab'}
        </button>
      </div>
    </div>
  )

  if (elsewhere) return (
    <div className="rm rm-center">
      <div className="rm-message">
        <h1>{session.redo ? 'This redo' : 'This interview'} is open in another tab</h1>
        <p>Use one tab at a time, so your answers don&apos;t overwrite each other.</p>
        <button className="btn rm-primary" onClick={room.takeOver}>Continue in this tab</button>
      </div>
    </div>
  )

  if (offer) {
    const { title, detail } = describeUnfinished(session)
    const next = offer.launch.redo
    return (
      <div className="rm rm-center">
        <div className="rm-message">
          <h1>{title}</h1>
          <p>{detail}</p>
          <p>{!next ? 'Starting a new interview replaces it.' : `Only one can be open at a time. ${session.redo ? 'If you start the new redo now, this one is deleted.' : 'If you redo one answer now, this interview is deleted.'}`}</p>
          <div className="rm-row">
            <button className="btn rm-primary" onClick={room.keepCurrent}>Resume it</button>
            <button className="btn rm-secondary" onClick={() => room.begin(offer.launch, offer.key)}>{next ? 'Delete it and redo' : 'Start new'}</button>
            {next && <Link className="btn rm-quiet" to={`/scorecard/${next.interview_id}`} replace>Back to the scorecard</Link>}
          </div>
        </div>
      </div>
    )
  }

  const { redo } = session
  const total = session.questions.length
  const scored = session.answers.filter(a => a.state === 'scored').length
  const turn = turnOf(session)
  const asking = openFollowUp(session)
  const now = asking ? asking.index : session.currentQ
  const done = now >= total
  // App.jsx shows the login page once this worked. The answers stay on this device.
  const signInAgain = async () => {
    const problem = await signOut()
    setSignOutError(problem)
    if (problem) setSigningIn(false)
  }
  // A redo that was only opened leaves nothing behind to continue.
  const leaveUntouched = (e) => {
    if (!redo || unsaved || hasProgress(session) || e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    room.cancelRedo()
  }
  const leaving = unsaved && (blocker.state === 'blocked' ? { stay: blocker.reset, go: blocker.proceed }
    : signingIn && { stay: () => setSigningIn(false), go: signInAgain })

  return (
    <div className="rm">
      <header className="rm-top">
        <Logo to="/dashboard" />
        {session.role_name && <span className="rm-role">{session.role_name}</span>}
        {!!session.answers.length && !done && <span className="rm-scored">{scored} of {session.answers.length} scored</span>}
        <Link className="btn rm-quiet" to={redo ? `/scorecard/${redo.interview_id}` : '/dashboard'} state={redo && hasProgress(session) ? waitingState(user, redo) : undefined} onClick={leaveUntouched}>Leave</Link>
      </header>
      {leaving && (
        <LoseDialog room
          title="Leave without this answer?" detail="The answer you are giving now isn't saved yet and will be lost. Your earlier answers are kept."
          stay="Stay here" leave="Leave" onStay={leaving.stay} onLeave={leaving.go}
        />
      )}
      {!redo && (
        <ol className="rm-progress" aria-hidden="true">
          {session.questions.map((_, i) => <li key={i} className={i < now ? 'is-done' : i === now ? 'is-now' : ''} />)}
        </ol>
      )}

      {needLogin && (
        <div className="rm-banner" role="alert">
          <span>Your login expired. {redo ? 'What you wrote is saved on this device.' : 'Your answers are saved on this device.'} {signOutError || `Sign in again to get ${redo ? 'it' : 'them'} scored.`}</span>
          <button className="btn rm-secondary" onClick={() => (unsaved ? setSigningIn(true) : signInAgain())}>Sign in again</button>
        </div>
      )}

      {done ? (
        <Finish user={user} room={room} session={session} active={active} waiting={waiting} offline={offline} needLogin={needLogin} finish={finish} finishError={finishError} refused={refused} redone={redone} interview={interview} />
      ) : (
        <main className="rm-main">
          {asking?.followUp.state === 'checking' ? (
            <Checking key={`${session.startedAt}-${turn}-checking`} room={room} session={session} answer={asking} />
          ) : (
            <Stage
              key={`${session.startedAt}-${turn}`}
              room={room}
              voice={voice}
              voices={voices}
              browserReads={browserReads}
              setBrowserReads={setBrowserReads}
              session={session}
              main={asking}
              resumed={resumedAt === turn}
              setUnsaved={(value) => { setUnsaved(value); room.setBusy(value); if (!value) setSigningIn(false) }}
              micProblem={micProblem}
              setMicProblem={setMicProblem}
            />
          )}
          <Camera />
        </main>
      )}
    </div>
  )
}

/** The interviewer reads the answer and may ask about it. The answer is already saved. */
function Checking({ room, session, answer }) {
  const statusRef = useRef(null)
  const question = session.questions[answer.index]
  useEffect(() => { statusRef.current?.focus() }, [])
  return (
    <>
      <section className="rm-ask" aria-label="Question">
        <TurnLabel session={session} index={answer.index} />
        <h1 className={question.question.length > 170 ? 'is-long' : ''}>{question.question}</h1>
      </section>
      <section className="rm-answer" aria-label="Your answer">
        <div className="rm-sheet">
          <div className="rm-sheet-top"><span role="status" tabIndex={-1} ref={statusRef}>Reading your answer</span></div>
          <p className="rm-words" tabIndex={0}>{answer.text}</p>
        </div>
      </section>
      <div className="rm-dock" onClickCapture={ignoreDoubleClick}>
        <p className="rm-wait"><Spinner label="Working" />Your answer is saved. The interviewer may ask about it.</p>
        <button className="btn rm-quiet" onClick={() => room.stopChecking(answer.index)}>Move on now</button>
      </div>
    </>
  )
}

function TurnLabel({ session, index, followUp = false }) {
  const question = session.questions[index]
  const type = questionType(question, session.type)
  const skill = type !== 'company' && question.skill !== 'General' && question.skill // "Company: Company research" says it twice
  return (
    <p className="rm-meta">
      <span>{session.redo ? 'Redo' : `Question ${index + 1} of ${session.questions.length}`}</span>
      <span>{followUp ? 'Follow-up' : <>{TYPE_LABELS[type]}{skill && `: ${skill}`}</>}</span>
    </p>
  )
}

/** What to change this time, from the last attempt at the same question. */
function LastTime({ last }) {
  const { score, fixes, next_step } = last
  return (
    <section className="rm-last" aria-label="Last time">
      <p><b>Last time</b> {score === null ? 'Not scored' : `${score.toFixed(1)} out of 10`}</p>
      {fixes.length > 0 && <ul>{fixes.map((f, i) => <li key={i}>{f.issue && <strong>{f.issue}</strong>} {f.fix}</li>)}</ul>}
      {next_step && <p><strong>Next step:</strong> {next_step}</p>}
    </section>
  )
}

function Hints({ hints, shown, onMore }) {
  const lastRef = useRef(null)
  const before = useRef(shown)
  useEffect(() => {
    if (shown > before.current) {
      // The last hint takes the button away, and the focus with it.
      if (shown === hints.length) lastRef.current?.focus({ preventScroll: true })
      lastRef.current?.scrollIntoView({ block: 'nearest' })
    }
    before.current = shown
  }, [shown, hints.length])
  return (
    <div className="rm-hints" onClickCapture={ignoreDoubleClick}>
      <ol aria-live="polite" aria-label="Hints">
        {hints.slice(0, shown).map((hint, i) => (
          <li key={hint.label} tabIndex={-1} ref={i === shown - 1 ? lastRef : null}>
            <b>{hint.label}</b>
            {hint.points ? <ul>{hint.points.map((p, j) => <li key={j}>{p}</li>)}</ul> : <p>{hint.text}</p>}
          </li>
        ))}
      </ol>
      {shown < hints.length
        ? <button className="btn rm-tool" onClick={onMore}>{shown ? 'Another hint' : 'Need a hint?'}<span className="rm-hint-count">{shown} of {hints.length} used</span></button>
        : <p className="rm-small">That was the last hint. Now say it in your own words.</p>}
    </div>
  )
}

/* One question or follow-up, from reading it aloud to handing the answer over.
   ready -> (thinking) -> opening -> recording -> transcribing -> next question
   with review, failed and typing as the ways out when voice does not work. */
function Stage({ room, voice, voices, browserReads, setBrowserReads, session, main, resumed, setUnsaved, micProblem, setMicProblem }) {
  const followUp = main?.followUp // `main` is the answer this follow-up is about
  const index = main ? main.index : session.currentQ
  const question = session.questions[index]
  const type = questionType(question, session.type)
  const asked = followUp ? followUp.question : question.question
  const speakSeconds = followUp ? FOLLOW_UP_SECONDS : ANSWER_SECONDS[type]
  const limits = { thinking: THINK_SECONDS, recording: speakSeconds }
  const fewest = followUp ? 1 : minWords(type) // "About 40" can be a full answer to a follow-up
  const hints = session.support === 'practice' && !followUp ? hintsFor(question, type) : []
  const why = session.support !== 'interview' && !followUp && question.jd_reason

  const [phase, setPhase] = useState(() => (!session.draft ? 'ready' : session.draftDuration === null ? 'typing' : 'review'))
  const [left, setLeft] = useState(speakSeconds)
  const [typedFor, setTypedFor] = useState(0) // seconds, only a guide
  const [text, setText] = useState(session.draft)
  const [spokenFor, setSpokenFor] = useState(session.draftDuration) // seconds of speech behind the text, null when typed
  const [note, setNote] = useState('')
  const [opening, setOpening] = useState(resumed ? 'Picked up where you left off.' : '') // what to know at the start, above the question
  const [more, setMore] = useState(false) // on a phone, what is folded away while answering
  const [silent, setSilent] = useState(false)
  const [losing, setLosing] = useState('') // 'skip' or 'type': asking before an answer is thrown away
  const [muted, setMuted] = useState(() => getPref('muted', false))
  const [speed, setSpeed] = useState(() => getPref('speed', 'normal'))
  const [who, setWho] = useState(() => getPref('voice', '')) // '' = the default voice
  const [checkFirst, setCheckFirst] = useState(() => getPref('checkText', false))
  const [reading, setReading] = useState(() => canSpeak() && !muted && !session.draft)

  const [audible, setAudible] = useState('') // whose voice began to sound: 'natural' or 'browser'

  const phaseRef = useRef(phase)
  const turnRef = useRef(0) // goes up when an async step must be ignored
  const voiceRef = useRef(null)
  const takeRef = useRef(null) // {mic, recorder} while recording
  const audioRef = useRef(null) // last recording, kept until its text is safe
  const headingRef = useRef(null)
  const boxRef = useRef(null)
  const dockRef = useRef(null)
  const primaryRef = useRef(null)

  const move = (to, from) => {
    if (from && !from.includes(phaseRef.current)) return false
    phaseRef.current = to
    setPhase(to)
    setMore(false)
    if (!['ready', 'thinking'].includes(to)) setOpening('')
    if (limits[to]) setLeft(limits[to])
    setUnsaved(['recording', 'transcribing', 'failed'].includes(to))
    return true
  }

  const readAloud = (atSpeed = speed, by = who) => {
    voiceRef.current?.stop()
    setAudible('')
    voiceRef.current = voice.speak(asked, {
      who: by,
      speed: atSpeed,
      onStart: ({ natural }) => { setAudible(natural ? 'natural' : 'browser'); setBrowserReads(!natural) },
      onEnd: (reason) => {
        setReading(false)
        if (reason === 'blocked') setOpening(n => `${n} Press Replay to hear the question.`.trim())
        if (reason === 'unavailable' && ((index === 0 && !followUp) || resumed)) setOpening(n => `${n} This browser can't read the question aloud, so read it on screen.`.trim())
      },
    })
  }
  const stopReading = () => { voiceRef.current?.stop(); setReading(false) }
  const replay = () => { setReading(true); readAloud() }

  const begin = useEffectEvent(() => { if (reading) readAloud() })
  const release = useEffectEvent(() => {
    turnRef.current++
    voiceRef.current?.stop()
    takeRef.current?.mic.close()
    takeRef.current = null
    setUnsaved(false)
  })
  useEffect(() => {
    begin()
    headingRef.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
    return () => release()
  }, [])

  const nextAsked = !session.redo && !muted && session.questions[index + 1]?.question
  const answering = phase === 'recording' || phase === 'typing'
  useEffect(() => {
    if (answering && nextAsked) voice.prepare(nextAsked, who)
  }, [answering, nextAsked, voice, who])

  // A step that removes the pressed button must not drop keyboard users at the top of the page.
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) primaryRef.current?.focus({ preventScroll: true })
  }, [phase])

  // The buttons at the bottom cover what is behind them, and an opening keyboard moves them up.
  const writing = phase === 'typing' || phase === 'review'
  const showBox = useCallback(() => {
    if (!boxRef.current) return
    const box = boxRef.current.getBoundingClientRect()
    const limit = dockRef.current.getBoundingClientRect().top - 12
    const hidden = box.top + Math.min(box.height, Math.max(72, limit - 12)) - limit
    if (hidden > 0) window.scrollBy(0, hidden)
  }, [])
  useEffect(() => {
    if (!writing) return
    showBox()
    window.addEventListener('resize', showBox)
    return () => window.removeEventListener('resize', showBox)
  }, [writing, showBox])

  // Phones dim and lock after a while without touches, which would end the recording.
  useEffect(() => {
    if (phase !== 'recording') return
    let lock = null
    let over = false
    navigator.wakeLock?.request('screen').then(l => { if (over) l.release(); else lock = l }).catch(() => {})
    return () => { over = true; lock?.release().catch(() => {}) }
  }, [phase])

  const readLevel = useCallback(() => {
    if (takeRef.current) return takeRef.current.mic.level()
    return voiceRef.current?.level() || 0
  }, [])

  async function startRecording() {
    if (!canRecord()) { startTyping(); return }
    const cameFrom = phaseRef.current
    if (!move('opening', ['ready', 'thinking', 'typing', 'review', 'failed'])) return
    const turn = ++turnRef.current
    stopReading()
    setNote('')
    setSilent(false)
    let mic = null
    try {
      mic = await openMic()
      if (turn !== turnRef.current) { mic.close(); return }
      takeRef.current = { mic, recorder: record(mic) }
      mic.track.addEventListener('ended', () => { if (turn === turnRef.current) finishRecording() })
      setMicProblem('')
      move('recording')
    } catch (err) {
      mic?.close()
      if (turn !== turnRef.current) return
      setMicProblem(micError(err))
      move(cameFrom === 'thinking' ? 'ready' : cameFrom)
    }
  }

  async function finishRecording() {
    if (!move('transcribing', ['recording'])) return
    const turn = turnRef.current
    const { mic, recorder } = takeRef.current
    const audio = await recorder.stop()
    mic.close()
    takeRef.current = null
    if (turn !== turnRef.current) return
    audioRef.current = audio
    transcribe()
  }

  async function transcribe() {
    move('transcribing')
    const turn = ++turnRef.current
    const { blob, filename, duration } = audioRef.current
    const profile = session.jd_profile || {}
    const terms = [...new Set([question.skill, ...(profile.must_have_skills || []), ...(profile.nice_to_have_skills || [])])]
      .filter(t => t && t !== 'General').slice(0, 40).join(', ')
    let heard = ''
    let seconds = duration
    try {
      if (blob.size) {
        const res = await api.transcribe(room.userId, blob, { filename, terms })
        heard = (res.text || '').trim()
        seconds = res.duration || duration
      }
    } catch (e) {
      if (turn !== turnRef.current) return
      if (e.status === 401) room.loginExpired()
      const noVoice = e.status === 404 || e.status === 405 // so for every question: typing comes first from now on
      if (noVoice) setMicProblem(e.message)
      setNote(noVoice ? '' : e.message)
      move('failed')
      return
    }
    if (turn !== turnRef.current) return
    const words = countWords(heard)
    if (words >= fewest && !checkFirst) { send(heard, seconds); return }
    const spoken = words >= fewest ? seconds : null
    setText(heard)
    setSpokenFor(spoken)
    room.saveDraft(heard, spoken)
    setNote(!words ? "We didn't hear any words. Check your microphone and record again, or type your answer."
      : words < fewest ? 'We only caught a few words. Record again, or add to it by typing.'
        : 'This is what we heard. Fix any wrong words, then submit.')
    move('review')
  }

  function startTyping() {
    setLosing('')
    if (!move('typing', ['ready', 'thinking', 'opening', 'failed'])) return
    turnRef.current++
    stopReading()
    setNote('')
    setSpokenFor(null)
  }

  const edit = (value) => { setText(value); setOpening(''); setMore(false); room.saveDraft(value, spokenFor) }

  // The room moves to the next question as soon as the answer is stored.
  function send(answer, seconds) {
    if (phaseRef.current === 'sent') return
    turnRef.current++
    stopReading()
    move('sent')
    const submit = followUp ? room.submitFollowUp : room.submit
    submit(index, { text: answer, duration: seconds, typed: seconds === null })
  }
  const hasAnswer = phase === 'failed' || (['typing', 'review'].includes(phase) && !!text.trim())
  const { redo } = session
  const skipNow = () => (redo ? room.cancelRedo() : send('', null)) // a skipped redo is not an answer of 0
  const skip = () => (hasAnswer ? setLosing('skip') : skipNow())

  // One clock for thinking and speaking. Typing is never cut off.
  const timed = phase === 'thinking' || phase === 'recording'
  const onTimeUp = useEffectEvent(() => {
    if (phase === 'thinking') startRecording()
    if (phase === 'recording') finishRecording()
  })
  const limitNow = limits[phase]
  useEffect(() => {
    if (!timed) return
    const deadline = Date.now() + limitNow * 1000
    const tick = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setLeft(remaining)
      setSilent(!!takeRef.current?.mic.silentFor(6))
      if (!remaining) { clearInterval(tick); onTimeUp() }
    }, 200)
    return () => clearInterval(tick)
  }, [timed, phase, limitNow])
  useEffect(() => {
    if (phase !== 'typing') return
    const startedAt = Date.now()
    const tick = setInterval(() => setTypedFor(Math.floor((Date.now() - startedAt) / 1000)), 500)
    return () => clearInterval(tick)
  }, [phase])

  const canReplay = ['ready', 'typing', 'review'].includes(phase)
  const voiceWorks = canRecord()
  const micFirst = voiceWorks && !micProblem
  const waitingToAnswer = phase === 'ready' || phase === 'thinking'
  const words = countWords(text)
  const nearLimit = limitNote(text.length)
  const shortText = words > 0 && words < fewest

  const status = reading ? ({ natural: 'Reading the question aloud', browser: "Reading in your browser's voice" }[audible] || 'Getting the voice ready') : {
    ready: 'Your turn', thinking: 'Thinking time', opening: 'Waiting for your microphone', recording: 'Listening',
    transcribing: 'Writing down what you said', failed: 'Your recording is kept', review: 'Check your answer', typing: 'Type your answer', sent: 'Saved',
  }[phase]
  const penMode = reading && audible ? 'reading' : phase === 'recording' ? 'listening' : ['transcribing', 'sent'].includes(phase) ? 'writing' : phase === 'failed' ? 'hold' : 'idle'

  const recordButton = (label, first) => (
    <button className={`btn ${first ? 'rm-primary' : 'rm-secondary'}`} ref={first ? primaryRef : null} onClick={startRecording}><Icon name="mic" />{label}</button>
  )
  const typeButton = (label, first) => (
    <button className={`btn ${first ? 'rm-primary' : 'rm-secondary'}`} ref={first ? primaryRef : null} onClick={() => (phase === 'failed' && micFirst ? setLosing('type') : startTyping())}><Icon name="keyboard" />{label}</button>
  )
  const skipButton = <button className="btn rm-quiet" onClick={skip}><span>{redo ? 'Cancel' : 'Skip'}<span className="rm-word"> {redo ? 'redo' : followUp ? 'follow-up' : 'question'}</span></span></button>
  // On phones the answer gets the room: see .is-compact in the CSS.
  const compact = waitingToAnswer ? '' : ` is-compact${writing ? ' is-writing' : ''}${more ? ' is-open' : ''}`

  return (
    <>
      <section className={`rm-ask${compact}`} aria-label={followUp ? 'Follow-up question' : 'Question'}>
        <TurnLabel session={session} index={index} followUp={!!followUp} />
        {compact && (
          <button className="rm-more" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Show less' : writing && redo ? 'Show tips' : writing && session.hints > 0 && hints.length > 0 ? 'Show hints' : 'Show more'}
          </button>
        )}
        {opening && <p className="rm-note rm-opening" role="status">{opening}</p>}
        {followUp?.quote && <p className="rm-said"><span>You said</span> <q>{followUp.quote}</q></p>}
        <h1 ref={headingRef} tabIndex={-1} className={asked.length > 170 ? 'is-long' : ''}>{asked}</h1>
        {redo && <LastTime last={redo.last} />}
        <div className="rm-tools">
          {canSpeak() && (
            <>
              {reading
                ? <button className="btn rm-tool" onClick={stopReading}><Icon name="stop" />Stop reading</button>
                : <button className="btn rm-tool" onClick={replay} disabled={muted || !canReplay}><Icon name="replay" />Replay</button>}
              <button className="btn rm-tool" aria-pressed={muted} onClick={() => { setMuted(!muted); setPref('muted', !muted); if (!muted) stopReading() }}>
                <Icon name={muted ? 'muted' : 'speaker'} />{muted ? 'Voice off' : 'Voice on'}
              </button>
              <label className="rm-tool rm-speed">
                <span className="sr-only">Reading speed</span>
                <select value={speed} disabled={muted} onChange={(e) => { setSpeed(e.target.value); setPref('speed', e.target.value); if (reading) readAloud(e.target.value) }}>
                  <option value="slower">Slower</option>
                  <option value="normal">Normal speed</option>
                  <option value="faster">Faster</option>
                </select>
              </label>
              {/* a choice that changes nothing made three voices sound the same */}
              {voices.length > 0 && browserReads && <p className="rm-small rm-fallback" role="status">Our interviewer voices aren&apos;t available right now, so your browser&apos;s own voice is reading.</p>}
              {voices.length > 1 && !browserReads && (
                <label className="rm-tool rm-speed">
                  <span className="sr-only">Interviewer&apos;s voice</span>
                  {/* reads the question again, so the voices can be compared */}
                  <select value={voices.some(v => v.id === who) ? who : voices[0].id} disabled={muted} onChange={(e) => { setWho(e.target.value); setPref('voice', e.target.value); if (canReplay) { setReading(true); readAloud(speed, e.target.value) } }}>
                    {voices.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                </label>
              )}
            </>
          )}
          {why && (
            <details className="rm-why">
              <summary>Why this question?</summary>
              <p>{question.source === 'resume' ? <>It comes from your resume: <q>{why}</q></> : why}</p>
            </details>
          )}
          {followUp && (
            <details className="rm-why">
              <summary>Your first answer</summary>
              <p>{question.question}</p>
              <p>{main.text}</p>
            </details>
          )}
        </div>
        {hints.length > 0 && <Hints hints={hints} shown={session.hints} onMore={() => room.showHint(index)} />}
      </section>

      <section className={`rm-answer${compact}`} aria-label="Your answer">
        <div className={`rm-sheet is-${phase}`}>
          <div className="rm-sheet-top">
            <span role="status">{phase === 'recording' && <i className="rm-dot" />}{status}</span>
            <span role="timer" className={timed && left <= 10 ? 'is-low' : ''}>
              {timed ? <>{clock(left)}<span className="rm-left"> left</span></> : writing && nearLimit ? <span className="rm-left">{text.length.toLocaleString('en-IN')} / {MAX_CHARS.toLocaleString('en-IN')}</span>
                : phase === 'typing' ? <>{clock(typedFor)}<span className="rm-left"> so far</span></>
                : waitingToAnswer && (micFirst ? `Up to ${clock(speakSeconds)}` : 'No time limit')}
            </span>
          </div>
          {writing ? (
            <textarea
              ref={boxRef}
              value={text}
              maxLength={MAX_CHARS}
              onChange={(e) => edit(e.target.value)}
              onFocus={() => setMore(false)}
              autoFocus
              aria-label="Your answer"
              placeholder={phase === 'typing' ? 'Write it the way you would say it.' : 'Type your answer here, or record again.'}
            />
          ) : (
            <PenLine mode={penMode} readLevel={readLevel}>
              {waitingToAnswer && !reading && (
                <p>{phase === 'thinking' ? 'Pick one real example. Decide the result you will end on.'
                  : followUp ? 'A short answer is enough. It is marked together with your first one.'
                  : micFirst ? 'The clock starts when you do. Take a breath first.' : 'Take your time. There is no limit when you type.'}</p>
              )}
            </PenLine>
          )}
        </div>
        <p className="sr-only" aria-live="polite">{timed && left > 0 && (left <= 10 ? '10 seconds left' : left <= 30 && phase !== 'thinking' ? '30 seconds left' : '')}</p>

        <div className="rm-notes">
          {phase === 'failed' && <Note bad>We couldn&apos;t write down your answer. {note}</Note>}
          {phase !== 'failed' && note && <Note key={note}>{note}</Note>}
          {micProblem && ['ready', 'typing', 'review', 'failed'].includes(phase) && <Note bad>{micProblem}</Note>}
          {phase === 'recording' && silent && <Note bad>We can&apos;t hear you. Check your microphone.</Note>}
          {!voiceWorks && phase === 'ready' && <p className="rm-note">This browser can&apos;t record sound, so type your answers.</p>}
          {writing && (
            <p className="rm-small">
              {words} {words === 1 ? 'word' : 'words'}
              {nearLimit ? <>. <b className="rm-limit">{nearLimit}</b></>
                : shortText ? `. Under ${fewest} words counts as not answered.`
                  : phase === 'typing' && '. No time limit when you type.'}
            </p>
          )}
          {voiceWorks && phase === 'ready' && (
            <label className="rm-check">
              <input type="checkbox" checked={checkFirst} onChange={(e) => { setCheckFirst(e.target.checked); setPref('checkText', e.target.checked) }} />
              Let me check the text before it&apos;s submitted
            </label>
          )}
        </div>
      </section>

      <div className={`rm-dock${compact}`} ref={dockRef} onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault() }} onClickCapture={ignoreDoubleClick}>
        {phase === 'ready' && (
          <>
            {followUp && <p className="rm-small rm-free">Skipping this follow-up costs nothing.</p>}
            {micFirst ? recordButton('Start answering', true) : typeButton('Type my answer', true)}
            {micFirst && !followUp && <button className="btn rm-secondary" onClick={() => { stopReading(); move('thinking', ['ready']) }}>Think for {THINK_SECONDS} s</button>}
            {micFirst ? typeButton('Type instead', false) : voiceWorks && recordButton('Try the microphone', false)}
            {skipButton}
          </>
        )}
        {phase === 'thinking' && <>{recordButton('Start answering now', true)}{typeButton('Type instead', false)}</>}
        {phase === 'opening' && (
          <>
            <p className="rm-wait">Allow the microphone if your browser asks.</p>
            {typeButton('Type instead', false)}
          </>
        )}
        {phase === 'recording' && <button className="btn rm-primary" ref={primaryRef} onClick={finishRecording}><Icon name="stop" />Done answering<span className="rm-dock-time" aria-hidden="true">{clock(left)}</span></button>}
        {phase === 'transcribing' && <p className="rm-wait"><Spinner label="Working" />One moment. Scoring happens in the background.</p>}
        {phase === 'failed' && (
          <>
            {!micFirst && typeButton('Type my answer', true)}
            <button className={`btn ${micFirst ? 'rm-primary' : 'rm-secondary'}`} ref={micFirst ? primaryRef : null} onClick={transcribe}><Icon name="replay" />Try again</button>
            {micFirst && typeButton('Type instead', false)}
            {micFirst && recordButton('Record again', false)}
            {skipButton}
          </>
        )}
        {phase === 'review' && (
          <>
            {words > 0 && <button className="btn rm-primary" ref={primaryRef} onClick={() => send(text, spokenFor)}>Submit answer</button>}
            {voiceWorks && recordButton('Record again', !words)}
            {skipButton}
          </>
        )}
        {phase === 'typing' && (
          <>
            <button className="btn rm-primary" ref={primaryRef} disabled={!words} onClick={() => send(text, null)}>Submit answer</button>
            {micFirst && !words && recordButton(<span><span className="rm-word">Answer by </span><span className="rm-voice">voice</span></span>, false)}
            {skipButton}
          </>
        )}
      </div>
      {losing && (
        <LoseDialog room
          title={losing === 'type' ? 'Type instead of using your recording?' : redo ? 'Cancel this redo?' : followUp ? 'Skip this follow-up?' : 'Skip this question?'}
          detail={phase === 'failed' ? 'Your recording will be deleted. You can also try again to turn it into text.' : `What you wrote for it will be deleted.${redo ? ' Your saved answer and its score stay.' : ''}`}
          stay="Keep my answer" leave={losing === 'type' ? 'Delete and type' : redo ? 'Delete and go back' : 'Skip and delete'} onStay={() => setLosing('')} onLeave={() => (losing === 'type' ? startTyping() : skipNow())}
        />
      )}
    </>
  )
}

/** Comes into view by itself: on a phone it can start below the buttons. */
function Note({ bad = false, children }) {
  const ref = useRef(null)
  useEffect(() => { ref.current.scrollIntoView({ block: 'nearest' }) }, [])
  return <p className={`rm-note${bad ? ' is-bad' : ''}`} role={bad ? 'alert' : 'status'} ref={ref}>{children}</p>
}

// Every step puts its main button in the same place, so the second half of a
// double click would press the next step's button.
function ignoreDoubleClick(e) {
  if (e.detail > 1) { e.preventDefault(); e.stopPropagation() }
}

/* The answer sheet. A red pen writes while the question is read aloud, then a
   blue one writes your voice: the height of each stroke is how loud you are,
   and silence is a flat line. */
function PenLine({ mode, readLevel, children }) {
  const canvasRef = useRef(null)
  const penRef = useRef(null)
  const engineRef = useRef(null)

  useEffect(() => {
    const engine = new PenEngine(canvasRef.current, penRef.current, readLevel)
    engineRef.current = engine
    return () => engine.destroy()
  }, [readLevel])
  useEffect(() => { engineRef.current.setMode(mode) }, [mode, readLevel])

  return (
    <div className="rm-paper">
      <canvas ref={canvasRef} aria-hidden="true" />
      {children}
      <svg ref={penRef} className="rm-pen" viewBox="0 0 24 132" aria-hidden="true">
        <path d="M12 132 8.6 116h6.8z" fill="#c9a44c" />
        <path d="M12 132l-1.3-5h2.6z" fill="#142036" />
        <path d="M8.6 116 5 98h14l-3.6 18z" fill="#142036" />
        <rect className="rm-pen-body" x="5" y="30" width="14" height="68" />
        <path d="M8 34h2.4v60H8z" fill="#fff" opacity=".35" />
        <path d="M5 30V10a7 7 0 0 1 14 0v20z" fill="#142036" />
        <path d="M17 9h4.2v34a2.1 2.1 0 0 1-4.2 0z" fill="#8c98ad" />
      </svg>
    </div>
  )
}

const ROW = 36
const MARGIN = 44
const FIRST_ROW = 1 // leave a line free above, as you would on paper
const SPEED = 58 // pixels a second along the line
const LOOP = 3.4 // loops a second, like quick handwriting

class PenEngine {
  constructor(canvas, pen, readLevel) {
    this.canvas = canvas
    this.pen = pen
    this.readLevel = readLevel
    this.ctx = canvas.getContext('2d')
    this.calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const css = getComputedStyle(document.documentElement)
    this.colors = { rule: css.getPropertyValue('--rule'), blue: css.getPropertyValue('--pen'), red: css.getPropertyValue('--red') }
    this.mode = 'idle'
    this.tip = { x: 0, y: 0 }
    this.clear('blue')
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    this.resize()
  }

  clear(ink) {
    this.lines = [[]]
    this.ink = ink
    this.x = 0
    this.phase = 0
    this.size = 1
    this.level = 0
    this.scroll = 0
    this.fade = 1
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.width = clientWidth
    this.height = clientHeight
    this.canvas.width = clientWidth * dpr
    this.canvas.height = clientHeight * dpr
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const [x, y] = this.penTarget()
    this.tip = { x, y }
    this.draw()
  }

  setMode(mode) {
    if (mode === this.mode) return
    const before = this.mode
    this.mode = mode
    if (mode === 'reading') this.clear('red')
    if (mode === 'listening') this.clear('blue')
    if (mode === 'writing' && before === 'listening' && this.x > 0) this.newLine()
    this.last = performance.now()
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(this.frame)
  }

  newLine() { this.lines.push([]); this.x = this.phase = 0 }

  frame = (now) => {
    // With reduced motion the line is redrawn a few times a second, without the moving pen.
    if (this.calm && now - this.last < 250) { this.raf = requestAnimationFrame(this.frame); return }
    const dt = Math.min(0.3, Math.max(0, (now - this.last) / 1000))
    this.last = now
    const writes = ['reading', 'listening', 'writing'].includes(this.mode)
    if (writes) this.advance(dt, now)
    if (this.mode === 'idle' && this.lines[0].length) {
      this.fade -= this.calm ? 1 : dt * 2.5
      if (this.fade <= 0) this.clear('blue')
    }
    const rows = Math.max(1, Math.floor(this.height / ROW))
    const target = Math.max(0, this.lines.length + FIRST_ROW - rows) * ROW
    this.scroll = this.calm || Math.abs(target - this.scroll) < 0.5 ? target : this.scroll + (target - this.scroll) * Math.min(1, dt * 7)
    const arrived = this.movePen(dt)
    this.draw()
    const settling = !arrived || this.scroll !== target || (this.mode === 'idle' && this.lines[0].length)
    if (writes || settling) this.raf = requestAnimationFrame(this.frame)
  }

  advance(dt, now) {
    const heard = this.mode === 'writing' ? 0.32 + 0.12 * Math.sin(now / 170) : this.readLevel()
    this.level += (heard - this.level) * Math.min(1, dt * (heard > this.level ? 28 : 11))
    const steps = Math.max(1, Math.round(dt * 60))
    for (let i = 0; i < steps; i++) {
      const step = dt / steps
      this.x += SPEED * step
      // Loops start and end on the line, so pauses stay flat. Each one gets its own height, like letters.
      if (this.phase > 0 || this.level > 0.06) this.phase += Math.PI * 2 * LOOP * step
      if (this.phase >= Math.PI * 2) { this.phase = 0; this.size = 0.62 + Math.random() * 0.38 }
      const height = this.phase ? (0.16 + this.level * 0.84) * 28 * this.size : 0
      const line = this.lines[this.lines.length - 1]
      line.push(this.x + Math.sin(this.phase) * height * 0.3, (height * (1 - Math.cos(this.phase))) / 2)
      if (this.x > this.width - MARGIN - 26) this.newLine()
    }
  }

  draw() {
    const { ctx, width, height, lines } = this
    if (!width) return
    ctx.clearRect(0, 0, width, height)
    ctx.lineWidth = 1
    ctx.strokeStyle = this.colors.rule
    ctx.beginPath()
    for (let y = ROW - (this.scroll % ROW) - 0.5; y < height; y += ROW) { ctx.moveTo(0, y); ctx.lineTo(width, y) }
    ctx.stroke()

    ctx.lineWidth = 1.9
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.strokeStyle = this.colors[this.ink]
    ctx.globalAlpha = Math.max(0, this.fade)
    const base = (row) => (row + FIRST_ROW + 1) * ROW - 2 - this.scroll
    lines.forEach((line, row) => {
      const y = base(row)
      if (y < -ROW || !line.length) return
      ctx.beginPath()
      ctx.moveTo(MARGIN + line[0], y - line[1])
      for (let i = 2; i < line.length; i += 2) ctx.lineTo(MARGIN + line[i], y - line[i + 1])
      ctx.stroke()
    })
    ctx.globalAlpha = 1

    this.pen.style.transform = `translate(${this.tip.x}px, ${this.tip.y}px) rotate(32deg)`
    this.pen.dataset.ink = this.ink
  }

  /** Where the tip belongs: on the end of the ink, or laid aside when there is none. */
  penTarget() {
    const line = this.lines[this.lines.length - 1]
    if (!line.length) return [this.width - 90, this.height - 12]
    const y = (this.lines.length + FIRST_ROW) * ROW - 2 - this.scroll
    return [MARGIN + line[line.length - 2], y - line[line.length - 1]]
  }

  /** Follows the ink exactly, glides over larger gaps. Returns true once it is there. */
  movePen(dt) {
    const [x, y] = this.penTarget()
    const far = Math.hypot(x - this.tip.x, y - this.tip.y) > 14
    const pull = far && !this.calm ? Math.min(1, dt * 14) : 1
    this.tip.x += (x - this.tip.x) * pull
    this.tip.y += (y - this.tip.y) * pull
    return !far
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.observer.disconnect()
  }
}

const CAMERA_ERRORS = {
  NotAllowedError: 'Camera access is blocked. Allow it from the icon in the address bar, then try again.',
  NotReadableError: 'Another app or tab is using your camera. Close it, then try again.',
  AbortError: 'Another app or tab is using your camera. Close it, then try again.',
  NotFoundError: 'No camera was found on this device.',
  OverconstrainedError: 'No camera was found on this device.',
}

function Camera() {
  const [wanted, setWanted] = useState(() => getPref('camera', true))
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const videoRef = useRef(null)

  useEffect(() => {
    if (!wanted) return
    let stream = null
    let over = false
    const ask = navigator.mediaDevices?.getUserMedia
      ? navigator.mediaDevices.getUserMedia({ video: { width: 480, facingMode: 'user' } })
      : Promise.reject(new Error('unsupported'))
    ask.then(s => {
      if (over) { s.getTracks().forEach(t => t.stop()); return }
      stream = s
      setError('')
      if (videoRef.current) {
        videoRef.current.srcObject = s
        videoRef.current.play?.().catch(() => {})
      }
    }).catch(err => {
      if (!over) setError(CAMERA_ERRORS[err?.name] || "The camera didn't start. Try again, or carry on without it.")
    })
    return () => { over = true; stream?.getTracks().forEach(t => t.stop()) }
  }, [wanted, attempt])

  const choose = (on) => { setWanted(on); setPref('camera', on); setError('') }

  if (!wanted) return (
    <aside className="rm-cam is-off" aria-label="Camera">
      <button className="btn rm-tool" onClick={() => choose(true)}><Icon name="camera" />Turn on camera</button>
    </aside>
  )
  return (
    <aside className={`rm-cam ${error ? 'is-error' : ''}`} aria-label="Camera">
      {error ? (
        <>
          <p>{error} You don&apos;t need it to be scored.</p>
          <div className="rm-cam-row">
            <button className="btn rm-tool" onClick={() => setAttempt(attempt + 1)}>Try again</button>
            <button className="btn rm-tool" onClick={() => choose(false)}>Go without</button>
          </div>
        </>
      ) : (
        <>
          <video ref={videoRef} autoPlay muted playsInline aria-label="Your camera" />
          <button className="btn rm-tool" onClick={() => choose(false)} aria-label="Turn off camera"><Icon name="camera" /><span>Turn off camera</span></button>
          <p>Only you see this. It isn&apos;t recorded or scored.</p>
        </>
      )}
    </aside>
  )
}

function Finish({ user, room, session, active, waiting, offline, needLogin, finish, finishError, refused, redone, interview }) {
  const navigate = useNavigate()
  const headingRef = useRef(null)
  const { answers, questions, redo } = session
  const scored = answers.filter(a => a.state === 'scored').length
  const failed = answers.filter(a => a.state === 'failed').length
  const allScored = scored === answers.length
  const building = finish === 'summary' || finish === 'saving'

  useEffect(() => { headingRef.current?.focus(); window.scrollTo(0, 0) }, [])
  useEffect(() => { if (allScored && finish === 'idle' && !needLogin) room.finish() }, [allScored, finish, needLogin, room])

  // One that may still be stored stays on this device, so it can be saved later.
  const viewRedo = () => (refused === 'no' ? room.showRefused() : navigate(`/scorecard/${redone.interview_id}`, { state: waitingState(user, redone) }))

  const marking = waiting === 'busy' ? 'The scoring service is busy. We will try again in a moment.'
    : waiting === 'unreachable' ? "We can't reach the server. We will try again in a moment."
      : redo ? 'Your scorecard opens by itself.' : 'Marking your last answers. Your scorecard opens by itself.'
  // A redo is one answer, so its words are about that one.
  const redoWords = () => (needLogin ? ['Sign in to get your score', 'Your answer is safe on this device. Sign in again, then choose Continue on your dashboard.']
    : offline ? ["You're offline", `Your ${allScored ? 'result' : 'answer'} is safe on this device. We carry on by ourselves when you are back online.`]
    : finish === 'failed' && refused ? ["We couldn't store this redo", refused === 'gone' ? 'The interview it belongs to is no longer on your account. Your marked answer is kept on this device.' : finishError]
    : finish === 'failed' ? ['Your result is safe on this device', `It isn't stored with your interview yet. ${finishError}`]
    : building ? ['Your answer is marked', 'Storing it with your interview.']
    : failed ? ["We couldn't score your answer", 'Nothing was stored. Your answer is kept on this device, so you can try again now or come back later.']
      : ['Marking your answer', marking])
  const [title, detail] = redo ? redoWords() : needLogin ? ['Sign in to get your scorecard', 'Your answers are safe on this device. Sign in again, then choose Continue on your dashboard.']
    : offline ? ["You're offline", `Your ${finish === 'failed' ? 'results' : 'answers'} are safe on this device. We carry on by ourselves when you are back online.`]
    : finish === 'failed' ? ['Your results are safe on this device', `They are not in your history yet. ${finishError}`]
    : finish === 'nothing' ? ["We couldn't score any of your answers", 'Nothing was added to your history. Your answers are kept on this device, so you can try again now or come back later.']
      : finish === 'summary' ? ['All done', 'Writing your summary.']
        : finish === 'saving' ? ['All done', 'Saving your interview.']
          : failed && !answers.some(a => a.state === 'pending') ? [`${failed} ${failed === 1 ? 'answer' : 'answers'} couldn't be scored`, scored ? 'Your answers are kept. Try scoring again, or finish and see the rest.' : 'Your answers are kept on this device. Try again now, or come back later.']
            : ['That was the last question', marking]

  const label = (a) => (a.state === 'scored' ? (a.result.status === 'not_answered' ? 'No answer' : redo ? `Scored ${a.result.final_score.toFixed(1)}` : 'Scored') : a.state === 'failed' ? "Couldn't score" : a.index === active && !waiting ? 'Scoring' : 'Waiting')

  return (
    <main className="rm-finish">
      <h1 ref={headingRef} tabIndex={-1}>{title}</h1>
      <p className="rm-finish-detail" role="status">{building && <Spinner label="Working" />}{detail}</p>

      <ol className="rm-list">
        {answers.map(a => (
          <li key={a.index} className={a.result?.status === 'not_answered' ? '' : `is-${a.state}`}>
            <span className="rm-list-n">{(redo?.index ?? a.index) + 1}.</span>
            <span className="rm-list-q">{questions[a.index].question}</span>
            <span className="rm-list-state">
              {a.state === 'scored' && a.result.status !== 'not_answered' && <Icon name="tick" />}
              {a.state === 'pending' && a.index === active && !waiting && !needLogin && <Spinner label="Scoring" />}
              {label(a)}
            </span>
            {a.state === 'failed' && (
              <span className="rm-list-fix">{a.error} {!building && <button className="rm-link" onClick={() => room.retry(a.index)}>Try again</button>}</span>
            )}
          </li>
        ))}
      </ol>

      <div className="rm-dock">
        {finish === 'failed' && (
          <>
            {!refused && <button className="btn rm-primary" onClick={() => room.finish(true)}>Try saving again</button>}
            {redo ? <button className={`btn ${refused ? 'rm-primary' : 'rm-secondary'}`} onClick={viewRedo}>View it anyway</button>
              : <button className="btn rm-secondary" onClick={() => navigate('/scorecard', { state: own(user, { interview, unsaved: true }) })}>View results anyway</button>}
          </>
        )}
        {offline && !needLogin && finish !== 'failed' && <button className="btn rm-secondary" onClick={room.resume}>Try now</button>}
        {!offline && finish !== 'failed' && !building && failed > 0 && (
          <button className="btn rm-primary" onClick={() => room.retry()}>{failed > 1 ? 'Try all again' : 'Try again'}</button>
        )}
        {redo && !needLogin && !building && !allScored && (failed > 0 || waiting || offline) && <Link className="btn rm-secondary" to={`/scorecard/${redo.interview_id}`} state={waitingState(user, redo)}>Back to the scorecard</Link>}
        {finish === 'idle' && !needLogin && !offline && scored > 0 && (failed > 0 || waiting) && (
          <button className="btn rm-secondary" onClick={() => room.finish(true)}>Finish without {answers.length - scored === 1 ? 'it' : 'these'}</button>
        )}
      </div>
    </main>
  )
}

const ICONS = {
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />,
  keyboard: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6.5 10h.01M10.2 10h.01M13.8 10h.01M17.5 10h.01M8 14.2h8" /></>,
  replay: <path d="M4 5v5h5M4.6 10A8 8 0 1 1 4 14" />,
  speaker: <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" />,
  muted: <path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4zM16 9.5l5 5M21 9.5l-5 5" />,
  camera: <><rect x="2.5" y="6.5" width="13" height="11" rx="2" /><path d="M15.5 11l6-3.5v9l-6-3.5" /></>,
  tick: <path d="M5 12.5l4.5 4.5L19 7" />,
}

function Icon({ name }) {
  return <svg className="rm-icon" viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>
}
