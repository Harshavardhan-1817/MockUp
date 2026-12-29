import { attemptName, attemptsOf, betterEarlierRedo, compare, isGoodEnough, latestOf, MAX_REDOS, redosUsed } from '../lib/attempts'
import { StatusIcon } from './Checklist'
import { ScoreMark } from './ScoreMark'
import './Attempts.css'

const scoreText = (score) => (score === null ? '–' : score.toFixed(1))
const scoreWords = (score) => (score === null ? 'not scored' : `${score.toFixed(1)} out of 10`)

/** The newest score in the red ring. With a redo, the first one stands beside it, crossed out when it was beaten. */
export function AttemptScores({ r, fresh }) {
  const latest = latestOf(r)
  if (latest === r) return <ScoreMark score={r.final_score} />
  const beaten = compare(r, latest).change === 'better'
  return (
    <div className={fresh ? 'at-scores at-fresh' : 'at-scores'}>
      <p className="at-old">
        <span className="sr-only">First try {scoreWords(r.final_score)}, newest redo:</span>
        <span className={beaten ? 'hand at-beaten' : 'hand'} aria-hidden="true">{scoreText(r.final_score)}</span>
        <small aria-hidden="true">first try</small>
      </p>
      <ScoreMark score={latest.final_score} animate={fresh} />
    </div>
  )
}

function verdict({ change, diff, from }) {
  if (change === 'better') return [`Up ${diff.toFixed(1)} from your first try.`]
  if (change === 'same') return ['About the same as your first try.', 'AI marking wobbles a little, so half a point or less is not a real change.']
  if (change === 'lower') return [`${Math.abs(diff).toFixed(1)} lower than your first try.`, 'Your overall score doesn’t change.']
  if (change === 'blank') return ['This redo was blank or too short to mark, so it scores 0.', 'Your overall score doesn’t change.']
  return [from === null ? 'Your first try wasn’t scored, so there is nothing to compare.' : 'This redo wasn’t scored, so there is nothing to compare.']
}

const SLIPPED = 'Slipped since your first try'

function Items({ title, items }) {
  if (!items.length) return null
  return (
    <div className="at-items">
      <h4>{title}</h4>
      <ul>{items.map(({ label, mark }, i) => {
        const status = ['missing', 'partial', 'present'][mark]
        return <li key={i} className={`ck-${status}`}><StatusIcon status={status} /><span>{label}{title === SLIPPED && ` (now ${mark ? 'partly covered' : 'missing'})`}</span></li>
      })}</ul>
    </div>
  )
}

/** What the newest redo changed, and what to do next. `next` = {n, score} of the question to redo after this one, or null. */
export function BeforeAfter({ r, id, next, alone, onNext }) {
  const latest = latestOf(r)
  const change = compare(r, latest)
  const [head, more] = verdict(change)
  const best = betterEarlierRedo(r)
  const reachedBefore = !!best && isGoodEnough(best.final_score) && !isGoodEnough(latest.final_score)
  const good = isGoodEnough(latest.final_score) || reachedBefore
  const usedUp = redosUsed(r) >= MAX_REDOS
  return (
    <section className="at-change" aria-label="Before and after">
      <p id={id}><b>{head}</b>{more && ` ${more}`}{best && ` Your best is ${best.final_score.toFixed(1)}, in redo ${best.attempt}.`}</p>
      <Items title="Now covered" items={change.covered} />
      <Items title="Now partly covered" items={change.partly} />
      <Items title={SLIPPED} items={change.slipped} />
      {r.follow_up?.answer && !latest.follow_up?.answer && <p className="hint">Your first try was marked together with its follow-up answer. The redo had no follow-up.</p>}
      {change.diff !== null && !change.hasChecklists && <p className="hint">Your first try has no checklist, because an older version of MockUp marked it. Compare the two scores with care.</p>}
      {/* one that is kept on this device has a RedoNote */}
      {latest.unstored === 'lost' && <p className="notice notice-warn">This redo couldn’t be stored on your account. It will be gone when you leave this page. Print the page if you want to keep it.</p>}

      <div className="at-next no-print">
        <p>
          {reachedBefore ? <><b>You have shown you can do this.</b> Read redo {best.attempt} again, then move on.</>
            : good && change.change === 'lower' ? <b>Lower than your first try, but still interview ready.</b>
            : good ? <><b>Good enough, move on.</b> 7 or more means interview ready.</>
            : usedUp ? <><b>That was the last of {MAX_REDOS} redos for this question.</b> Give another one a turn.</>
              : <><b>Try once more.</b>{latest.fixes.length > 0 && ' Fix the point below first.'}</>}
          {(good || usedUp) && !next && !alone && ' Every other question is at 7 or more, or you have redone it already.'}
        </p>
        {(good || usedUp) && next && (
          <button className="btn btn-primary" onClick={onNext}>Go to question {next.n}, {next.score === null ? 'not scored' : `scored ${next.score.toFixed(1)}`}</button>
        )}
      </div>
    </section>
  )
}

/** Chooses which attempt's marked answer is shown. */
export function AttemptSwitch({ r, shown, onShow }) {
  return (
    <div className="at-switch no-print" role="group" aria-label="Show the marked answer of">
      {attemptsOf(r).map(({ attempt, final_score }) => (
        <button key={attempt} aria-pressed={shown === attempt} onClick={() => onShow(attempt)}>
          {attemptName(attempt)} <span>{scoreText(final_score)}</span>
        </button>
      ))}
    </div>
  )
}
