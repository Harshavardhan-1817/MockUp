import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import './ScoreChart.css'

const H = 220
const PAD = { top: 26, right: 26, bottom: 30, left: 30 }

/** Score over time. points: [{id, score, title, date, interview}], oldest first. */
export function ScoreChart({ points }) {
  const box = useRef(null)
  const [width, setWidth] = useState(640)
  const [active, setActive] = useState(null)
  const navigate = useNavigate()

  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)))
    watch.observe(box.current)
    return () => watch.disconnect()
  }, [])

  const x = (i) => PAD.left + (i / (points.length - 1)) * (width - PAD.left - PAD.right)
  const y = (s) => PAD.top + (1 - s / 10) * (H - PAD.top - PAD.bottom)
  const last = points.length - 1
  const shown = active === null ? null : points[active]
  const step = (width - PAD.left - PAD.right) / last

  return (
    <div className="chart" ref={box} onMouseLeave={() => setActive(null)}>
      <svg width={width} height={H} role="group" aria-label="Scores out of 10, oldest interview first">
        {[0, 5, 10].map(v => (
          <g key={v}>
            <line className="chart-grid" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
            <text className="chart-axis" x={PAD.left - 10} y={y(v) + 4} textAnchor="end" aria-hidden="true">{v}</text>
          </g>
        ))}
        <line className="chart-goal" x1={PAD.left} x2={width - PAD.right} y1={y(7)} y2={y(7)} />
        <text className="chart-axis" x={PAD.left} y={H - 6} aria-hidden="true">{points[0].date}</text>
        <text className="chart-axis" x={width - PAD.right} y={H - 6} textAnchor="end" aria-hidden="true">{points[last].date}</text>
        <polyline className="chart-line" points={points.map((p, i) => `${x(i)},${y(p.score)}`).join(' ')} />
        {points.map((p, i) => {
          const href = `/scorecard/${p.id}`
          const half = Math.min(step / 2, 24)
          return (
            <a key={p.id} href={href} aria-label={`${p.date}, ${p.title}: ${p.score.toFixed(1)} out of 10. Open scorecard`}
              onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navigate(href, { state: { interview: p.interview } }) }}
              onFocus={() => setActive(i)} onBlur={() => setActive(null)} onMouseEnter={() => setActive(i)}>
              <rect className="chart-hit" x={x(i) - half} y={PAD.top - 10} width={half * 2} height={H - PAD.top - PAD.bottom + 20} />
              <circle className={active === i ? 'chart-dot chart-dot-on' : 'chart-dot'} cx={x(i)} cy={y(p.score)} r={active === i ? 7 : 5} />
            </a>
          )
        })}
        <text className="chart-axis" x={PAD.left + 2} y={y(7) - 6} aria-hidden="true">Interview ready, 7</text>
        {active !== last && <text className="chart-value" x={x(last)} y={y(points[last].score) - 13} textAnchor="middle" aria-hidden="true">{points[last].score.toFixed(1)}</text>}
      </svg>
      {shown && (
        <div className={`chart-tip ${y(shown.score) < 90 ? 'chart-tip-below' : ''}`} aria-hidden="true"
          style={{ left: Math.min(Math.max(x(active), 95), width - 95), top: y(shown.score) }}>
          <b>{shown.score.toFixed(1)} out of 10</b>
          <span>{shown.title}</span>
          <span>{shown.date}</span>
        </div>
      )}
    </div>
  )
}
