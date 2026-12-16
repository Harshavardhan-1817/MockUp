import API_BASE from '../config'
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import axios from 'axios'

const TYPE_LABELS = { intro: 'Introduction', behavioral: 'Behavioral', technical: 'Technical', closing: 'Closing' }

// Plain-language levels instead of a bare letter grade.
const getLevel = (score) => {
  if (score >= 7) return { label: 'Interview ready', color: '#059669', bg: '#ECFDF5', next: 'Keep answers this specific and practise new questions.' }
  if (score >= 4) return { label: 'Getting there', color: '#B45309', bg: '#FEF3C7', next: 'Reach 7+ by naming your own actions and ending every answer with a clear result.' }
  return { label: 'Needs practice', color: '#DC2626', bg: '#FEE2E2', next: 'Reach 4+ by answering every question with one real example from a project.' }
}

const STATUS_STYLE = {
  present: { icon: '✓', color: '#059669', bg: '#ECFDF5', text: 'Present' },
  partial: { icon: '~', color: '#B45309', bg: '#FEF3C7', text: 'Partly' },
  missing: { icon: '✗', color: '#DC2626', bg: '#FEE2E2', text: 'Missing' },
}

export default function Scorecard() {
  const { state } = useLocation()
  const navigate = useNavigate()
  const { results, avg, jd, type, difficulty, role_name, jd_profile, questions } = state || {}
  const [summary, setSummary] = useState(null)
  const [summaryLoading, setSummaryLoading] = useState(true)
  const [openTranscript, setOpenTranscript] = useState({})

  useEffect(() => {
    if (!results) return
    axios.post(`${API_BASE}/evaluate/summary`, { results, role_name: role_name || 'this role', difficulty: difficulty || 'fresher' })
      .then(res => setSummary(res.data))
      .catch(() => setSummary(null))
      .finally(() => setSummaryLoading(false))
  }, [])

  if (!results) return (
    <div style={{ color: '#1C1917', padding: 40, background: '#FFFBF5', minHeight: '100vh', fontFamily: 'Inter,sans-serif' }}>
      No results found. <button onClick={() => navigate('/dashboard')} style={{ color: '#059669', background: 'none', border: 'none', cursor: 'pointer', fontSize: 16 }}>Go to dashboard</button>
    </div>
  )

  const level = getLevel(avg)
  const answered = results.filter(r => r.status !== 'not_answered')
  const spoken = answered.filter(r => r.delivery?.wpm)
  const avgWpm = spoken.length ? Math.round(spoken.reduce((a, r) => a + r.delivery.wpm, 0) / spoken.length) : null
  const totalFillers = answered.reduce((a, r) => a + (r.delivery?.filler_count || 0), 0)

  // Skill coverage from this session: best score per skill tested.
  const skillScores = {}
  results.forEach(r => {
    if (!r.skill || r.skill === 'General') return
    skillScores[r.skill] = Math.max(skillScores[r.skill] ?? -1, r.status === 'not_answered' ? 0 : r.final_score)
  })

  const retrySame = () => navigate('/interview', { state: { questions, jd, type, difficulty, role_name, jd_profile } })

  return (
    <div style={{ minHeight: '100vh', background: '#FFFBF5', fontFamily: 'Inter,sans-serif', color: '#1C1917' }}>
      <nav style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 40px', borderBottom: '1px solid #E7E5E4', background: 'rgba(255,251,245,0.95)', backdropFilter: 'blur(12px)', position: 'sticky', top: 0, zIndex: 100 }}>
        <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.5px' }}>Mock<span style={{ color: '#059669' }}>Up</span></div>
        <div style={{ display: 'flex', gap: 10 }}>
          {questions && <button onClick={retrySame} style={{ padding: '8px 18px', background: '#059669', border: 'none', borderRadius: 8, color: '#fff', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Retry same questions</button>}
          <button onClick={() => navigate('/setup', { state: { prefill: { jd, type, difficulty, role_name } } })} style={{ padding: '8px 18px', background: '#fff', border: '1px solid #059669', borderRadius: 8, color: '#059669', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>New questions</button>
          <button onClick={() => navigate('/dashboard')} style={{ padding: '8px 18px', background: 'transparent', border: '1px solid #E7E5E4', borderRadius: 8, color: '#78716C', fontSize: 13, cursor: 'pointer' }}>Dashboard</button>
        </div>
      </nav>

      <div style={{ maxWidth: 900, margin: '0 auto', padding: '48px 40px' }}>

        {/* Overall */}
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
          style={{ background: '#fff', border: '1px solid #E7E5E4', borderRadius: 20, padding: '36px 40px', textAlign: 'center', marginBottom: 24, boxShadow: '0 1px 3px rgba(0,0,0,0.06)' }}>
          <div style={{ fontSize: 12, color: '#A8A29E', textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 14 }}>
            {role_name || 'Interview'} · {type} · {difficulty}
          </div>
          <div style={{ display: 'inline-block', background: level.bg, color: level.color, borderRadius: 100, padding: '6px 18px', fontSize: 15, fontWeight: 700, marginBottom: 12 }}>{level.label}</div>
          <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: '-1px' }}>{avg.toFixed(1)} <span style={{ fontSize: 20, color: '#A8A29E' }}>/ 10</span></div>
          <div style={{ fontSize: 13, color: '#78716C', marginTop: 6 }}>Score is based only on what you said. {level.next}</div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 14, maxWidth: 560, margin: '24px auto 0' }}>
            <Stat label="Questions answered" val={`${answered.length} / ${results.length}`} />
            <Stat label="Average speaking pace" val={avgWpm ? `${avgWpm} wpm` : '—'} hint={avgWpm ? (avgWpm < 90 ? 'a bit slow' : avgWpm > 175 ? 'a bit fast' : 'good pace') : 'typed or no audio'} />
            <Stat label="Filler words" val={answered.length ? totalFillers : '—'} hint="um, uh, you know..." />
          </div>
        </motion.div>

        {/* Session summary */}
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
          style={{ background: '#fff', border: '1px solid #E7E5E4', borderRadius: 16, padding: 24, marginBottom: 24 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 12px' }}>Your coaching summary</h2>
          {summaryLoading && <div style={{ fontSize: 13, color: '#A8A29E' }}>Writing your summary...</div>}
          {!summaryLoading && !summary && <div style={{ fontSize: 13, color: '#A8A29E' }}>Summary unavailable right now. Your per-question feedback is below.</div>}
          {summary && (
            <>
              {summary.headline && <p style={{ fontSize: 14, color: '#44403C', lineHeight: 1.7, margin: '0 0 16px' }}>{summary.headline}</p>}
              <div style={{ display: 'grid', gridTemplateColumns: summary.strengths?.length ? '1fr 1fr' : '1fr', gap: 12 }}>
                {summary.strengths?.length > 0 && (
                  <Box title="Keep doing" color="#065F46" bg="#ECFDF5" border="#6EE7B7">
                    {summary.strengths.map((s, i) => <div key={i} style={{ marginBottom: 6 }}>• {s}</div>)}
                  </Box>
                )}
                <Box title="Work on next" color="#92400E" bg="#FEF3C7" border="#FCD34D">
                  {(summary.focus || []).map((f, i) => (
                    <div key={i} style={{ marginBottom: 10 }}>
                      <div style={{ fontWeight: 600 }}>{i + 1}. {f.area}</div>
                      {f.why && <div>{f.why}</div>}
                      {f.how && <div style={{ color: '#78716C' }}>How to practise: {f.how}</div>}
                    </div>
                  ))}
                </Box>
              </div>
              {summary.next_session && <div style={{ fontSize: 13, color: '#44403C', marginTop: 12 }}><b>Next session:</b> {summary.next_session}</div>}
            </>
          )}
        </motion.div>

        {/* Skills from the JD */}
        {Object.keys(skillScores).length > 0 && (
          <div style={{ background: '#fff', border: '1px solid #E7E5E4', borderRadius: 16, padding: 24, marginBottom: 24 }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 12px' }}>Skills from the job description</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {Object.entries(skillScores).map(([skill, s]) => {
                const l = getLevel(s)
                return <span key={skill} style={{ fontSize: 12, padding: '5px 12px', borderRadius: 100, background: l.bg, color: l.color, fontWeight: 600 }}>{skill} · {s.toFixed(1)}</span>
              })}
              {(jd_profile?.must_have_skills || []).filter(s => !Object.keys(skillScores).some(k => k.toLowerCase() === s.toLowerCase())).map(s => (
                <span key={s} style={{ fontSize: 12, padding: '5px 12px', borderRadius: 100, background: '#F5F5F4', color: '#78716C' }}>{s} · not tested</span>
              ))}
            </div>
          </div>
        )}

        {/* Per question */}
        <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 16 }}>Question by question</h2>
        {results.map((r, i) => {
          const notAnswered = r.status === 'not_answered'
          const l = getLevel(r.final_score || 0)
          return (
            <motion.div key={i} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.05 }}
              style={{ background: '#fff', border: '1px solid #E7E5E4', borderRadius: 16, padding: 24, marginBottom: 16, boxShadow: '0 1px 2px rgba(0,0,0,0.04)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14, gap: 16 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 11, color: '#059669', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
                    Question {i + 1} · {TYPE_LABELS[r.question_type] || r.question_type}{r.skill && r.skill !== 'General' ? ` · ${r.skill}` : ''}
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.5 }}>{r.question}</div>
                </div>
                <div style={{ background: notAnswered ? '#F5F5F4' : l.bg, borderRadius: 10, padding: '8px 16px', textAlign: 'center', flexShrink: 0, minWidth: 70 }}>
                  {notAnswered
                    ? <div style={{ fontSize: 12, fontWeight: 700, color: '#78716C' }}>Not<br />answered</div>
                    : <>
                        <div style={{ fontSize: 22, fontWeight: 800, color: l.color }}>{(r.final_score || 0).toFixed(1)}</div>
                        <div style={{ fontSize: 10, color: l.color }}>/10</div>
                      </>}
                </div>
              </div>

              {r.where_you_are && <p style={{ fontSize: 14, color: '#44403C', lineHeight: 1.7, margin: '0 0 14px' }}>{r.where_you_are}</p>}

              {/* Rubric checklist */}
              {!notAnswered && r.rubric?.length > 0 && (
                <div style={{ border: '1px solid #E7E5E4', borderRadius: 10, marginBottom: 14, overflow: 'hidden' }}>
                  {r.rubric.map((item, j) => {
                    const st = STATUS_STYLE[item.status] || STATUS_STYLE.missing
                    return (
                      <div key={item.id} style={{ display: 'flex', gap: 12, padding: '10px 14px', borderTop: j ? '1px solid #F5F5F4' : 'none', alignItems: 'flex-start' }}>
                        <span style={{ width: 22, height: 22, borderRadius: '50%', background: st.bg, color: st.color, fontWeight: 800, fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{st.icon}</span>
                        <div style={{ flex: 1, fontSize: 13, lineHeight: 1.55 }}>
                          <span style={{ fontWeight: 600 }}>{item.label}</span>
                          <span style={{ color: st.color, marginLeft: 8, fontSize: 12 }}>{st.text}</span>
                          {item.note && <div style={{ color: '#78716C' }}>{item.note}</div>}
                          {item.evidence && <div style={{ color: '#57534E', fontStyle: 'italic' }}>You said: "{item.evidence}"</div>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {r.strengths?.length > 0 && (
                <Box title="What worked" color="#065F46" bg="#ECFDF5" border="#6EE7B7">
                  {r.strengths.map((s, j) => (
                    <div key={j} style={{ marginBottom: 6 }}><i>"{s.quote}"</i>{s.why ? ` — ${s.why}` : ''}</div>
                  ))}
                </Box>
              )}

              {r.fixes?.length > 0 && (
                <Box title="What to fix" color="#991B1B" bg="#FEF2F2" border="#FECACA">
                  {r.fixes.map((f, j) => (
                    <div key={j} style={{ marginBottom: 10 }}>
                      {f.quote && <div style={{ color: '#78716C' }}>You said: <i>"{f.quote}"</i></div>}
                      <div><b>{j + 1}.</b> {f.issue}</div>
                      {f.fix && <div style={{ color: '#065F46' }}>Try: {f.fix}</div>}
                    </div>
                  ))}
                </Box>
              )}

              {r.next_step && (
                <Box title="Next time" color="#92400E" bg="#FEF3C7" border="#FCD34D">{r.next_step}</Box>
              )}

              {r.improved_answer && (
                <Box title="Your answer, improved" color="#1D4ED8" bg="#EFF6FF" border="#93C5FD">
                  <div style={{ whiteSpace: 'pre-wrap' }}>{r.improved_answer}</div>
                  <div style={{ fontSize: 11, color: '#78716C', marginTop: 6 }}>Words in [brackets] are details only you know. Fill them in with your real numbers and facts.</div>
                </Box>
              )}

              {r.delivery?.tips?.length > 0 && (
                <Box title="Delivery" color="#57534E" bg="#FAFAF9" border="#E7E5E4">
                  {r.delivery.tips.map((t, j) => <div key={j} style={{ marginBottom: 4 }}>• {t}</div>)}
                </Box>
              )}

              {!notAnswered && r.answer && (
                <div style={{ marginTop: 8 }}>
                  <button onClick={() => setOpenTranscript(o => ({ ...o, [i]: !o[i] }))}
                    style={{ background: 'none', border: 'none', color: '#78716C', fontSize: 12, cursor: 'pointer', padding: 0 }}>
                    {openTranscript[i] ? 'Hide' : 'Show'} what you said
                  </button>
                  {openTranscript[i] && <div style={{ fontSize: 13, color: '#57534E', lineHeight: 1.7, marginTop: 6, padding: 12, background: '#FAFAF9', borderRadius: 8 }}>{r.answer}</div>}
                </div>
              )}
            </motion.div>
          )
        })}
      </div>
    </div>
  )
}

function Stat({ label, val, hint }) {
  return (
    <div style={{ background: '#FAFAF9', border: '1px solid #E7E5E4', borderRadius: 10, padding: 14 }}>
      <div style={{ fontSize: 11, color: '#A8A29E', marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 800, color: '#1C1917' }}>{val}</div>
      {hint && <div style={{ fontSize: 11, color: '#A8A29E', marginTop: 2 }}>{hint}</div>}
    </div>
  )
}

function Box({ title, color, bg, border, children }) {
  return (
    <div style={{ background: bg, border: `1px solid ${border}`, borderRadius: 10, padding: '12px 14px', marginBottom: 10 }}>
      <div style={{ fontSize: 10, color, fontWeight: 700, marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{title}</div>
      <div style={{ fontSize: 13, color: '#44403C', lineHeight: 1.6 }}>{children}</div>
    </div>
  )
}
