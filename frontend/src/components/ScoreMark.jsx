import './ScoreMark.css'

/** A score as a large figure. */
export function ScoreMark({ score, size = 'md' }) {
  const none = score === null || score === undefined
  return (
    <span className={`score score-${size}`} role="img" aria-label={none ? 'Not scored' : `${score.toFixed(1)} out of 10`}>
      <span aria-hidden="true" className="score-figure">{none ? '–' : score.toFixed(1)}</span>
    </span>
  )
}
