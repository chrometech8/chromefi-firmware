import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import { Spinner } from '@ds'
import { applyAdminTheme, getTheme } from '../themes.ts'
import { getSettings } from './api.ts'
import { AppShell } from './AppShell.tsx'
import { LoginView } from './LoginView.tsx'
import type { ViewKey } from './navItems.tsx'
import { DashboardPage } from './pages/DashboardPage.tsx'
import { PLANS, PlannedPage } from './pages/PlannedPage.tsx'
import { useSession } from './useSession.ts'

// The Dashboard opens first, so it ships with the app. Every other page
// is its own file, fetched when first opened - and prefetched once the
// Dashboard is up (see AdminApp), so opening one is still instant. This
// keeps the first load to what the Dashboard needs (the Vouchers pages'
// QR code library alone is ~50 KB).
/** What every page may use: moving to another page (e.g. a setup step's link). */
type PageProps = { onNavigate?: (v: ViewKey) => void }

const loaders = {
  revenue: () => import('./pages/RevenuePage.tsx').then((m) => m.RevenuePage),
  transactions: () => import('./pages/TransactionsPage.tsx').then((m) => m.TransactionsPage),
  sessions: () => import('./pages/SessionsPage.tsx').then((m) => m.SessionsPage),
  'time-records': () => import('./pages/TimeRecordsPage.tsx').then((m) => m.TimeRecordsPage),
  vouchers: () => import('./pages/VouchersPage.tsx').then((m) => m.VouchersPage),
  rates: () => import('./pages/RatesPage.tsx').then((m) => m.RatesPage),
  settings: () => import('./pages/SettingsPage.tsx').then((m) => m.SettingsPage),
  coinslot: () => import('./pages/CoinslotPage.tsx').then((m) => m.CoinslotPage),
  system: () => import('./pages/SystemPage.tsx').then((m) => m.SystemPage),
  'data-usage': () => import('./pages/DataUsagePage.tsx').then((m) => m.DataUsagePage),
  campaigns: () => import('./pages/CampaignsPage.tsx').then((m) => m.CampaignsPage),
  'ip-binding': () => import('./pages/IpBindingPage.tsx').then((m) => m.IpBindingPage),
  nas: () => import('./pages/NasPage.tsx').then((m) => m.NasPage),
  'voucher-design': () => import('./pages/VoucherDesignPage.tsx').then((m) => m.VoucherDesignPage),
} satisfies Partial<Record<ViewKey, () => Promise<ComponentType<PageProps>>>>
type LazyView = keyof typeof loaders

const lazyPages = Object.fromEntries(
  Object.entries(loaders).map(([k, load]) => [k, lazy(() => load().then((c) => ({ default: c })))]),
) as unknown as Record<LazyView, ComponentType<PageProps>>

function prefetchPages() {
  for (const load of Object.values(loaders)) load().catch(() => {})
}

function Page({ view, onNavigate }: { view: ViewKey; onNavigate: (v: ViewKey) => void }) {
  if (view === 'dashboard') return <DashboardPage onNavigate={onNavigate} />
  if (view in lazyPages) {
    const Lazy = lazyPages[view as LazyView]
    return <Lazy onNavigate={onNavigate} />
  }
  return PLANS[view] ? <PlannedPage view={view} onNavigate={onNavigate} /> : null
}

export function AdminApp() {
  const { state, login, logout } = useSession()
  const [view, setView] = useState<ViewKey>('dashboard')

  useEffect(() => {
    if (state !== 'authed') return
    getSettings()
      .then((s) => applyAdminTheme(getTheme(s.theme)))
      .catch(() => {})
    // Fetch the other pages' code in the background once this one is up.
    const idle = (cb: () => void) =>
      typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(cb, { timeout: 5000 }) : setTimeout(cb, 2500)
    const t = window.setTimeout(() => idle(prefetchPages), 1500)
    return () => window.clearTimeout(t)
  }, [state])

  if (state === 'checking') return null
  if (state === 'anon') return <LoginView onLogin={login} />

  return (
    <AppShell view={view} onNavigate={setView} onLogout={logout}>
      <Suspense fallback={<Spinner fullPage />}>
        <Page key={view} view={view} onNavigate={setView} />
      </Suspense>
    </AppShell>
  )
}
