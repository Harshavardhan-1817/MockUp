import { lightUp } from '../lib/markup'
import './MarkedAnswer.css'

/** An answer with only the words behind one checklist item lit. */
export function LitAnswer({ text, evidence }) {
  return <p className="words">{lightUp([text], evidence).parts[0].map((s, i) => (s.kind ? <mark key={i} className="good lit">{s.text}</mark> : s.text))}</p>
}

/** One answer in the student's own words, with the marker's notes below it. `segments` and `notes` come from markUp().
    With `evidence`, the words behind that checklist item are lit instead of the notes' words. */
export function MarkedAnswer({ text, evidence, segments, notes, strengths, fixes }) {
  return (
    <div className="ma">
      {evidence ? <LitAnswer text={text} evidence={evidence} /> : (
        <p className="words">{segments.map((s, i) => s.kind
          ? <span key={i}><mark className={s.kind}>{s.text}</mark><sup aria-hidden="true">{s.n}</sup></span>
          : s.text)}</p>
      )}
      {notes.length > 0 && (
        <ul className="ma-notes" aria-label="Marker's notes">
          {notes.map(n => {
            const item = n.kind === 'good' ? strengths[n.index] : fixes[n.index]
            return (
              <li key={n.n}>
                <span className={`ma-n ma-${n.kind}`} aria-hidden="true">{n.n}</span>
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
