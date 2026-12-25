import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { MAX_CHARS, countWords, limitNote } from '../lib/limits'
import { clearResume, saveResume } from '../lib/resume'
import { Spinner } from './ui'

const MAX_FILE = 5 * 1024 * 1024
const SHORT = 40
const OR_PASTE = ' You can also paste the text below.'
const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)

function fileProblem(file) {
  if (!isPdf(file)) return "That file isn't a PDF. Save your resume as a PDF and choose it again, or paste the text below."
  if (!file.size) return 'That file is empty. Choose another one, or paste the text below.'
  if (file.size > MAX_FILE) return 'That file is larger than 5 MB. Export a smaller PDF, or paste the text below.'
  return ''
}

/** Upload or paste a resume. The text is kept on this device by lib/resume.js; the page holds it as `text`.
    `onFailed(true)` = a file could not be used, `onFailed(false)` = that is settled. */
export function ResumeField({ userId, text, setText, reading, setReading, onFailed }) {
  const [error, showError] = useState('')
  const setError = (message) => { showError(message); onFailed(!!message) }
  const [note, setNote] = useState('') // what to know about the text that was just read
  const [slow, setSlow] = useState(false)
  const [stored, setStored] = useState(true)
  const readRef = useRef(0) // counts reads, so a late answer to an older one is ignored
  const fileRef = useRef(null)
  const textRef = useRef(null)
  const pickRef = useRef(null)
  const errorRef = useRef(null)

  useEffect(() => () => { readRef.current = -1 }, [])
  useEffect(() => {
    if (!reading) return
    const timer = setTimeout(() => setSlow(true), 6000)
    return () => { clearTimeout(timer); setSlow(false) }
  }, [reading])
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'nearest' }) }, [error])

  const change = (value) => {
    setText(value)
    setStored(saveResume(userId, value))
  }

  const read = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = '' // so the same file can be chosen again
    if (!file) return
    const turn = ++readRef.current
    setNote('')
    setReading(false)
    const problem = fileProblem(file)
    setError(problem)
    if (problem) return
    setReading(true)
    try {
      const data = await api.readResume(userId, file)
      if (readRef.current !== turn) return
      const found = typeof data?.text === 'string' ? data.text.slice(0, MAX_CHARS) : ''
      if (!found.trim()) setError("We couldn't find any text in that PDF. Paste the text below instead.")
      else {
        change(found)
        setNote(data.shortened
          ? 'Your resume is long, so only the first part is here. Check that your best projects are in it, and fix anything that was read wrong.'
          : 'Check the text and fix anything that was read wrong.')
        textRef.current?.focus({ preventScroll: true })
      }
    } catch (err) {
      if (readRef.current !== turn) return
      const more = err.status === 404 || err.status === 405 || err.status === 401 || /paste/i.test(err.message) ? '' : OR_PASTE
      setError(err.message + more)
    } finally {
      if (readRef.current === turn) setReading(false)
    }
  }

  const stop = () => {
    readRef.current++
    setReading(false)
    setError('')
    setNote('')
    pickRef.current?.focus()
  }
  const remove = () => {
    stop()
    setText('')
    clearResume(userId)
    setStored(true)
  }

  const words = countWords(text)
  const limit = limitNote(text.length)

  return (
    <>
      <div className="su-row su-file">
        <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={read} aria-label="Resume PDF" />
        <button ref={pickRef} type="button" className="btn btn-outline" onClick={() => fileRef.current.click()}>
          {words ? 'Replace with a PDF' : 'Upload a PDF'}
        </button>
        {reading && <button type="button" className="btn btn-quiet" onClick={stop}>Cancel</button>}
        {!reading && text && <button type="button" className="btn btn-quiet" onClick={remove}>Remove</button>}
        {!reading && !text && <span className="hint">Up to 5 MB</span>}
      </div>
      <div role="status">
        {reading && <p className="hint su-server"><Spinner label="Reading" />{slow ? 'Still reading. The free server may be waking up, which can take up to a minute.' : 'Reading your resume'}</p>}
      </div>
      <div role="alert" ref={errorRef} className="su-inview">{error && <p className="notice notice-bad">{error}</p>}</div>

      <div className="field">
        <label htmlFor="resume">{words ? 'Your resume text' : 'Or paste the text'}</label>
        <textarea
          id="resume" ref={textRef} className="input" rows={words ? 8 : 3} value={text} maxLength={MAX_CHARS} readOnly={reading}
          aria-describedby="resume-hint resume-privacy" onChange={(e) => { setError(''); change(e.target.value) }}
        />
        <div id="resume-hint" className="hint" role="status">
          {note && words > 0 && <p className="su-warn">{note}</p>}
          {words > 0 && (
            <p>
              {words} {words === 1 ? 'word' : 'words'}.{limit && <span className="su-warn"> {limit}.</span>}
              {words < SHORT && <span className="su-warn"> Add your projects and what you did in them for better questions.</span>}
            </p>
          )}
          {!stored && <p className="su-warn">This browser couldn&apos;t store your resume, so it will be gone when you close this page.</p>}
        </div>
      </div>
      <p id="resume-privacy" className="hint">
        Kept on this device until you remove it or sign out. To write your questions, the text goes to our server and from there to Groq, the AI service, without the contact details we recognise.
        Your account only stores the questions and the lines they quote. A PDF is read on our server and not kept.
      </p>
    </>
  )
}
