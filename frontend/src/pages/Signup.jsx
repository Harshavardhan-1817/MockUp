import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { AuthForm, AuthLayout } from '../components/AuthLayout'

export default function Signup() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [done, setDone] = useState(false)

  const signUp = async () => {
    const res = await supabase.auth.signUp({ email: email.trim(), password })
    if (!res.error) setDone(true)
    return res
  }

  if (done) return (
    <AuthLayout title="Check your email">
      <div className="au-done" role="status">
        <p>We sent a link to <b>{email.trim()}</b>. Open it to confirm your account, then sign in.</p>
        <p className="hint">Nothing after a few minutes? Look in your spam folder. If you already had an account with this email, just sign in.</p>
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
