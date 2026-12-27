import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { splitSentences } from '../lib/attempts'
import { errorText } from '../lib/results'
import './ReviewMark.css'

const MARKS = ['missing', 'partly covered', 'covered']
const MAX_REASON = 500
const MAX_PIECES = 40 // the same limits as in the backend
const MAX_QUOTE = 4000 // characters

/**
 * "Question this mark" for one checklist item: the student points at their own words.
 * `onReply` gets what was asked and the reply.
 */
export function ReviewMark({ user, interviewId, index, attempt, item, answer, followUp, review, onReply }) {
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState([])
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [full, setFull] = useState(false)
  const sending = useRef(false)
  const here = useRef(true)
  const panel = useRef(null)
  const opener = useRef(null)
  const result = useRef(null)
  const id = useId()
  const pieces = useMemo(() => (open ? [answer, followUp].map(splitSentences) : []), [open, answer, followUp])

  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  // The reply takes the place of the form, so focus goes there. Not when an old review is simply shown.
  useEffect(() => {
    if (review && sending.current) { sending.current = false; result.current?.focus() }
  }, [review])
  useEffect(() => {
    if (open) panel.current?.focus()
  }, [open])

  if (review) return <Reply review={review} ref={result} />
  if (item.mark >= 2) return null

  const quoteOf = (keys) => pieces.flatMap((list, part) => list.filter((_, i) => keys.includes(`${part}-${i}`))).join('\n')
  const toggle = (key) => {
    if (busy) return
    const next = chosen.includes(key) ? chosen.filter(k => k !== key) : [...chosen, key]
    const tooMuch = next.length > chosen.length && (next.length > MAX_PIECES || quoteOf(next).length > MAX_QUOTE)
    setError('')
    setFull(tooMuch)
    if (!tooMuch) setChosen(next)
  }
  const close = () => { setOpen(false); setError(''); opener.current?.focus() }

  const send = async () => {
    if (sending.current) return
    const quote = quoteOf(chosen)
    if (!quote) { setError('Tap at least one part of your answer first.'); return }
    sending.current = true
    setBusy(true)
    setError('')
    setFull(false)
    const asked = { index, attempt, item_id: item.id, quote, reason: reason.trim() }
    try {
      const reply = await api.review(user.id, interviewId, { ...asked, reason: asked.reason || undefined })
      if (here.current) await onReply({ ...asked, from: item.mark }, reply)
    } catch (e) {
      sending.current = false
      if (here.current) setError(errorText(e, 'Your question didn’t go through. Please try again.'))
    } finally {
      if (here.current) setBusy(false)
    }
  }

  return (
    <div className="rv no-print">
      <button ref={opener} className="rv-open" aria-expanded={open} aria-controls={id} onClick={() => (open ? close() : setOpen(true))} disabled={busy}>
        Question this mark<span className="sr-only">: {item.label}</span>
      </button>
      <div id={id} hidden={!open} className="rv-form" ref={panel} tabIndex={-1} role="group" aria-label={`Question the mark for ${item.label}`}>
        <p>{item.evidence ? 'This mark is based on the words quoted above.' : item.mark > 0 ? 'The marker’s quote for this didn’t match your exact words, so nothing is quoted.' : 'The marker found nothing for this in your answer.'} Tap the words that show “{item.label}”.</p>
        <p><b>Your mark can go up or stay, never down.</b> Only the words you tap can raise it. You can question each mark once.</p>
        <div className="rv-pieces">
          {pieces.map((list, part) => list.length > 0 && (
            <div key={part} role="group" aria-label={part ? 'Your follow-up answer' : 'Your answer'}>
              {part > 0 && <p className="rv-part">Your follow-up answer</p>}
              {list.map((text, i) => (
                <button key={i} aria-pressed={chosen.includes(`${part}-${i}`)} onClick={() => toggle(`${part}-${i}`)} aria-disabled={busy}><span>{text}</span></button>
              ))}
            </div>
          ))}
        </div>
        <label htmlFor={`${id}-why`}>Why should it count? (optional)</label>
        <input id={`${id}-why`} className="input" value={reason} maxLength={MAX_REASON} onChange={e => setReason(e.target.value)} disabled={busy} autoComplete="off" />
        <p role="status" className="rv-full">{full && `That part wasn’t added. You can send at most ${MAX_PIECES} parts or ${MAX_QUOTE.toLocaleString('en-IN')} characters. Keep the ones that show this best.`}</p>
        <div role="alert">{error && <p className="notice notice-bad">{error}</p>}</div>
        <div className="rv-actions">
          {/* never disabled: that would drop the keyboard focus */}
          <button className="btn btn-primary" onClick={send} aria-disabled={busy}>
            {busy && <span className="spinner" aria-hidden="true" />}{busy ? 'Checking' : 'Send'}
          </button>
          <button className="btn btn-quiet" onClick={close} disabled={busy}>Close</button>
        </div>
      </div>
    </div>
  )
}

function Reply({ review, ref }) {
  const { from, to, quote, reply, unstored, earlier } = review
  const went = from !== null && to !== null && to > from
  return (
    <div className="rv-reply" ref={ref} tabIndex={-1} role="group" aria-label="Reply to your question about this mark">
      <p><b>{went ? `Mark raised from ${MARKS[from] || 'lower'} to ${MARKS[to] || 'higher'}.` : 'You questioned this mark. It stays the same.'}</b></p>
      {earlier && <p>You had already questioned this mark, in another tab or on another device. This is the first decision. The words you just chose weren’t looked at.</p>}
      {reply && <p>{reply}</p>}
      {quote && (!went || earlier) && <p className="rv-quote">You pointed at: “{quote.replace(/\n+/g, ' … ')}”</p>}
      {unstored && <p className="hint">This reply {went && 'and the new mark '}couldn’t be stored on your account, so {went ? 'they' : 'it'} will be gone when you leave or refresh this page.</p>}
    </div>
  )
}
