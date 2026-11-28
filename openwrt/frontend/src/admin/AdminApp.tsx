import { useEffect, useState, type ComponentType } from 'react'
import { applyAdminTheme, getTheme } from '../themes.ts'
import { getSettings } from './api.ts'
import { AppShell } from './AppShell.tsx'
import { LoginView } from './LoginView.tsx'
import type { ViewKey } from './navItems.tsx'
import { CoinslotPage } from './pages/CoinslotPage.tsx'
import { DashboardPage } from './pages/DashboardPage.tsx'
import { RatesPage } from './pages/RatesPage.tsx'
import { SessionsPage } from './pages/SessionsPage.tsx'
import { SettingsPage } from './pages/SettingsPage.tsx'
import { SystemPage } from './pages/SystemPage.tsx'
import { VouchersPage } from './pages/VouchersPage.tsx'
import { useSession } from './useSession.ts'

const pages: Record<ViewKey, ComponentType> = {
  dashboard: DashboardPage,
  sessions: SessionsPage,
  vouchers: VouchersPage,
  rates: RatesPage,
  settings: SettingsPage,
  coinslot: CoinslotPage,
  system: SystemPage,
}

export function AdminApp() {
  const { state, login, logout } = useSession()
  const [view, setView] = useState<ViewKey>('dashboard')

  useEffect(() => {
    if (state !== 'authed') return
    getSettings()
      .then((s) => applyAdminTheme(getTheme(s.theme)))
      .catch(() => {})
  }, [state])

  if (state === 'checking') return null
  if (state === 'anon') return <LoginView onLogin={login} />

  const Page = pages[view]
  return (
    <AppShell view={view} onNavigate={setView} onLogout={logout}>
      <Page />
    </AppShell>
  )
}
