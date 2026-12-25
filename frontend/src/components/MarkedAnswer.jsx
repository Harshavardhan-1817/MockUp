import './MarkedAnswer.css'

/** One answer in the student's own words on ruled paper, with the marker's notes beside it. `segments` and `notes` come from markUp(). */
export function MarkedAnswer({ segments, notes, strengths, fixes }) {
  return (
    <div className={notes.length ? 'ma ma-noted' : 'ma'}>
      <div className="answer-sheet ma-sheet">
        <p>{segments.map((s, i) => s.kind
          ? <span key={i}><mark className={s.kind}>{s.text}</mark><sup aria-hidden="true">{s.n}</sup></span>
          : s.text)}</p>
      </div>
      {notes.length > 0 && (
        <ul className="ma-notes" aria-label="Marker's notes">
          {notes.map(n => {
            const item = n.kind === 'good' ? strengths[n.index] : fixes[n.index]
            return (
              <li key={n.n}>
                <span className="ma-n" aria-hidden="true">{n.n}</span>
                <p>
                  <span className="sr-only">About “{item.quote}”: </span>
                  <b>{n.kind === 'good' ? 'Good. ' : 'Fix. '}</b>
                  {n.kind === 'good' ? item.why : item.issue}
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** The good points that have no place on an answer. */
export function LooseNotes({ strengths, notes }) {
  const loose = strengths.filter((s, i) => s.why && !notes.some(n => n.kind === 'good' && n.index === i))
  if (!loose.length) return null
  return (
    <div>
      <h4>What worked</h4>
      {loose.map((s, i) => <p key={i}>{s.why}</p>)}
    </div>
  )
}
