import { useCallback, useEffect, useState } from 'react'
import { ApiError, SESSION_LOST_EVENT } from '../api.ts'
import { getSettings, login as apiLogin, logout as apiLogout } from './api.ts'

export type SessionState = 'checking' | 'anon' | 'authed'

export function useSession() {
  const [state, setState] = useState<SessionState>('checking')

  const check = useCallback(() => {
    getSettings()
      .then(() => setState('authed'))
      .catch(() => setState('anon'))
  }, [])

  useEffect(check, [check])

  // Any page's request finding the login gone: back to the login screen,
  // rather than that page showing "couldn't load".
  useEffect(() => {
    const lost = () => setState((s) => (s === 'authed' ? 'anon' : s))
    window.addEventListener(SESSION_LOST_EVENT, lost)
    return () => window.removeEventListener(SESSION_LOST_EVENT, lost)
  }, [])

  const login = useCallback(async (password: string) => {
    try {
      await apiLogin(password)
      setState('authed')
      return null
    } catch (err) {
      return err instanceof ApiError ? err.message : 'Login failed'
    }
  }, [])

  const logout = useCallback(async () => {
    await apiLogout().catch(() => {})
    setState('anon')
  }, [])

  return { state, login, logout }
}
