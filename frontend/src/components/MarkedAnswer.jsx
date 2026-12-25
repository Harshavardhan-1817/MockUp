import './MarkedAnswer.css'

/** The student's own words on ruled paper, with the marker's notes beside them. `markup` comes from markUp(). */
export function MarkedAnswer({ markup: { segments, notes }, strengths, fixes }) {
  const loose = strengths.filter((s, i) => s.why && !notes.some(n => n.kind === 'good' && n.index === i))
  return (
    <>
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
      {loose.length > 0 && (
        <div className="ma-loose">
          <h4>What worked</h4>
          {loose.map((s, i) => <p key={i}>{s.why}</p>)}
        </div>
      )}
    </>
  )
}
