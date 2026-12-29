import './Checklist.css'

const STATUS = {
  present: { text: 'Covered', part: 1 },
  partial: { text: 'Partly covered', part: 0.6 },
  missing: { text: 'Missing', part: 0 },
}

/** A ring, filled as far as the item counts. */
export function StatusIcon({ status }) {
  const { part } = STATUS[status]
  return (
    <svg className="ring" viewBox="0 0 26 26" aria-hidden="true">
      <circle className="ring-track" cx="13" cy="13" r="10" />
      {part > 0 && <circle className="ring-part" cx="13" cy="13" r="10" pathLength="1" strokeDasharray={`${part} 1`} transform="rotate(-90 13 13)" />}
    </svg>
  )
}

/** The marking checklist: one line per item with its status and the marker's note. `lost` = the points each one cost. `children(item)` adds something below an item.
    `placesOf(item)` = in how many places its words stand in the answer on this page: then the quote is a button, `lit` is the item whose words are lit. */
export function Checklist({ items, lost, placesOf, lit, onLight, children }) {
  return (
    <ul className="ck">
      {items.map((item, i) => {
        const key = STATUS[item.status] ? item.status : 'missing'
        const places = placesOf?.(item) || 0
        const quote = item.evidence && <>You said: “{item.evidence.replace(/\n+/g, ' … ')}”</>
        return (
          <li key={item.id || i} className={`ck-${key}`}>
            <StatusIcon status={key} />
            <div>
              <p className="ck-line"><b>{item.label}</b> <span>{STATUS[key].text}{lost?.[i] >= 0.05 && `, −${lost[i].toFixed(1)}`}{lost?.[i] >= 0.05 && <span className="sr-only"> points</span>}</span></p>
              {item.note && <p className="ck-note">{item.note}</p>}
              {quote && (places
                ? <button type="button" className="ck-note ck-quote" aria-pressed={lit === item} onClick={() => onLight(lit === item ? null : item)}>{quote} <span>{lit === item ? places > 1 ? `Shown in ${places} places` : 'Shown in the answer' : 'Show in the answer'}</span></button>
                : <p className="ck-note">{quote}</p>)}
              {children?.(item)}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
