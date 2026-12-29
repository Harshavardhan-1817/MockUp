import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = "https://ghmrevxqhyrfirtvyghq.supabase.co"
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdobXJldnhxaHlyZmlydHZ5Z2hxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUyMDgzODIsImV4cCI6MjA5MDc4NDM4Mn0.iHeeAGO43lJW6M1IGrUHr27V1cgQg9OukUOVERZeVNQ"

// Links from login emails land on the dashboard or the home page. Open the password page for a link that
// sets a password, and for one that has expired. The hash stays, because Supabase signs in with it.
const link = new URLSearchParams(window.location.hash.slice(1))
if (link.get('type') === 'recovery' || link.get('error_code') === 'otp_expired') {
  window.history.replaceState(null, '', `/reset-password${window.location.hash}`)
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY)
