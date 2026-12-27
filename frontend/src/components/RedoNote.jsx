import { useState } from 'react'
import { Link } from 'react-router-dom'
import { signOut } from '../lib/authErrors'
import { retryRedo } from '../lib/session'
import './RedoNote.css'

const KEPT = 'It’s kept on this device.'
// `action`: 'open' goes to the interview room, 'retry' tries again right here, 'login' signs in again.
const NOTES = {
  draft: { text: 'You started a redo, but it’s not submitted yet.', action: 'open' },
  elsewhere: { text: `You have a new answer that isn’t stored on your account yet. ${KEPT}`, action: 'open' },
  marking: { text: 'Your redo is being marked. The result appears here by itself.', busy: true },
  storing: { text: 'Your redo is marked. It’s being stored now.', busy: true },
  offline: { text: `Your redo is waiting for a connection. ${KEPT} We carry on by ourselves when you are back online.` },
  login: { text: `Your login expired. ${KEPT.replace('It’s', 'Your redo is')} Sign in again, then open this scorecard to finish it.`, action: 'login' },
  unmarked: { text: 'We couldn’t mark your redo. Your answer is kept on this device.', action: 'retry' },
  unstored: { text: `Your redo is marked, but not stored on your account yet. ${KEPT}`, action: 'retry' },
  kept: { text: `Your redo couldn’t be stored on your account. ${KEPT} If you start another one, we ask you first.`, action: 'retry' },
  refused: { text: `Your redo can’t be stored on your account. ${KEPT}` },
  gone: { text: `This interview is no longer on your account, so your redo can’t be stored with it. ${KEPT}` },
  stored: { text: 'Your redo is marked and stored.' },
}

/** How the redo of a question is doing, for a page that is not the interview room. `redo` comes from useRedo, or null. */
export function RedoNote({ user, redo }) {
  const [problem, setProblem] = useState('')
  const { text, busy, action } = NOTES[redo?.state] || {}
  return (
    <div className={text ? 'rn no-print' : 'rn-empty no-print'}>
      <p role="status">{busy && <span className="spinner" aria-hidden="true" />}<span>{text}{redo?.state === 'refused' && redo.error && ` ${redo.error}`}</span></p>
      {action === 'open' && <Link className="btn btn-primary" to="/interview">Continue your redo</Link>}
      {action === 'retry' && <button className="btn btn-primary" onClick={() => retryRedo(user.id)}>{redo.state === 'unmarked' ? 'Try again' : 'Try storing it again'}</button>}
      {action === 'login' && <button className="btn btn-primary" onClick={async () => setProblem(await signOut())}>Sign in again</button>}
      {problem && <p role="alert">{problem}</p>}
    </div>
  )
}
