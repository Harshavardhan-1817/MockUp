// Plain-language levels. A null score means "not scored", which is never a zero.
export function levelFor(score) {
  if (score === null || score === undefined) return { label: 'Not scored', chip: 'chip-none', color: 'var(--ink-3)', next: '' }
  if (score >= 7) return { label: 'Interview ready', chip: 'chip-good', color: 'var(--green)', next: 'Keep answers this specific and practise new questions.' }
  if (score >= 4) return { label: 'Getting there', chip: 'chip-mid', color: 'var(--amber)', next: 'Reach 7 by naming what you did yourself and ending every answer with a clear result.' }
  return { label: 'Needs practice', chip: 'chip-low', color: 'var(--red)', next: 'Reach 4 by answering every question with one real example from a project.' }
}

export const TYPE_LABELS = { intro: 'Introduction', behavioral: 'Behavioral', technical: 'Technical', closing: 'Closing', company: 'Company', mixed: 'Mixed' }
export const SUPPORT_NAMES = { practice: 'Practice mode', interview: 'Interview mode' }
export const LEVEL_NAMES = { fresher: 'Fresher', mid: 'Mid-level', senior: 'Senior' }

/** Average of scored results only; null when nothing could be scored. Blank answers count as 0. */
export function averageScore(results) {
  const scored = (results || []).filter(r => r.status !== 'not_scored')
  if (!scored.length) return null
  return Math.round((scored.reduce((sum, r) => sum + (r.final_score || 0), 0) / scored.length) * 10) / 10
}
