// The backend refuses longer texts.
export const MAX_CHARS = 20000

/** '' until the text gets close to the limit. */
export function limitNote(length) {
  if (length < MAX_CHARS * 0.9) return ''
  const most = MAX_CHARS.toLocaleString('en-IN')
  return length < MAX_CHARS ? `${length.toLocaleString('en-IN')} of ${most} characters` : `Limit of ${most} characters reached`
}

export const countWords = (text) => (text.trim() ? text.trim().split(/\s+/).length : 0)
