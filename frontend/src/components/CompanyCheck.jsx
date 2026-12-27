import './Checklist.css'

const VERDICTS = {
  matches: { look: 'present', text: 'Matches the page', path: 'M4 10.5l4 4 8-9' },
  differs: { look: 'partial', text: 'The page says something else', path: 'M10 4v7M10 15.5v.1' },
  not_on_page: { look: 'none', text: 'Not on the page you pasted', path: 'M5 10h10' },
}

/** What the student said about the company, next to what its About page says. */
export function CompanyCheck({ company, items }) {
  const unknown = items.some(i => i.verdict === 'not_on_page')
  return (
    <div>
      <h4>What you said about {company || 'the company'}</h4>
      {items.length > 0 ? (
        <>
          <ul className="ck">
            {items.map((item, i) => {
              const { look, text, path } = VERDICTS[item.verdict]
              return (
                <li key={i} className={`ck-${look}`}>
                  <svg viewBox="0 0 20 20" aria-hidden="true"><path d={path} /></svg>
                  <div>
                    <p className="ck-line"><b>You said: “{item.quote}”</b> <span>{text}</span></p>
                    {item.page_quote && <p className="ck-note">The page says: “{item.page_quote}”</p>}
                  </div>
                </li>
              )
            })}
          </ul>
          <p className="hint">Compared only with the About page text you pasted.{unknown && ' Not on the page doesn’t mean wrong. Make sure you know where you read it.'}</p>
        </>
      ) : (
        <p className="hint">Nothing was compared. This happens when the interview had no About page text, which “Retry same questions” leaves out too, or when nothing you said could be compared with it.</p>
      )}
    </div>
  )
}
