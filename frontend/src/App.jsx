import { createBrowserRouter, Navigate, Route, RouterProvider, Routes } from 'react-router-dom'
import { lazy, Suspense, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { Spinner } from './components/ui'
import { PageError } from './components/PageError'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Signup from './pages/Signup'
import ResetPassword from './pages/ResetPassword'

// Loaded when needed, so the landing page stays light on slow connections.
const Dashboard = lazy(() => import('./pages/Dashboard'))
const InterviewSetup = lazy(() => import('./pages/InterviewSetup'))
const InterviewRoom = lazy(() => import('./pages/InterviewRoom'))
const Scorecard = lazy(() => import('./pages/Scorecard'))

function Pages() {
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
    <Suspense fallback={<div className="center-screen"><Spinner label="Loading page" /></div>}>
      {/* the key starts every page fresh when another student signs in, also from another tab */}
      <Routes key={user?.id}>
        <Route path="/" element={<Landing user={user} />} />
        <Route path="/login" element={!user ? <Login /> : <Navigate to="/dashboard" replace />} />
        <Route path="/signup" element={!user ? <Signup /> : <Navigate to="/dashboard" replace />} />
        <Route path="/reset-password" element={<ResetPassword user={user} />} />
        <Route path="/dashboard" element={user ? <Dashboard user={user} /> : <Navigate to="/login" replace />} />
        <Route path="/setup" element={user ? <InterviewSetup user={user} /> : <Navigate to="/login" replace />} />
        <Route path="/interview" element={user ? <InterviewRoom user={user} /> : <Navigate to="/login" replace />} />
        <Route path="/scorecard/:id" element={user ? <Scorecard user={user} /> : <Navigate to="/login" replace />} />
        <Route path="/scorecard" element={user ? <Scorecard user={user} /> : <Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

// A data router, because only that can ask before leaving a page (see InterviewRoom).
const router = createBrowserRouter([{ path: '*', element: <Pages />, errorElement: <PageError /> }])

export default function App() {
  return <RouterProvider router={router} />
}
