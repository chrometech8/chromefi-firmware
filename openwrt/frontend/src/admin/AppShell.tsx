import { useState, type ReactNode } from 'react'
import { navItems, type ViewKey } from './navItems.tsx'
import { Sidebar } from './Sidebar.tsx'
import { Topbar } from './Topbar.tsx'

const COLLAPSED_STORAGE_KEY = 'chromefi-sidebar-collapsed'

function readStoredCollapsed() {
  if (typeof window === 'undefined') return false
  return window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1'
}

export function AppShell({
  view,
  onNavigate,
  onLogout,
  children,
}: {
  view: ViewKey
  onNavigate: (view: ViewKey) => void
  onLogout: () => void
  children: ReactNode
}) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(readStoredCollapsed)

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current
      window.localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? '1' : '0')
      return next
    })
  }

  const currentLabel = navItems.find((item) => item.key === view)?.label ?? 'ChromeFi'

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-bg text-text">
      <Sidebar
        view={view}
        onNavigate={onNavigate}
        onLogout={onLogout}
        collapsed={collapsed}
        onToggleCollapsed={toggleCollapsed}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar title={currentLabel} onMenuToggle={() => setMobileOpen(true)} />
        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6">{children}</main>
      </div>
    </div>
  )
}
