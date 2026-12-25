import { Link } from 'react-router-dom'
import { levelFor } from '../lib/levels'

export function Logo({ to = '/' }) {
  return (
    <Link to={to} className="logo" aria-label="MockUp home">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="7" fill="var(--pen)" />
        <path d="M7 17.5l5.5 5.5L25 9.5" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      MockUp
    </Link>
  )
}

export function TopBar({ home = '/', children }) {
  return (
    <header className="topbar">
      <div className="wrap topbar-in">
        <Logo to={home} />
        <nav className="topbar-actions" aria-label="Main">{children}</nav>
      </div>
    </header>
  )
}

export function Spinner({ label = 'Loading' }) {
  return <span className="spinner" role="status" aria-label={label} />
}

/** "Getting there" style chip. Pass score = null for "Not scored". */
export function LevelChip({ score }) {
  const level = levelFor(score)
  return <span className={`chip ${level.chip}`}>{level.label}</span>
}
