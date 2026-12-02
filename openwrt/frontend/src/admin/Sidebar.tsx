import { Button, Tooltip } from '@ds'
import { BrandMark } from '../BrandMark.tsx'
import { NAV_GROUPS, navItems, type ViewKey } from './navItems.tsx'

function LogoutIcon() {
  return (
    <svg className="size-[18px] shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.75}
        d="M8.25 9V5.25A2.25 2.25 0 0110.5 3h6a2.25 2.25 0 012.25 2.25v13.5A2.25 2.25 0 0116.5 21h-6a2.25 2.25 0 01-2.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3H21"
      />
    </svg>
  )
}

type NavListProps = {
  view: ViewKey
  onNavigate: (view: ViewKey) => void
  collapsed: boolean
  onNavigated?: () => void
}

function NavList({ view, onNavigate, collapsed, onNavigated }: NavListProps) {
  return (
    <nav className="flex flex-col gap-4 px-3 py-4">
      {NAV_GROUPS.map((group) => (
        <div key={group} className="flex flex-col gap-[2px]">
          {collapsed ? (
            <div className="mx-2 mb-1 border-t border-border" aria-hidden />
          ) : (
            <div className="px-3 pb-1 text-sm font-medium text-text opacity-70">{group}</div>
          )}
          {navItems
            .filter((item) => item.group === group)
            .map((item) => {
              const active = item.key === view
              return (
                <button
                  key={item.key}
                  type="button"
                  title={collapsed ? `${item.label} - ${item.sublabel}` : item.sublabel}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    onNavigate(item.key)
                    onNavigated?.()
                  }}
                  className={[
                    'flex w-full cursor-pointer items-center rounded-md text-left transition-colors',
                    collapsed ? 'justify-center px-2 py-2' : 'gap-3 px-3 py-2',
                    active ? 'bg-accent-bg text-accent' : 'text-text hover:bg-bg hover:text-text-heading',
                  ].join(' ')}
                >
                  {item.icon}
                  {!collapsed && <span className="truncate text-md font-medium">{item.label}</span>}
                </button>
              )
            })}
        </div>
      ))}
    </nav>
  )
}

export type SidebarProps = {
  view: ViewKey
  onNavigate: (view: ViewKey) => void
  onLogout: () => void
  collapsed: boolean
  onToggleCollapsed: () => void
  mobileOpen: boolean
  onCloseMobile: () => void
}

export function Sidebar({ view, onNavigate, onLogout, collapsed, onToggleCollapsed, mobileOpen, onCloseMobile }: SidebarProps) {
  return (
    <>
      {/* Desktop: static sidebar, collapsible to an icon rail */}
      <aside
        className={[
          'relative hidden shrink-0 flex-col border-r border-border bg-code-bg transition-[width] duration-200 lg:flex',
          collapsed ? 'w-[72px]' : 'w-[240px]',
        ].join(' ')}
      >
        <div className={['flex items-center gap-2 border-b border-border px-4 py-4', collapsed ? 'justify-center px-2' : ''].join(' ')}>
          <BrandMark className="size-[28px]" />
          {!collapsed && <span className="font-heading text-md font-medium text-text-heading">ChromeFi</span>}
        </div>
        <div className="flex-1 overflow-y-auto">
          <NavList view={view} onNavigate={onNavigate} collapsed={collapsed} />
        </div>
        <div className={['border-t border-border p-3', collapsed ? 'flex justify-center px-2' : ''].join(' ')}>
          {collapsed ? (
            <Button variant="secondary" size="icon" onPress={onLogout} ariaLabel="Log out">
              <LogoutIcon />
            </Button>
          ) : (
            <Button variant="secondary" onPress={onLogout}>
              Log Out
            </Button>
          )}
        </div>

        <Tooltip content={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} placement="right">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="absolute top-[64px] -right-[14px] z-30 flex size-[28px] cursor-pointer items-center justify-center rounded-full border border-border bg-bg text-text shadow-sm transition hover:text-text-heading"
          >
            <svg
              className={['size-[14px] transition-transform duration-200', collapsed ? 'rotate-180' : ''].join(' ')}
              fill="currentColor"
              viewBox="0 0 24 24"
              aria-hidden
            >
              <path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
            </svg>
          </button>
        </Tooltip>
      </aside>

      {/* Mobile: slide-over drawer */}
      {mobileOpen && <div className="fixed inset-0 z-20 bg-black/50 lg:hidden" onClick={onCloseMobile} aria-hidden="true" />}
      <aside
        className={[
          'fixed inset-y-0 left-0 z-30 flex w-[256px] flex-col bg-bg shadow-lg transition-transform duration-200 lg:hidden',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
        aria-label="Navigation"
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-4">
          <BrandMark className="size-[28px]" />
          <span className="font-heading text-md font-medium text-text-heading">ChromeFi</span>
        </div>
        <div className="flex-1 overflow-y-auto">
          <NavList view={view} onNavigate={onNavigate} collapsed={false} onNavigated={onCloseMobile} />
        </div>
        <div className="border-t border-border p-3">
          <Button variant="secondary" onPress={onLogout}>
            Log Out
          </Button>
        </div>
      </aside>
    </>
  )
}
