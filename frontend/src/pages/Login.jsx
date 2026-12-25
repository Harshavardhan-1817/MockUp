import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { AuthForm, AuthLayout } from '../components/AuthLayout'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  // App.jsx opens the dashboard once Supabase reports the new login.
  const signIn = () => supabase.auth.signInWithPassword({ email: email.trim(), password })

  return (
    <AuthLayout title="Sign in">
      <AuthForm action="Sign in" email={email} setEmail={setEmail} password={password} setPassword={setPassword} onSubmit={signIn} />
      <p className="au-switch">New here? <Link to="/signup">Create an account</Link></p>
    </AuthLayout>
  )
}
