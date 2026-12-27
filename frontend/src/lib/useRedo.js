import { useEffect, useSyncExternalStore } from 'react'
import { carryOnRedo, redoNow, watchRedo } from './session'

/** The student's unfinished redo as it is right now, see redoNow. Also goes on with one that a refresh interrupted. */
export function useRedo(userId) {
  const redo = useSyncExternalStore(watchRedo, () => redoNow(userId))
  useEffect(() => { carryOnRedo(userId) }, [userId])
  return redo
}
