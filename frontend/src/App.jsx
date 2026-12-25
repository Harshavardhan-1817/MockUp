import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { lazy, Suspense, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { Spinner } from './components/ui'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Signup from './pages/Signup'

// Loaded when needed, so the landing page stays light on slow connections.
const Dashboard = lazy(() => import('./pages/Dashboard'))
const InterviewSetup = lazy(() => import('./pages/InterviewSetup'))
const InterviewRoom = lazy(() => import('./pages/InterviewRoom'))
const Scorecard = lazy(() => import('./pages/Scorecard'))

function App() {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null)
      setLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => {
      setUser(session?.user ?? null)
    })
    return () => subscription.unsubscribe()
  }, [])

  if (loading) return <div className="center-screen"><Spinner label="Loading MockUp" /></div>

  return (
    <BrowserRouter>
      <Suspense fallback={<div className="center-screen"><Spinner label="Loading page" /></div>}>
      <Routes>
        <Route path="/" element={<Landing user={user} />} />
        <Route path="/login" element={!user ? <Login /> : <Navigate to="/dashboard" />} />
        <Route path="/signup" element={!user ? <Signup /> : <Navigate to="/dashboard" />} />
        <Route path="/dashboard" element={user ? <Dashboard user={user} /> : <Navigate to="/login" />} />
        <Route path="/setup" element={user ? <InterviewSetup user={user} /> : <Navigate to="/login" />} />
        <Route path="/interview" element={user ? <InterviewRoom user={user} /> : <Navigate to="/login" />} />
        <Route path="/scorecard/:id" element={user ? <Scorecard user={user} /> : <Navigate to="/login" />} />
        <Route path="/scorecard" element={user ? <Scorecard user={user} /> : <Navigate to="/login" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

export default App
