import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { AuthForm, AuthLayout, PasswordLinkForm } from '../components/AuthLayout'

export default function Signup() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [done, setDone] = useState(false)
  const [taken, setTaken] = useState(false)

  const signUp = async () => {
    const res = await supabase.auth.signUp({ email: email.trim(), password })
    if (res.error) return res
    // For an email that already has an account Supabase reports success, sends no email and ignores
    // the new password. The empty identities list is the only sign of it.
    if (res.data?.user?.identities?.length === 0) setTaken(true)
    else setDone(true)
    return res
  }

  if (taken) return (
    <AuthLayout title="You already have an account">
      <p role="status">The password you just typed was not saved, because this email is already registered. If you joined with Google, <Link to="/login">sign in with Google</Link>. To use a password instead, get a link to set one.</p>
      <PasswordLinkForm email={email} setEmail={setEmail} />
      <p className="au-switch">Know your password? <Link to="/login">Sign in</Link></p>
    </AuthLayout>
  )

  if (done) return (
    <AuthLayout title="Check your email">
      <div className="au-done" role="status">
        <p>We sent a link to <b>{email.trim()}</b>. Open it to confirm your account, then sign in.</p>
        <p className="hint">Nothing after a few minutes? Look in your spam folder.</p>
        <Link to="/login" className="btn btn-primary btn-block">Go to sign in</Link>
      </div>
    </AuthLayout>
  )

  return (
    <AuthLayout title="Create your account">
      <AuthForm action="Create account" newPassword email={email} setEmail={setEmail} password={password} setPassword={setPassword} onSubmit={signUp} />
      <p className="au-switch">Already have an account? <Link to="/login">Sign in</Link></p>
    </AuthLayout>
  )
}
