import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { AuthForm, AuthLayout, PasswordLinkForm } from '../components/AuthLayout'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [forgot, setForgot] = useState(false)

  // App.jsx opens the dashboard once Supabase reports the new login.
  const signIn = () => supabase.auth.signInWithPassword({ email: email.trim(), password })

  if (forgot) return (
    <AuthLayout title="Set a new password">
      <p>We'll email you a link to choose a new password. This also works if you have only used Google so far.</p>
      <PasswordLinkForm email={email} setEmail={setEmail} />
      <p className="au-switch"><button type="button" className="au-link" onClick={() => setForgot(false)}>Back to sign in</button></p>
    </AuthLayout>
  )

  return (
    <AuthLayout title="Sign in">
      <AuthForm action="Sign in" email={email} setEmail={setEmail} password={password} setPassword={setPassword} onSubmit={signIn} />
      <p className="au-switch"><button type="button" className="au-link" onClick={() => setForgot(true)}>Forgot your password, or never set one?</button></p>
      <p className="au-switch">New here? <Link to="/signup">Create an account</Link></p>
    </AuthLayout>
  )
}
