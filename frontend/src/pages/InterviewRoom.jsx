import API_BASE from '../config'
import { useState, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import axios from 'axios'
import { authHeaders } from '../authHeaders'

// Seconds allowed per answer, by question type.
const TIME_LIMITS = { intro: 90, behavioral: 120, technical: 180, closing: 60 }
const TYPE_LABELS = { intro: 'Introduction', behavioral: 'Behavioral', technical: 'Technical', closing: 'Closing' }
const THINK_SECONDS = 30
// Only clear fillers are shown live; the backend does the full count.
const LIVE_FILLERS = /\b(um+|uh+|uhm+|erm+|you know|i mean)\b/gi

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null
// Brave exposes the speech API but blocks the service behind it, so voice never records there.
const IS_BRAVE = typeof navigator !== 'undefined' && !!navigator.brave

const VOICE_ERRORS = {
  network: "Voice input isn't working in this browser (Brave and some others block it). Use Chrome or Edge for voice answers, or type your answer below.",
  'service-not-allowed': "Voice input isn't allowed in this browser. Use Chrome or Edge for voice answers, or type your answer below.",
  'not-allowed': 'Microphone access is blocked. Allow the microphone from the icon in the address bar, or type your answer below.',
  'audio-capture': 'No microphone was found. Plug one in, or type your answer below.',
}

export default function InterviewRoom({ user }) {
  const { state } = useLocation()
  const navigate = useNavigate()
  const { questions, jd, type, difficulty, role_name, jd_profile } = state || {}

  const [currentQ, setCurrentQ] = useState(0)
  // speaking -> ready -> (thinking) -> listening -> review -> processing -> next question
  const [phase, setPhase] = useState('speaking')
  const [transcript, setTranscript] = useState('')
  const [liveTranscript, setLiveTranscript] = useState('')
  const [draft, setDraft] = useState('')
  const [typedMode, setTypedMode] = useState(false)
  const [timeLeft, setTimeLeft] = useState(120)
  const [thinkLeft, setThinkLeft] = useState(THINK_SECONDS)
  const [results, setResults] = useState([])
  const [fillerCount, setFillerCount] = useState(0)
  const [aiSpeaking, setAiSpeaking] = useState(false)
  const [evalError, setEvalError] = useState('')
  const [finishing, setFinishing] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const [camError, setCamError] = useState('')
  const [reviewFirst, setReviewFirst] = useState(false)
  const [reviewNote, setReviewNote] = useState('')

  const videoRef = useRef(null)
  const timerRef = useRef(null)
  const thinkRef = useRef(null)
  const startTimeRef = useRef(null)
  const durationRef = useRef(null)
  const resultsRef = useRef([])
  const currentQRef = useRef(0)
  const transcriptRef = useRef('')
  const phaseRef = useRef('speaking')
  const recognitionRef = useRef(null)
  const isRecordingRef = useRef(false)
  const draftRef = useRef('')
  const streamRef = useRef(null)
  const typedModeRef = useRef(false)

  const question = questions?.[currentQ]
  const qType = question?.type && TIME_LIMITS[question.type] ? question.type : (type === 'technical' ? 'technical' : 'behavioral')
  const timeLimit = TIME_LIMITS[qType]

  const goPhase = (p) => { phaseRef.current = p; setPhase(p) }

  useEffect(() => { resultsRef.current = results }, [results])
  useEffect(() => { currentQRef.current = currentQ }, [currentQ])
  useEffect(() => { draftRef.current = draft }, [draft])
  useEffect(() => { typedModeRef.current = typedMode }, [typedMode])

  // Webcam (for realism only; nothing is measured from it)
  useEffect(() => {
    startCamera()
    return () => {
      streamRef.current?.getTracks().forEach(t => t.stop())
      streamRef.current = null
      window.speechSynthesis.cancel()
      clearInterval(timerRef.current)
      clearInterval(thinkRef.current)
      if (recognitionRef.current) { recognitionRef.current.onend = null; try { recognitionRef.current.stop() } catch (e) {} }
    }
  }, [])

  function startCamera() {
    setCamError('')
    if (!navigator.mediaDevices?.getUserMedia) { setCamError('This browser does not support the camera.'); return }
    navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      .then(stream => {
        streamRef.current?.getTracks().forEach(t => t.stop())
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          videoRef.current.play?.().catch(() => {})
        }
      })
      .catch(err => {
        console.log('Camera error:', err)
        const name = err?.name || ''
        if (name === 'NotAllowedError') setCamError('Camera access is blocked. Click the camera icon in the address bar, allow it, then press Retry.')
        else if (name === 'NotReadableError' || name === 'AbortError') setCamError('Your camera is being used by another app or browser tab (for example Brave, Zoom or Teams). Close it, then press Retry.')
        else if (name === 'NotFoundError' || name === 'OverconstrainedError') setCamError('No camera was found on this device.')
        else setCamError("The camera couldn't start. Press Retry, or continue without it. The camera isn't used for scoring.")
      })
  }

  // New question: reset and read it aloud
  useEffect(() => {
    if (!question) return
    setTranscript(''); transcriptRef.current = ''
    setLiveTranscript('')
    setDraft('')
    setTypedMode(false)
    setFillerCount(0)
    setEvalError('')
    setReviewNote('')
    setTimeLeft(timeLimit)
    setThinkLeft(THINK_SECONDS)
    durationRef.current = null
    goPhase('speaking')
    speakQuestion(question.question)
  }, [currentQ])

  const speakQuestion = (text) => {
    window.speechSynthesis.cancel()
    setAiSpeaking(true)
    const done = () => { setAiSpeaking(false); if (phaseRef.current === 'speaking') goPhase('ready') }

    const trySpeak = () => {
      const voices = window.speechSynthesis.getVoices()
      const preferred =
        voices.find(v => v.name === 'Google UK English Male') ||
        voices.find(v => v.name === 'Google US English') ||
        voices.find(v => v.name.includes('Natural') && v.lang.startsWith('en')) ||
        voices.find(v => v.lang === 'en-US') ||
        voices[0]
      const utt = new SpeechSynthesisUtterance(text)
      if (preferred) utt.voice = preferred
      utt.rate = 0.9
      utt.onend = done
      utt.onerror = done
      window.speechSynthesis.speak(utt)
    }

    if (window.speechSynthesis.getVoices().length > 0) {
      trySpeak()
    } else {
      let spoken = false
      const once = () => { if (!spoken) { spoken = true; trySpeak() } }
      window.speechSynthesis.onvoiceschanged = () => { window.speechSynthesis.onvoiceschanged = null; once() }
      setTimeout(once, 500)
    }
  }

  const skipReading = () => { window.speechSynthesis.cancel(); setAiSpeaking(false); goPhase('ready') }

  // Answer timer
  useEffect(() => {
    const typing = phase === 'review' && typedMode
    if (phase !== 'listening' && !typing) { clearInterval(timerRef.current); return }
    timerRef.current = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timerRef.current)
          if (phaseRef.current === 'listening') stopRecording()
          else submitAnswer(draftRef.current)
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(timerRef.current)
  }, [phase, typedMode])

  // Thinking time
  useEffect(() => {
    if (phase !== 'thinking') { clearInterval(thinkRef.current); return }
    thinkRef.current = setInterval(() => {
      setThinkLeft(prev => {
        if (prev <= 1) { clearInterval(thinkRef.current); startRecording(); return 0 }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(thinkRef.current)
  }, [phase])

  const startRecording = () => {
    if (isRecordingRef.current) return
    window.speechSynthesis.cancel()
    setAiSpeaking(false)
    setVoiceError('')
    if (!SR) { startTyping(); return }

    const rec = new SR()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = 'en-US'
    let finalText = transcriptRef.current ? transcriptRef.current + ' ' : ''

    rec.onstart = () => {
      isRecordingRef.current = true
      rec._started = true
      startTimeRef.current = Date.now()
      setTimeLeft(timeLimit)
      goPhase('listening')
    }
    rec.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript
        if (e.results[i].isFinal) finalText += t + ' '
        else interim = t
      }
      transcriptRef.current = finalText.trim()
      setTranscript(finalText)
      setLiveTranscript(interim)
      setFillerCount((finalText.match(LIVE_FILLERS) || []).length)
    }
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return
      console.log('Speech error:', e.error)
      if (VOICE_ERRORS[e.error]) voiceFailed(VOICE_ERRORS[e.error])
    }
    rec.onend = () => {
      if (phaseRef.current === 'listening' && isRecordingRef.current) {
        try { rec.start() } catch (e) {}
      }
    }
    recognitionRef.current = rec
    try { rec.start() } catch (err) { console.log(err); voiceFailed(VOICE_ERRORS.network); return }
    // If the browser never starts listening, don't leave the student stuck.
    setTimeout(() => {
      if (!rec._started && recognitionRef.current === rec) voiceFailed(VOICE_ERRORS.network)
    }, 4000)
  }

  const voiceFailed = (message) => {
    isRecordingRef.current = false
    clearInterval(timerRef.current)
    if (recognitionRef.current) {
      recognitionRef.current.onend = null
      recognitionRef.current.onerror = null
      try { recognitionRef.current.stop() } catch (err) { console.log(err) }
      recognitionRef.current = null
    }
    setVoiceError(message)
    setLiveTranscript('')
    setTypedMode(true)
    setDraft(transcriptRef.current)
    setTimeLeft(timeLimit)
    goPhase('review')
  }

  const stopRecording = () => {
    if (!isRecordingRef.current) return
    isRecordingRef.current = false
    clearInterval(timerRef.current)
    durationRef.current = startTimeRef.current ? Math.round((Date.now() - startTimeRef.current) / 1000) : null
    if (recognitionRef.current) {
      recognitionRef.current.onend = null
      try { recognitionRef.current.stop() } catch (e) {}
    }
    // Give the recogniser a moment to flush its last words.
    setTimeout(() => {
      setLiveTranscript('')
      const heard = transcriptRef.current.trim()
      const words = heard ? heard.split(/\s+/).length : 0
      if (words >= 8 && !reviewFirst) {
        submitAnswer(heard)
        return
      }
      setDraft(heard)
      setReviewNote(words === 0
        ? "We didn't hear anything. Check your microphone and record again, or type your answer."
        : 'Here is what we heard. Fix any wrong words, then submit.')
      goPhase('review')
    }, 600)
  }

  const startTyping = () => {
    window.speechSynthesis.cancel()
    setAiSpeaking(false)
    setTypedMode(true)
    setDraft('')
    setReviewNote('')
    setTimeLeft(timeLimit)
    goPhase('review')
  }

  const reRecord = () => {
    setTranscript(''); transcriptRef.current = ''
    setDraft('')
    setFillerCount(0)
    setTypedMode(false)
    durationRef.current = null
    startRecording()
  }

  const submitAnswer = async (answerText) => {
    const index = currentQRef.current
    const q = questions[index]
    goPhase('processing')
    setEvalError('')

    const payload = {
      question: q.question,
      answer: answerText.trim(),
      job_description: jd,
      difficulty,
      interview_type: type,
      question_type: qType,
      skill: q.skill || '',
      what_to_look_for: q.what_to_look_for || '',
      ideal_points: q.ideal_answer_points || [],
      answer_duration: typedMode ? null : durationRef.current,
      typed: typedMode,
    }

    let data = null
    for (let attempt = 0; attempt < 2 && !data; attempt++) {
      try {
        const res = await axios.post(`${API_BASE}/evaluate`, payload)
        data = res.data
      } catch (e) {
        console.error('Evaluation error:', e)
      }
    }
    if (!data) {
      // Never record a fake score: let the student try again.
      setDraft(answerText)
      setEvalError("We couldn't score this answer (connection problem). Your answer is kept. Try submitting again.")
      goPhase('review')
      return
    }

    const result = { ...data, question: q.question, answer: answerText.trim(), skill: q.skill || data.skill, question_type: qType }
    const newResults = [...resultsRef.current, result]
    setResults(newResults)
    resultsRef.current = newResults

    if (index + 1 < questions.length) {
      setCurrentQ(index + 1)
    } else {
      await finish(newResults)
    }
  }

  const finish = async (allResults) => {
    setFinishing(true)
    const avg = allResults.reduce((a, r) => a + (r.final_score || 0), 0) / allResults.length
    try {
      await axios.post(`${API_BASE}/interview/save`, {
        role_name: role_name || 'Interview Session',
        job_description: jd,
        interview_type: type,
        difficulty,
        questions,
        results: allResults,
        overall_score: Math.round(avg * 10) / 10
      }, { headers: await authHeaders() })
    } catch (e) { console.log('Save failed:', e) }
    navigate('/scorecard', { state: { results: allResults, avg, jd, type, difficulty, role_name, jd_profile, questions } })
  }

  if (!questions) return (
    <div style={{ color: '#fff', padding: 40, background: '#050508', minHeight: '100vh', fontFamily: 'Inter,sans-serif' }}>
      No data. <button onClick={() => navigate('/setup')} style={{ color: '#7c6ef7', background: 'none', border: 'none', cursor: 'pointer', fontSize: 16 }}>Go back</button>
    </div>
  )

  const timerActive = phase === 'listening' || (phase === 'review' && typedMode)
  const timerColor = timeLeft > 30 ? '#10b981' : timeLeft > 10 ? '#f59e0b' : '#ef4444'
  const timerPct = (timeLeft / timeLimit) * 100
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  const draftWords = draft.trim() ? draft.trim().split(/\s+/).length : 0

  return (
    <div style={{ height: '100vh', background: '#050508', fontFamily: 'Inter,sans-serif', color: '#fff', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

      {/* Top bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 32px', borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'rgba(5,5,8,0.95)', flexShrink: 0 }}>
        <div style={{ fontSize: 18, fontWeight: 800, background: 'linear-gradient(135deg,#7c6ef7,#06b6d4)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>MockUp</div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {questions.map((_, i) => (
            <div key={i} style={{ width: i === currentQ ? 24 : 8, height: 8, borderRadius: 4, background: i < currentQ ? '#10b981' : i === currentQ ? '#7c6ef7' : 'rgba(255,255,255,0.1)', transition: 'all 0.3s' }} />
          ))}
          <span style={{ fontSize: 13, color: '#60607a', marginLeft: 8 }}>{currentQ + 1}/{questions.length}</span>
        </div>

        <div style={{ position: 'relative', width: 52, height: 52 }}>
          <svg width="52" height="52" style={{ transform: 'rotate(-90deg)' }}>
            <circle cx="26" cy="26" r="22" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="3" />
            <circle cx="26" cy="26" r="22" fill="none" stroke={timerActive ? timerColor : 'rgba(255,255,255,0.15)'} strokeWidth="3"
              strokeDasharray={`${2 * Math.PI * 22}`}
              strokeDashoffset={`${2 * Math.PI * 22 * (1 - timerPct / 100)}`}
              style={{ transition: 'stroke-dashoffset 1s linear, stroke 0.5s' }} />
          </svg>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700, color: timerActive ? timerColor : '#60607a' }}>{fmt(timeLeft)}</div>
        </div>
      </div>

      {/* Body */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', flex: 1, overflow: 'hidden' }}>

        {/* Left: webcam */}
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12, borderRight: '1px solid rgba(255,255,255,0.06)', overflow: 'hidden' }}>
          <div style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', background: '#0d0d14', flex: 1, border: '1px solid rgba(255,255,255,0.08)' }}>
            <video ref={videoRef} autoPlay muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }} />
            {camError && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, textAlign: 'center' }}>
                <div style={{ fontSize: 13, color: '#a0a0b8', lineHeight: 1.6, maxWidth: 320 }}>📷 {camError}</div>
                <button onClick={startCamera} style={{ padding: '8px 16px', background: 'rgba(124,110,247,0.15)', border: '1px solid rgba(124,110,247,0.4)', borderRadius: 8, color: '#c8c0ff', fontSize: 13, cursor: 'pointer' }}>Retry camera</button>
              </div>
            )}
            {phase === 'listening' && (
              <motion.div animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.2, repeat: Infinity }}
                style={{ position: 'absolute', top: 12, left: 12, display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(239,68,68,0.25)', border: '1px solid rgba(239,68,68,0.5)', borderRadius: 100, padding: '4px 10px', fontSize: 11, fontWeight: 700, color: '#fca5a5' }}>
                <div style={{ width: 5, height: 5, borderRadius: '50%', background: '#ef4444' }} /> REC
              </motion.div>
            )}
            {phase === 'thinking' && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'rgba(5,5,8,0.6)' }}>
                <div style={{ fontSize: 48, fontWeight: 800, color: '#9d8ff9' }}>{thinkLeft}</div>
                <div style={{ fontSize: 13, color: '#a0a0b8' }}>Thinking time. Pick your example and the result you'll end on.</div>
              </div>
            )}
          </div>

          {phase === 'listening' && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2, height: 36, background: 'rgba(124,110,247,0.05)', borderRadius: 10, border: '1px solid rgba(124,110,247,0.1)', flexShrink: 0 }}>
              {[...Array(18)].map((_, i) => (
                <motion.div key={i}
                  animate={{ height: [3, 12 + (i % 5) * 3, 3] }}
                  transition={{ duration: 0.4 + (i % 4) * 0.1, repeat: Infinity, delay: i * 0.04 }}
                  style={{ width: 2, background: '#7c6ef7', borderRadius: 1, opacity: 0.7 }} />
              ))}
            </div>
          )}
        </div>

        {/* Right: question + controls */}
        <div style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 14, overflow: 'auto' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: '#7c6ef7', textTransform: 'uppercase', letterSpacing: '0.1em' }}>
              Question {currentQ + 1} of {questions.length} · {TYPE_LABELS[qType]}
            </span>
            {question?.skill && question.skill !== 'General' && (
              <span style={{ fontSize: 11, color: '#06b6d4', background: 'rgba(6,182,212,0.08)', border: '1px solid rgba(6,182,212,0.25)', borderRadius: 100, padding: '3px 10px' }}>
                Tests: {question.skill}
              </span>
            )}
          </div>

          <AnimatePresence mode="wait">
            <motion.div key={currentQ} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.35 }}>
              <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.55, marginBottom: 10 }}>{question?.question}</div>
              {question?.jd_reason && (
                <div style={{ fontSize: 12, color: '#60607a', lineHeight: 1.6 }}>Why this is asked: {question.jd_reason}</div>
              )}
              {aiSpeaking && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                  style={{ marginTop: 10, display: 'inline-flex', alignItems: 'center', gap: 7, background: 'rgba(124,110,247,0.1)', border: '1px solid rgba(124,110,247,0.2)', borderRadius: 100, padding: '5px 12px', fontSize: 12, color: '#9d8ff9' }}>
                  <motion.div animate={{ scale: [1, 1.4, 1] }} transition={{ duration: 0.8, repeat: Infinity }}
                    style={{ width: 5, height: 5, borderRadius: '50%', background: '#7c6ef7' }} />
                  Reading question...
                </motion.div>
              )}
            </motion.div>
          </AnimatePresence>

          {phase === 'ready' && (
            <div style={{ fontSize: 12, color: '#60607a', lineHeight: 1.6 }}>
              You have {fmt(timeLimit)} for this answer. The timer starts when you start answering.{' '}
              {!SR && 'Voice answers need Chrome or Edge, so type your answer below.'}
              {SR && IS_BRAVE && <span style={{ color: '#fcd34d' }}>You're using Brave, which blocks voice input. Use Chrome or Edge to answer by voice, or type your answer.</span>}
            </div>
          )}

          {phase === 'listening' && (transcript || liveTranscript) && (
            <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 12, padding: 14, fontSize: 13, lineHeight: 1.8, color: '#a0a0b8', maxHeight: 180, overflowY: 'auto' }}>
              <span style={{ color: '#e2e2e2' }}>{transcript}</span>
              <span style={{ color: '#555' }}>{liveTranscript}</span>
              <motion.span animate={{ opacity: [1, 0] }} transition={{ duration: 0.5, repeat: Infinity }} style={{ color: '#7c6ef7' }}>|</motion.span>
            </div>
          )}

          {fillerCount > 0 && phase === 'listening' && (
            <div style={{ fontSize: 12, color: '#f59e0b', background: 'rgba(245,158,11,0.07)', border: '1px solid rgba(245,158,11,0.15)', borderRadius: 8, padding: '5px 10px' }}>
              Filler words so far: {fillerCount}. A short pause is fine.
            </div>
          )}

          {phase === 'review' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12, color: '#a0a0b8' }}>
                {reviewNote || (typedMode
                  ? 'Type your answer the way you would say it. The timer is running.'
                  : 'Check your answer. Fix any words the microphone got wrong, then submit.')}
              </div>
              <textarea value={draft} onChange={e => setDraft(e.target.value)} autoFocus
                placeholder={typedMode ? 'Your answer...' : 'Nothing was picked up. Re-record, or type your answer here.'}
                style={{ width: '100%', minHeight: 170, boxSizing: 'border-box', padding: 14, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(124,110,247,0.3)', borderRadius: 12, color: '#e2e2e2', fontSize: 14, lineHeight: 1.7, fontFamily: 'Inter,sans-serif', resize: 'vertical', outline: 'none' }} />
              <div style={{ fontSize: 11, color: '#60607a' }}>{draftWords} words{draftWords > 0 && draftWords < 8 ? ' · answers under 8 words count as not answered' : ''}</div>
              {voiceError && (
                <div style={{ fontSize: 12, color: '#fcd34d', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)', borderRadius: 8, padding: '8px 10px' }}>{voiceError}</div>
              )}
              {evalError && (
                <div style={{ fontSize: 12, color: '#fca5a5', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', borderRadius: 8, padding: '8px 10px' }}>{evalError}</div>
              )}
            </div>
          )}

          {(phase === 'processing' || finishing) && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
              style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(124,110,247,0.07)', border: '1px solid rgba(124,110,247,0.15)', borderRadius: 10, padding: 14 }}>
              <div style={{ width: 18, height: 18, border: '2px solid rgba(124,110,247,0.3)', borderTop: '2px solid #7c6ef7', borderRadius: '50%', animation: 'spin 0.7s linear infinite', flexShrink: 0 }} />
              <span style={{ fontSize: 13, color: '#9d8ff9' }}>{finishing ? 'Saving your interview...' : 'Scoring your answer...'}</span>
            </motion.div>
          )}

          <div style={{ flex: 1 }} />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {phase === 'speaking' && (
              <button onClick={skipReading} style={secondaryBtn}>Skip reading →</button>
            )}

            {phase === 'ready' && (
              <>
                {SR && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <motion.button whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }} onClick={startRecording} style={{ ...primaryBtn, flex: 2 }}>
                      🎤 Start answering
                    </motion.button>
                    <button onClick={() => { setThinkLeft(THINK_SECONDS); goPhase('thinking') }} style={{ ...secondaryBtn, flex: 1 }}>
                      Think for {THINK_SECONDS}s first
                    </button>
                  </div>
                )}
                {SR && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#60607a', cursor: 'pointer' }}>
                    <input type="checkbox" checked={reviewFirst} onChange={e => setReviewFirst(e.target.checked)} />
                    Let me check what the mic heard before submitting
                  </label>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={startTyping} style={{ ...(SR && !IS_BRAVE ? secondaryBtn : primaryBtn), flex: 1 }}>⌨️ Type my answer</button>
                  <button onClick={() => submitAnswer('')} style={{ ...ghostBtn, flex: 1 }}>Skip question</button>
                </div>
              </>
            )}

            {phase === 'thinking' && (
              <motion.button whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }} onClick={startRecording} style={primaryBtn}>
                I'm ready, start answering
              </motion.button>
            )}

            {phase === 'listening' && (
              <motion.button whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }} onClick={stopRecording}
                style={{ ...primaryBtn, background: 'linear-gradient(135deg,#ef4444,#dc2626)', boxShadow: 'none' }}>
                ⏹ Done answering
              </motion.button>
            )}

            {phase === 'review' && (
              <>
                <motion.button whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }} onClick={() => submitAnswer(draft)} style={primaryBtn}>
                  Submit answer
                </motion.button>
                <div style={{ display: 'flex', gap: 8 }}>
                  {SR && <button onClick={reRecord} style={{ ...secondaryBtn, flex: 1 }}>🎤 Record again</button>}
                  <button onClick={() => submitAnswer('')} style={{ ...ghostBtn, flex: 1 }}>Skip question</button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  )
}

const primaryBtn = { width: '100%', padding: '14px', background: 'linear-gradient(135deg,#7c6ef7,#9d8ff9)', border: 'none', borderRadius: 10, color: '#fff', fontSize: 15, fontWeight: 700, cursor: 'pointer', boxShadow: '0 0 24px rgba(124,110,247,0.25)' }
const secondaryBtn = { width: '100%', padding: '12px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10, color: '#c8c8d8', fontSize: 13, cursor: 'pointer' }
const ghostBtn = { width: '100%', padding: '12px', background: 'transparent', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, color: '#60607a', fontSize: 13, cursor: 'pointer' }
