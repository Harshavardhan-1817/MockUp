import { useEffect, useState } from 'react'
import { useRouteError } from 'react-router-dom'
import { Spinner } from './ui'

const RELOADED = 'mockup:reloaded'
const LATELY = 5 * 60 * 1000
// How Chrome, Firefox, Safari and Vite say that a page file could not be loaded.
const MISSING_FILE = /dynamically imported module|importing a module script|MIME type|preload CSS/i

/** After a deploy the old page files are gone and a reload fetches the new ones. Once: it must never loop. */
function canReload() {
  try {
    return navigator.onLine && Date.now() - Number(sessionStorage.getItem(RELOADED)) > LATELY
  } catch {
    return false // nowhere to remember it
  }
}

export function PageError() {
  const missing = MISSING_FILE.test(useRouteError()?.message)
  const [reloading] = useState(() => missing && canReload())

  useEffect(() => {
    if (!reloading) return
    try { sessionStorage.setItem(RELOADED, Date.now()) } catch { return }
    window.location.reload()
  }, [reloading])

  if (reloading) return <div className="center-screen"><Spinner label="Loading page" /></div>
  return (
    <main className="wrap wrap-narrow page-error" role="alert">
      <h1>This page didn&apos;t load</h1>
      <p>{missing ? 'Check your internet connection, then reload.' : 'Something went wrong on our side. Reloading usually fixes it.'} Answers you already submitted are safe.</p>
      <div>
        <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
        <a className="btn btn-quiet" href="/dashboard">Go to dashboard</a>
      </div>
    </main>
  )
}
