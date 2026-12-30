import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { attemptName, attemptsOf, latestOf, MAX_REDOS, redosUsed } from '../lib/attempts'
import { TYPE_LABELS } from '../lib/levels'
import { lightUp, markUp } from '../lib/markup'
import { costliest, lostPoints } from '../lib/points'
import { AttemptScores, AttemptSwitch, BeforeAfter } from './Attempts'
import { Checklist } from './Checklist'
import { CompanyCheck } from './CompanyCheck'
import { LooseNotes, MarkedAnswer } from './MarkedAnswer'
import { RedoNote } from './RedoNote'
import { ReviewMark } from './ReviewMark'

const COSTS_SHOWN = 3

const goodOf = (a) => (a.strengths.length || !a.old.good ? a.strengths : [{ quote: '', why: a.old.good }])
const fixesOf = (a) => (a.fixes.length || !a.old.missing ? a.fixes : [{ quote: '', issue: a.old.missing, fix: '' }])

function lineOf(a) {
  if (a.status === 'not_scored') return 'We couldn’t score this one. It doesn’t count towards your average.'
  if (a.status === 'not_answered') {
    return `${a.answer ? 'This answer was too short to mark' : 'You left this one blank'}, so it scores 0. A few honest sentences can earn more.`
  }
  return a.where_you_are || a.old.note
}

