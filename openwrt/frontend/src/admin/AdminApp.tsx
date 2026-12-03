import { useEffect, useState } from 'react'
import { applyAdminTheme, getTheme } from '../themes.ts'
import { getSettings } from './api.ts'
import { AppShell } from './AppShell.tsx'
import { LoginView } from './LoginView.tsx'
import type { ViewKey } from './navItems.tsx'
import { CampaignsPage } from './pages/CampaignsPage.tsx'
import { CoinslotPage } from './pages/CoinslotPage.tsx'
import { DashboardPage } from './pages/DashboardPage.tsx'
import { DataUsagePage } from './pages/DataUsagePage.tsx'
import { IpBindingPage } from './pages/IpBindingPage.tsx'
import { PLANS, PlannedPage } from './pages/PlannedPage.tsx'
import { RatesPage } from './pages/RatesPage.tsx'
import { RevenuePage } from './pages/RevenuePage.tsx'
import { SessionsPage } from './pages/SessionsPage.tsx'
import { SettingsPage } from './pages/SettingsPage.tsx'
import { SystemPage } from './pages/SystemPage.tsx'
import { TransactionsPage } from './pages/TransactionsPage.tsx'
import { VoucherDesignPage } from './pages/VoucherDesignPage.tsx'
import { VouchersPage } from './pages/VouchersPage.tsx'
import { useSession } from './useSession.ts'

function Page({ view, onNavigate }: { view: ViewKey; onNavigate: (v: ViewKey) => void }) {
  switch (view) {
    case 'dashboard':
      return <DashboardPage onNavigate={onNavigate} />
    case 'revenue':
      return <RevenuePage />
    case 'transactions':
      return <TransactionsPage />
    case 'sessions':
      return <SessionsPage />
    case 'vouchers':
      return <VouchersPage />
    case 'rates':
      return <RatesPage />
    case 'settings':
      return <SettingsPage />
    case 'coinslot':
      return <CoinslotPage />
    case 'system':
      return <SystemPage />
    case 'data-usage':
      return <DataUsagePage />
    case 'campaigns':
      return <CampaignsPage />
    case 'ip-binding':
      return <IpBindingPage />
    case 'voucher-design':
      return <VoucherDesignPage />
    default:
      return PLANS[view] ? <PlannedPage view={view} onNavigate={onNavigate} /> : null
  }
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

  return (
    <AppShell view={view} onNavigate={setView} onLogout={logout}>
      <Page key={view} view={view} onNavigate={setView} />
    </AppShell>
  )
}
