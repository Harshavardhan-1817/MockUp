import { supabase } from '../supabase'
import { clearAllResumes } from './resume'

// Supabase login errors, in words a student can act on.
const MESSAGES = {
  invalid_credentials: "That email and password don't match. Check both and try again. If you signed up with Google, use the Google button, or set a password with the link below.",
  email_not_confirmed: 'Confirm your email first. We sent you a link when you signed up. Check your spam folder too.',
  user_already_exists: 'This email already has an account. Sign in instead.',
  email_exists: 'This email already has an account. Sign in instead.',
  weak_password: 'Choose a stronger password with at least 6 characters.',
  email_address_invalid: "That email address doesn't look right. Check it and try again.",
  validation_failed: 'Check your email and password, then try again.',
  email_address_not_authorized: "We can't send email to this address yet. Use the Google button on the sign-in page instead.",
  same_password: 'This is already your password. You can sign in with it, or choose a different one.',
  over_email_send_rate_limit: 'Too many emails were sent just now. Wait a few minutes and try again.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes and try again.',
  signup_disabled: 'New accounts are closed right now. Please try again later.',
}

export function authErrorText(error) {
  if (MESSAGES[error?.code]) return MESSAGES[error.code]
  if (/invalid login credentials/i.test(error?.message)) return MESSAGES.invalid_credentials
  if (error?.status === 429) return MESSAGES.over_request_rate_limit
  if (!error?.status || error.name === 'AuthRetryableFetchError') {
    return "We can't reach the login server. Check your internet connection and try again."
  }
  return 'Something went wrong. Please try again.'
}

/** Signs out on this device and removes the resume from it. Returns '' or a message: Supabase keeps the login when it can't be reached. */
export async function signOut() {
  try {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) return "We couldn't sign you out. Check your internet connection and try again."
    clearAllResumes()
    return ''
  } catch {
    return "We couldn't sign you out. Check your internet connection and try again."
  }
}
