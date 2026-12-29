import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { AuthLayout, PasswordField, PasswordLinkForm, SubmitButton } from '../components/AuthLayout'
import { useAuthSubmit } from '../lib/useAuthSubmit'

/** Where the link in the "set a password" email ends up (see supabase.js). The link signs the student in first. */
export default function ResetPassword({ user }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [done, setDone] = useState(false)
  const { error, busy, submit } = useAuthSubmit(async () => {
    const res = await supabase.auth.updateUser({ password })
    if (!res.error) setDone(true)
    return res
  })

  if (!user) return (
    <AuthLayout title="This link no longer works">
      <p role="status">Links from our emails work once and expire after a while. Get a new one to set your password.</p>
      <PasswordLinkForm email={email} setEmail={setEmail} />
      <p className="au-switch">Know your password? <Link to="/login">Sign in</Link></p>
    </AuthLayout>
  )

  if (done) return (
    <AuthLayout title="Password saved">
      <div className="au-done" role="status">
        <p>Next time, sign in with <b>{user.email}</b> and your new password.</p>
        <Link to="/dashboard" className="btn btn-primary btn-block">Go to your dashboard</Link>
      </div>
    </AuthLayout>
  )

  return (
    <AuthLayout title="Choose a password">
      <p className="au-wrap">For {user.email}</p>
      <form onSubmit={submit}>
        {/* lets password managers save the password under the right email */}
        <input type="email" name="email" autoComplete="username" value={user.email ?? ''} readOnly hidden />
        <PasswordField newPassword password={password} setPassword={setPassword} />
        <SubmitButton error={error} busy={busy} action="Save password" />
      </form>
    </AuthLayout>
  )
}
