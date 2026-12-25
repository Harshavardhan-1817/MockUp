import './ScoreMark.css'

/** A score written in red pen with a hand-drawn ring round it. */
export function ScoreMark({ score, size = 'md', animate = false }) {
  const none = score === null || score === undefined
  return (
    <span className={`mark-ring mark-${size}${animate ? ' mark-draw' : ''}`} role="img"
      aria-label={none ? 'Not scored' : `${score.toFixed(1)} out of 10`}>
      <svg viewBox="0 0 120 84" preserveAspectRatio="none" aria-hidden="true">
        <path pathLength="1" d="M88 10C62 1 25 5 11 26C-3 48 17 76 56 79C94 82 117 64 113 39C110 18 82 6 47 9" />
      </svg>
      <span aria-hidden="true" className="hand">{none ? '–' : score.toFixed(1)}</span>
    </span>
  )
}
