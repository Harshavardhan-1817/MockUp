import { supabase } from './supabase'

// Sends the logged-in user's token so the backend can check who is asking.
export async function authHeaders() {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  return token ? { Authorization: `Bearer ${token}` } : {}
}
