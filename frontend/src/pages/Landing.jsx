import { Link } from 'react-router-dom'
import { TopBar, LevelChip } from '../components/ui'
import { ScoreMark } from '../components/ScoreMark'
import { Checklist } from '../components/Checklist'
import './Landing.css'

// The sample's score is worked out with the same weights the app uses for this
// type of question: 3 + 1.2 + 1.8 + 1.2 + 1.2 + 0 out of 13 = 6.5 out of 10.
const SAMPLE_SCORE = 6.5
const SAMPLE_CHECKLIST = [
  { id: 'a', label: 'Answers the question', status: 'present', note: 'One real problem, and what happened.' },
  { id: 'b', label: 'Sets up the situation', status: 'partial', note: 'We know the project, but not who used the app.' },
  { id: 'c', label: 'Your own actions', status: 'partial', note: 'One clear step. How did you find the cause?' },
  { id: 'd', label: 'Result', status: 'partial', note: '“It went well” is hard to believe without a number.' },
  { id: 'e', label: 'Specific details', status: 'partial', note: 'The index is a good detail. Name the database too.' },
  { id: 'f', label: 'What you learned', status: 'missing', note: 'Nothing about what you would do differently.' },
]

const PAPER = [
  { type: 'Introduction', q: 'Tell me about yourself and why you want this backend role.' },
  { type: 'Company', q: 'What do you know about us, and why would you like to work here?' },
  { type: 'From your resume', q: 'You built a library booking app. How did you make search faster?' },
  { type: 'Technical', q: 'The job asks for SQL. How would you find out why a query is slow?' },
  { type: 'Behavioral', q: 'Tell me about a time you disagreed with a teammate.' },
  { type: 'Closing', q: 'Do you have any questions for us?' },
]

export default function Landing({ user }) {
  const start = user
    ? <Link to="/dashboard" className="btn btn-primary btn-lg">Go to dashboard</Link>
    : <Link to="/signup" className="btn btn-primary btn-lg">Start a practice interview</Link>

  return (
    <div className="page lp">
      <TopBar>
        {user
          ? <Link to="/dashboard" className="btn btn-primary">Go to dashboard</Link>
          : <>
              <Link to="/login" className="btn btn-quiet">Sign in</Link>
              <Link to="/signup" className="btn btn-primary">Sign up free</Link>
            </>}
      </TopBar>

      <main>
        <section className="wrap lp-hero">
          <div className="lp-pitch">
            <h1>Get your interview answers marked before the real one</h1>
            <p>Paste a job description. MockUp asks you questions for that job, then hands back your answers with the good parts highlighted and the weak parts underlined.</p>
            {start}
          </div>
          <Sample />
        </section>

        <section className="lp-band">
          <div className="wrap lp-split">
            <div className="lp-text">
              <h2>How the 6.5 was worked out</h2>
              <p>Every type of question has a fixed checklist. The AI ticks each point as covered, partly covered or missing, and has to quote your own words to give you credit. We check each quote against your answer, and an invented one earns nothing.</p>
              <p>The score is then added up from the checklist. The AI never picks a number.</p>
              <ul className="lp-rules">
                <li><b>Only what you say counts.</b> Your camera, voice and accent are never scored.</li>
                <li><b>A blank answer gets 0.</b> A few honest sentences can earn more.</li>
                <li><b>If scoring fails, we say so.</b> That answer is left out of your average. It is never counted as a zero.</li>
              </ul>
              <p className="lp-small">It is still an AI, so it can misjudge an answer. That is why you see the checklist behind each score. If you think a mark is unfair, tap the words that show it and the AI looks at that mark again. It can go up or stay, never down.</p>
            </div>
            <div className="lp-marks">
              <h3>Checklist for the sample answer</h3>
              <Checklist items={SAMPLE_CHECKLIST} />
            </div>
          </div>
        </section>

        <section className="wrap lp-split lp-flow">
          <div className="lp-text">
            <h2>What an interview looks like</h2>
            <ol className="lp-steps">
              <li><b>Paste the job description.</b> Add your resume and the company’s name if you like, for questions about your own projects and about the company.</li>
              <li><b>Answer one question at a time.</b> Speak in any modern browser, or type if you can’t talk right now. When an answer is vague, the interviewer may ask a follow-up about something you said. Stuck? Practice mode has hints, and they don’t change your score.</li>
              <li><b>Read your marked answers.</b> See what to fix first, and your own answer rewritten. Keep what is true, and fill in the [brackets] with facts only you know. If you pasted the company’s About page, you also see how your facts compare with it.</li>
              <li><b>Redo the weak ones.</b> Answer one question again, up to three times, and see both scores and what you now cover. Your first score stays, and so do old results on your dashboard.</li>
            </ol>
          </div>
          <figure className="lp-paper">
            <figcaption>Sample questions for a backend developer job, with a resume and a company added</figcaption>
            <ol>
              {PAPER.map(p => (
                <li key={p.type}>
                  <p>{p.q}</p>
                  <span>{p.type}</span>
                </li>
              ))}
            </ol>
          </figure>
        </section>

        <section className="lp-close">
          <div className="wrap">
            <h2>Have a job description open in another tab?</h2>
            <p>Try three questions from it today.</p>
            {start}
          </div>
        </section>
      </main>

      <footer className="wrap lp-foot">
        <p>Built by Harsha</p>
      </footer>
    </div>
  )
}

function Sample() {
  return (
    <figure className="lp-sample">
      <figcaption>
        <span>Sample answer</span>
        <b>Tell me about a time you fixed a problem in a project.</b>
      </figcaption>
      <div className="answer-sheet lp-sheet">
        <div>
          <p className="lp-ink">In my third year we made a library booking app.</p>
        </div>
        <div className="lp-row">
          <p className="lp-ink">Search was slow, so <mark className="good">I added an index on the book title</mark>.</p>
          <p className="hand lp-note lp-note-1">Good. A real step you took yourself.</p>
        </div>
        <div className="lp-row">
          <p className="lp-ink">After that <mark className="fix">it went well and everyone liked it</mark>.</p>
          <p className="hand lp-note lp-note-2">How much faster? Give one number.</p>
        </div>
      </div>
      <div className="lp-total">
        <ScoreMark score={SAMPLE_SCORE} animate />
        <span>out of 10</span>
        <LevelChip score={SAMPLE_SCORE} />
      </div>
    </figure>
  )
}
