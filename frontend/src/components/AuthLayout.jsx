import { useState } from 'react'
import { supabase } from '../supabase'
import { authErrorText } from '../lib/authErrors'
import { useAuthSubmit } from '../lib/useAuthSubmit'
import { Orb } from './Orb'
import { Logo } from './ui'
import '../pages/Auth.css'

export function AuthLayout({ title, children }) {
  return (
    <div className="page au-page">
      <div className="au-side">
        <header className="au-top"><Logo /></header>
        <main className="au-main">
          <div className="au-card">
            <h1>{title}</h1>
            {children}
          </div>
        </main>
      </div>
      <div className="au-art" aria-hidden="true"><Orb /></div>
    </div>
  )
}

function EmailField({ email, setEmail }) {
  return (
    <div className="field">
      <label htmlFor="email">Email</label>
      <input id="email" name="email" className="input" type="email" autoComplete="email" inputMode="email"
        value={email} onChange={e => setEmail(e.target.value)} required />
    </div>
  )
}

export function PasswordField({ password, setPassword, newPassword = false }) {
  return (
    <div className="field">
      <label htmlFor="password">Password</label>
      <input id="password" name="password" className="input" type="password"
        autoComplete={newPassword ? 'new-password' : 'current-password'} minLength={newPassword ? 6 : undefined}
        aria-describedby={newPassword ? 'password-hint' : undefined}
        value={password} onChange={e => setPassword(e.target.value)} required />
      {newPassword && <p className="hint" id="password-hint">Use 6 or more characters.</p>}
    </div>
  )
}

export function SubmitButton({ error, busy, action }) {
  return (
    <>
      <div role="alert">{error && <p className="notice notice-bad au-error">{error}</p>}</div>
      <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
        {busy && <span className="spinner" aria-hidden="true" />}
        {busy ? 'One moment' : action}
      </button>
    </>
  )
}

/** Asks for the email address and sends a link to set a password. Works for accounts made with Google too. */
export function PasswordLinkForm({ email, setEmail }) {
  const [sentTo, setSentTo] = useState('')
  const { error, busy, submit } = useAuthSubmit(async () => {
    const to = email.trim()
    // The dashboard address, because Supabase already allows it for Google. supabase.js opens the password page.
    const res = await supabase.auth.resetPasswordForEmail(to, { redirectTo: `${window.location.origin}/dashboard` })
    if (!res.error) setSentTo(to)
    return res
  })

  if (sentTo) return (
    <div className="au-done" role="status">
      <p>If <b>{sentTo}</b> has an account, a link is on its way. Open it to choose your password.</p>
      <p className="hint">Nothing after a few minutes? Look in your spam folder.</p>
    </div>
  )

  return (
    <form onSubmit={submit}>
      <EmailField email={email} setEmail={setEmail} />
      <SubmitButton error={error} busy={busy} action="Email me a link" />
    </form>
  )
}

/** Google button, "or" line, and the email and password form. */
export function AuthForm({ action, email, setEmail, password, setPassword, newPassword = false, onSubmit }) {
  const { error, setError, busy, submit } = useAuthSubmit(onSubmit)

  const google = async () => {
    setError('')
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}/dashboard` },
      })
      if (error) setError(authErrorText(error))
    } catch (e) {
      setError(authErrorText(e))
    }
  }

  return (
    <>
      <button type="button" className="btn btn-outline btn-block" onClick={google}>
        <GoogleMark /> Continue with Google
      </button>
      <p className="au-or"><span>or use your email</span></p>
      <form onSubmit={submit}>
        <EmailField email={email} setEmail={setEmail} />
        <PasswordField newPassword={newPassword} password={password} setPassword={setPassword} />
        <SubmitButton error={error} busy={busy} action={action} />
      </form>
    </>
  )
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59a14.5 14.5 0 0 1 0-9.18l-7.98-6.19a24 24 0 0 0 0 21.56l7.98-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}
