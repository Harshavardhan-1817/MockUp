import { useEffect, useRef } from 'react'
import './LoseDialog.css'

/** Asks before something is lost. `room` = in the dark interview room. */
export function LoseDialog({ title, detail, stay, leave, onStay, onLeave, room = false }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog className={room ? 'ld ld-room' : 'ld'} ref={ref} aria-labelledby="ld-title" aria-describedby="ld-detail" onCancel={(e) => { e.preventDefault(); onStay() }}>
      <h2 id="ld-title">{title}</h2>
      <p id="ld-detail">{detail}</p>
      <div className="ld-row">
        <button className={`btn ${room ? 'rm-primary' : 'btn-primary'}`} autoFocus onClick={onStay}>{stay}</button>
        <button className={`btn ${room ? 'rm-secondary' : 'btn-outline'}`} onClick={onLeave}>{leave}</button>
      </div>
    </dialog>
  )
}
