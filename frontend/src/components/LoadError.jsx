import { useState } from 'react'
import { signOut } from '../lib/authErrors'
import { errorText } from '../lib/results'

/** Failed to load: says why, then offers the one action that can help. */
export function LoadError({ title, error, onRetry }) {
  const [problem, setProblem] = useState('')
  const expired = error?.status === 401
  return (
    <div className="notice notice-bad load-error" role="alert">
      <b>{title}</b>
      <p>{errorText(error, 'Something went wrong. Please try again.')}</p>
      {!expired && !error?.retryAfter && <p>The free server sleeps when nobody is using it. It can take up to a minute to wake, so a second try often works.</p>}
      {problem && <p>{problem}</p>}
      {expired
        ? <button className="btn btn-outline" onClick={async () => setProblem(await signOut())}>Sign in again</button>
        : <button className="btn btn-outline" onClick={onRetry}>Try again</button>}
    </div>
  )
}
