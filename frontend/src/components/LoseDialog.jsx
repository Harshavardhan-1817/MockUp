import { useEffect, useRef } from 'react'
import './LoseDialog.css'

/** Asks before something is lost. */
export function LoseDialog({ title, detail, stay, leave, onStay, onLeave }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog className="ld" ref={ref} aria-labelledby="ld-title" aria-describedby="ld-detail" onCancel={(e) => { e.preventDefault(); onStay() }}>
      <h2 id="ld-title">{title}</h2>
      <p id="ld-detail">{detail}</p>
      <div className="ld-row">
        <button className="btn btn-primary" autoFocus onClick={onStay}>{stay}</button>
        <button className="btn btn-outline" onClick={onLeave}>{leave}</button>
      </div>
    </dialog>
  )
}
