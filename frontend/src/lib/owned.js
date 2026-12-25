// Pages pass interviews to each other through the browser history, which outlives
// a sign-out. So every such state names its student, and is ignored for anyone else.

export const own = (user, state) => ({ ...state, owner: user.id })

export function owned(user, state) {
  if (state?.owner !== user.id) return null
  const savedBy = state.interview?.user_id // set by the backend on saved interviews
  return savedBy && savedBy !== user.id ? null : state
}