/** One question: the score, one line and the first fix. The marked answer opens on demand. `pending` = its redo that is not finished, see useRedo. */
export function MarkedQuestion({ user, interviewId, r, n, company, open, onToggle, fresh, next, alone, onNext, onWatch, onRedo, onReview, pending }) {
  const latest = latestOf(r)
  const newest = latest.attempt || 0
  const [picked, setPicked] = useState(null)
  // A redo that arrives while the student reads another attempt does not take its place.
  const [before, setBefore] = useState(newest)
  if (before !== newest) {
    setBefore(newest)
    if (open && picked === null) setPicked(before)
  }
  const shown = picked ?? newest
  const facts = [TYPE_LABELS[r.question_type], r.skill && r.skill.toLowerCase() !== 'general' && r.question_type !== 'company' && r.skill, r.source === 'resume' && 'From your resume'].filter(Boolean)
  const first = fixesOf(latest)[0]
  const line = lineOf(latest)
  const cost = latest.final_score > 0 ? costliest(latest) : [] // at 0 every point went
  const redone = newest > 0
  const bodyId = `marked-${n}`
  const questionable = (a) => !!interviewId && !a.unstored && a.status === 'answered' && !!(a.answer || a.follow_up?.answer)
  const canQuestion = questionable(latest) && latest.rubric.some(i => i.id && i.mark < 2 && !latest.reviews.some(v => v.item_id === i.id))
  const showChecklist = () => {
    flushSync(() => { setPicked(newest); if (!open) onToggle() })
    const checklist = document.getElementById(`checklist-${n}-${newest}`)
    checklist.open = true
    checklist.firstElementChild.focus({ preventScroll: true })
    checklist.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  return (
    <article className="sc-q" id={`question-${n}`} tabIndex={-1} aria-labelledby={`q-title-${n}`} aria-describedby={redone ? `q-change-${n}` : undefined}>
      <div className="sc-q-head">
        <div>
          <p className="sc-q-type">Question {n}{facts.length > 0 && ` · ${facts.join(' · ')}`}</p>
          <h3 id={`q-title-${n}`}>{r.question || 'This question wasn’t saved'}</h3>
        </div>
        <AttemptScores r={r} fresh={fresh} />
      </div>

      <RedoNote user={user} redo={pending} />
      {redone && <BeforeAfter r={r} id={`q-change-${n}`} next={next} alone={alone} onNext={onNext} />}
      {line && <p>{line}</p>}
      {cost.length > 0 && <p className="sc-cost"><b>Where the points went:</b> {cost.slice(0, COSTS_SHOWN).map(c => `${c.label} −${c.points.toFixed(1)}`).join(', ')}{cost.length > COSTS_SHOWN && `, and ${cost.length - COSTS_SHOWN} more in the checklist`}.</p>}
      {first && (
        <div className="sc-first">
          <h4>What to fix first</h4>
          <p><b>{first.issue}</b> {first.fix}</p>
        </div>
      )}

      <div className="sc-q-actions no-print">
        <button className="btn btn-outline" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
          {open ? 'Hide' : 'See'} {latest.status === 'not_answered' && !redone ? 'details' : 'marked answer'}<span className="sr-only"> to question {n}</span>
        </button>
        {onWatch && <button className="btn btn-outline" onClick={onWatch}>Watch your answer<span className="sr-only">, question {n}</span></button>}
        {onRedo && redosUsed(r) < MAX_REDOS && (!pending || pending.state === 'stored') && (
          <button className="btn btn-outline" onClick={onRedo}>Redo this answer<span className="sr-only">, question {n}</span></button>
        )}
        {canQuestion && <button className="sc-ask" onClick={showChecklist}>Think a mark is unfair? Question it in the checklist.<span className="sr-only"> Question {n}</span></button>}
      </div>
      {onRedo && open && r.question_type === 'company' && redosUsed(r) < MAX_REDOS && (
        <p className="hint no-print">A redo can’t check your facts about the company, because we don’t keep the whole About page text.</p>
      )}

      {/* everything stays in the page while hidden, for print and so that a half-made choice is kept */}
      <div id={bodyId} className="sc-q-body" hidden={!open}>
        {redone && <AttemptSwitch r={r} shown={shown} onShow={setPicked} />}
        {attemptsOf(r).map(a => (
          <div key={a.attempt} className="sc-attempt" hidden={a.attempt !== shown}>
            {redone && <h4 className="print-only">{attemptName(a.attempt)}, {a.final_score === null ? 'not scored' : `${a.final_score.toFixed(1)} out of 10`}</h4>}
            <Attempt a={a} company={company} isNewest={a.attempt === newest} checklistId={`checklist-${n}-${a.attempt}`} review={(item) => {
              if (!item.id || a.status !== 'answered') return null
              const review = a.reviews.find(v => v.item_id === item.id)
              // An attempt that is not on the account can't be looked at by the server.
              if (!review && !questionable(a)) return null
              return (
                <ReviewMark user={user} interviewId={interviewId} index={r.index} attempt={a.attempt} item={item}
                  answer={a.answer} followUp={a.follow_up?.answer || ''} review={review} onReply={onReview} />
              )
            }} />
          </div>
        ))}
      </div>
    </article>
  )
}

/** The marked answer of one attempt. The newest one's line and first fix are already shown above it. `review(item)` adds to a checklist item. */
export function Attempt({ a, company, isNewest, review, checklistId }) {
  const [lit, setLit] = useState(null) // the label of the checklist item whose words are lit in the answer
  const panesRef = useRef(null)
  const covered = a.rubric.filter(i => i.status === 'present').length
  const blank = a.status === 'not_answered'
  const good = goodOf(a)
  const fixes = fixesOf(a)
  const markup = markUp([a.answer, a.follow_up?.answer], { strengths: good, fixes })
  const noteFor = (i) => markup.notes.find(m => m.kind === 'fix' && m.index === i)
  const nextStep = a.next_step || a.old.tip
  const places = useMemo(() => new Map(a.rubric.map(i => [i, lightUp([a.answer, a.follow_up?.answer], i.evidence).notes.length])), [a])
  // The same item can come back as a new object, after a questioned mark.
  const litItem = lit && a.rubric.find(i => i.label === lit && places.get(i))
  const evidence = litItem?.evidence
  const light = (item) => {
    flushSync(() => setLit(item?.label ?? null))
    if (item) panesRef.current.querySelector('.lit')?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  const backToLine = () => {
    const line = panesRef.current.querySelector('.ck-quote[aria-pressed="true"]')
    line.focus({ preventScroll: true })
    line.scrollIntoView({ block: 'center' })
  }
  // On paper the marker's own notes and numbers belong together.
  useEffect(() => {
    const clear = () => flushSync(() => setLit(null))
    window.addEventListener('beforeprint', clear)
    return () => window.removeEventListener('beforeprint', clear)
  }, [])
  const hasChecklist = a.rubric.length > 0 && !blank
  const listed = fixes.map((f, i) => ({ f, note: noteFor(i) })).slice(isNewest ? 1 : 0)

  return (
    <>
      {!isNewest && lineOf(a) && <p>{lineOf(a)}</p>}
      <div className={hasChecklist ? 'sc-panes' : undefined} ref={panesRef}>
        <div className="sc-words">
          {a.answer
            ? <MarkedAnswer text={a.answer} evidence={evidence} segments={markup.parts[0]} notes={markup.notes.filter(m => m.part === 0)} strengths={good} fixes={fixes} />
            : !blank && <p className="hint">The words of this answer weren’t saved.</p>}
          {a.follow_up && (
            <section className="sc-follow" aria-label="Follow-up question">
              <h4>Follow-up: {a.follow_up.question}</h4>
              {a.follow_up.answer
                ? <MarkedAnswer text={a.follow_up.answer} evidence={evidence} segments={markup.parts[1]} notes={markup.notes.filter(m => m.part === 1)} strengths={good} fixes={fixes} />
                : <p className="hint">You skipped this one. That doesn’t lower your score.</p>}
            </section>
          )}
          {(a.answer || a.follow_up?.answer) && <LooseNotes strengths={good} notes={markup.notes} />}
          {evidence && <button className="btn sc-back no-print" onClick={backToLine}>Back to the checklist</button>}
        </div>
        {hasChecklist && (
          <details id={checklistId} className="sc-checklist" open>
            <summary>Checklist <span>{covered} of {a.rubric.length} fully covered</span></summary>
            <Checklist items={a.rubric} lost={lostPoints(a)} placesOf={i => places.get(i)} lit={litItem} onLight={light}>{review}</Checklist>
          </details>
        )}
      </div>
      {!a.answer && !a.follow_up?.answer && !blank && good.map((s, i) => s.why && <p key={i}><b>Good.</b> {s.why}</p>)}

      {listed.length > 0 && (
        <div>
          <h4>{isNewest ? 'Then fix' : 'What to fix'}</h4>
          <ol className="sc-fixes">
            {/* a fix marked on the answer already says what is wrong in its note */}
            {listed.map(({ f, note }, i) => (note && f.fix
              ? <li key={i}>{f.fix} <span>See note {note.n} on your {note.part ? 'follow-up answer' : 'answer'}.</span></li>
              : <li key={i}><b>{f.issue}</b>{f.fix && <span>{f.fix}</span>}</li>
            ))}
          </ol>
        </div>
      )}
      {nextStep && <div><h4>Next time</h4><p>{nextStep}</p></div>}

      {a.question_type === 'company' && a.status === 'answered' && <CompanyCheck company={company} items={a.company_check} />}
      {a.hints_used > 0 && <p className="hint">You used {a.hints_used} {a.hints_used === 1 ? 'hint' : 'hints'} on this question. Hints don’t change your score.</p>}

      <div className="sc-more">
        {blank && a.rubric.length > 0 && (
          <details>
            <summary>What a good answer covers</summary>
            <ul className="sc-bullets">{a.rubric.map((i, k) => <li key={k}>{i.label}</li>)}</ul>
          </details>
        )}
        {a.improved_answer && (
          <details>
            <summary>Your answer, improved</summary>
            <p className="sc-improved"><Brackets text={a.improved_answer} /></p>
            <p className="hint">An AI wrote this from your answer, so keep only what is true.{a.improved_answer.includes('[') && ' Words in [brackets] are facts only you know. Fill them in with what really happened.'}</p>
          </details>
        )}
        {!a.improved_answer && a.old.ideal && (
          <details>
            <summary>What a strong answer includes</summary>
            <p className="sc-improved">{a.old.ideal}</p>
          </details>
        )}
        {a.tips.length > 0 && (
          <details>
            <summary>How you said it <span>not part of your score</span></summary>
            <ul className="sc-bullets">{a.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>
            {a.follow_up?.answer && <p className="hint">This is about your first answer, not the follow-up.</p>}
          </details>
        )}
      </div>
    </>
  )
}

function Brackets({ text }) {
  return text.split(/(\[[^\]]+\])/).map((part, i) => (part.startsWith('[') ? <span key={i} className="sc-gap">{part}</span> : part))
}
