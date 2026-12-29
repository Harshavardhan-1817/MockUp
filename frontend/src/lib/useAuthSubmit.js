import { useState } from 'react'
import { authErrorText } from './authErrors'

/** Runs a login request once at a time and turns its failure into a sentence. */
export function useAuthSubmit(request) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const { error } = await request()
      if (error) setError(authErrorText(error))
    } catch (e) {
      setError(authErrorText(e))
    } finally {
      setBusy(false)
    }
  }
  return { error, setError, busy, submit }
}
