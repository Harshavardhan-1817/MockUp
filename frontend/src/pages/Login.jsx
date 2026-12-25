import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { AuthForm, AuthLayout } from '../components/AuthLayout'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const navigate = useNavigate()

  const signIn = async () => {
    const res = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (!res.error) navigate('/dashboard')
    return res
  }

  return (
    <AuthLayout title="Sign in">
      <AuthForm action="Sign in" email={email} setEmail={setEmail} password={password} setPassword={setPassword} onSubmit={signIn} />
      <p className="au-switch">New here? <Link to="/signup">Create an account</Link></p>
    </AuthLayout>
  )
}
