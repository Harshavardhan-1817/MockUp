// Finds a quote inside the student's answer so it can be highlighted.
// Forgiving about case, punctuation, quote marks and spacing, strict about
// words: if the words are not there in that order, nothing is marked.

// A word, a number (3.5 and 1,000 stay whole), plus endings that carry meaning (C++, C#, 40%).
const WORD = /\p{N}+(?:[.,]\p{N}+)*%?(?![\p{L}\p{M}])|[\p{L}\p{M}\p{N}]+(?:['’‘ʼ`´][\p{L}\p{M}]+)*[+#]*/gu

function words(text) {
  return [...String(text ?? '').matchAll(WORD)].map(m => ({
    key: m[0].normalize('NFKC').toLowerCase().replace(/['’‘ʼ`´%]/g, '').replace(/(\d),(?=\d)/g, '$1'),
    start: m.index,
    end: m.index + m[0].length,
  }))
}

function occurrences(needle, hay) {
  const found = []
  for (let i = 0; i + needle.length <= hay.length; i++) {
    if (needle.every((w, j) => w.key === hay[i + j].key)) {
      found.push({ start: hay[i].start, end: hay[i + needle.length - 1].end })
    }
  }
  return found
}

/** Every place the quote appears in the answer, as [{start, end}]. Empty when it is not there. */
export function findQuote(answer, quote) {
  const hay = words(answer)
  const needle = words(quote)
  if (!needle.length) return []
  const whole = occurrences(needle, hay)
  // One word that appears many times could point anywhere, so leave it unmarked.
  if (needle.length === 1) return whole.length === 1 ? whole : []
  if (whole.length) return whole
  // "I built ... using Flask": mark the longest part that really is in the answer.
  const parts = String(quote).split(/\.{3,}|…/).map(words).filter(p => p.length >= 3)
  if (!/\.{3,}|…/.test(String(quote))) return []
  for (const part of parts.sort((a, b) => b.length - a.length)) {
    const hits = occurrences(part, hay)
    if (hits.length) return hits
  }
  return []
}

/**
 * Splits answers (the first one, and the follow-up if there was one) into plain and
 * marked pieces. A quote is marked in the first answer that holds it.
 * Joining every segment's text always gives the original answer back.
 * Returns { parts: [segments of each answer], notes: [{n, part, kind, index}] } where a segment
 * is {text, kind?, n?}, notes are numbered once across all answers, `part` says which answer
 * a note is on, and `index` points into the strengths or fixes list it came from.
 */
export function markUp(answers, { strengths = [], fixes = [], max = 3 } = {}) {
  const texts = answers.map(a => String(a ?? ''))
  // Take turns, so one strength and the most important fix always come first.
  const queue = []
  for (let i = 0; i < Math.max(strengths.length, fixes.length); i++) {
    if (strengths[i]) queue.push({ kind: 'good', index: i, item: strengths[i] })
    if (fixes[i]) queue.push({ kind: 'fix', index: i, item: fixes[i] })
  }

  const placed = []
  for (const { kind, index, item } of queue) {
    if (placed.length >= max) break
    if (!item.quote || item.verified === false) continue
    for (let part = 0; part < texts.length; part++) {
      const spot = findQuote(texts[part], item.quote).find(s => placed.every(p => p.part !== part || s.end <= p.start || s.start >= p.end))
      if (spot) { placed.push({ ...spot, part, kind, index }); break }
    }
  }
  placed.sort((a, b) => a.part - b.part || a.start - b.start)
  placed.forEach((p, i) => { p.n = i + 1 })

  const parts = texts.map((text, part) => {
    const segments = []
    let at = 0
    for (const p of placed.filter(x => x.part === part)) {
      if (p.start > at) segments.push({ text: text.slice(at, p.start) })
      segments.push({ text: text.slice(p.start, p.end), kind: p.kind, n: p.n })
      at = p.end
    }
    if (at < text.length) segments.push({ text: text.slice(at) })
    return segments
  })
  return { parts, notes: placed.map(({ n, part, kind, index }) => ({ n, part, kind, index })) }
}

/** Marks only the words behind one checklist item. `evidence` holds one quote per line. */
export function lightUp(answers, evidence) {
  const quotes = String(evidence || '').split('\n').filter(q => q.trim()).map(quote => ({ quote }))
  return markUp(answers, { strengths: quotes, max: quotes.length })
}
