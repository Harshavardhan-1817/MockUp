import './Checklist.css'

const STATUS = {
  present: { text: 'Covered', path: 'M4 10.5l4 4 8-9' },
  partial: { text: 'Partly covered', path: 'M4 11c2.5-4 4.5-4 6-1s3.5 3 6-1' },
  missing: { text: 'Missing', path: 'M5 5l10 10M15 5L5 15' },
}

/** The marking checklist: one line per item with its status and the marker's note. */
export function Checklist({ items }) {
  return (
    <ul className="ck">
      {items.map((item, i) => {
        const key = STATUS[item.status] ? item.status : 'missing'
        return (
          <li key={item.id || i} className={`ck-${key}`}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d={STATUS[key].path} /></svg>
            <div>
              <p className="ck-line"><b>{item.label}</b> <span>{STATUS[key].text}</span></p>
              {item.note && <p className="ck-note">{item.note}</p>}
              {item.evidence && <p className="ck-note">You said: “{item.evidence}”</p>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
