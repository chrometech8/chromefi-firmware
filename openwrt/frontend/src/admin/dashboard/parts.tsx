import type { ReactNode } from 'react'
import { Card, Text } from '@ds'
import { LICENSE_OFFLINE_DAYS, type DashboardData, type LicenseState } from '../api.ts'
import type { ViewKey } from '../navItems.tsx'
import { formatDuration, formatPeso } from './model.ts'

const LICENSE_LABELS = {
  active: 'Active',
  trial: 'Trial',
  expired: 'Expired',
  unverified: 'Not confirmed',
} satisfies Record<LicenseState, string>

export type Navigate = (view: ViewKey) => void

export type Tone = 'good' | 'warning' | 'critical' | 'info'

const TONE_TEXT: Record<Tone, string> = {
  good: 'text-success',
  warning: 'text-[#fbbf24]',
  critical: 'text-danger',
  info: 'text-accent',
}

/** Status glyph so state is never shown by colour alone. */
export function ToneIcon({ tone, className = 'size-4' }: { tone: Tone; className?: string }) {
  const common = { className: `${className} shrink-0 ${TONE_TEXT[tone]}`, viewBox: '0 0 20 20', fill: 'currentColor', 'aria-hidden': true }
  if (tone === 'good') {
    return (
      <svg {...common}>
        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clipRule="evenodd" />
      </svg>
    )
  }
  if (tone === 'info') {
    return (
      <svg {...common}>
        <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a.75.75 0 000 1.5h.253a.25.25 0 01.244.304l-.459 2.066A1.75 1.75 0 0010.747 15H11a.75.75 0 000-1.5h-.253a.25.25 0 01-.244-.304l.459-2.066A1.75 1.75 0 009.253 9H9z" clipRule="evenodd" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
    </svg>
  )
}

/** "↑ 12.4% vs yesterday" - arrow + sign + words, colour only reinforces. */
export function Delta({ pct, label }: { pct: number | null | 'early'; label: string }) {
  if (pct === null) return <span className="text-sm text-text opacity-70">No earlier data to compare</span>
  if (pct === 'early') return <span className="text-sm text-text opacity-70">Too early to compare {label}</span>
  const up = pct >= 0
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-sm">
      <span className={`font-medium ${up ? 'text-success' : 'text-danger'}`}>
        {up ? '↑' : '↓'} {Math.abs(pct).toFixed(1)}%
      </span>
      <span className="text-text opacity-70">{label}</span>
    </span>
  )
}

/** A dashboard card with a title row and an optional "See all" link. */
export function Section({
  title,
  action,
  onAction,
  children,
  className = '',
}: {
  title: string
  action?: string
  onAction?: () => void
  children: ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      <Card>
        <div className="mb-3 flex items-center justify-between gap-3">
          <Text variant="title">{title}</Text>
          {action && onAction && (
            <button type="button" onClick={onAction} className="cursor-pointer text-sm font-medium text-accent hover:underline">
              {action}
            </button>
          )}
        </div>
        {children}
      </Card>
    </div>
  )
}

/** Clickable KPI tile: label, headline number, supporting lines. */
export function KpiCard({
  label,
  value,
  sub,
  foot,
  icon,
  onPress,
  valueClassName = 'text-text-heading',
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  foot?: ReactNode
  icon: ReactNode
  onPress?: () => void
  valueClassName?: string
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-medium tracking-wide text-text uppercase">{label}</span>
        <span className="flex size-[36px] shrink-0 items-center justify-center rounded-lg bg-accent-bg text-accent">{icon}</span>
      </div>
      <div className={`mt-1 font-heading text-[26px] leading-tight font-semibold ${valueClassName}`}>{value}</div>
      {sub && <div className="mt-1 text-sm text-text">{sub}</div>}
      {foot && <div className="mt-2">{foot}</div>}
    </>
  )
  const cls = 'flex h-full flex-col rounded-lg border border-border bg-code-bg p-4 text-left'
  return onPress ? (
    <button type="button" onClick={onPress} className={`${cls} cursor-pointer transition-colors hover:border-accent-border`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  )
}

/** One "label ......... value" line in a metrics grid. */
export function Metric({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-md border border-border bg-bg px-3 py-2" title={hint}>
      <div className="text-sm text-text opacity-80">{label}</div>
      <div className="font-heading text-lg font-semibold text-text-heading">{value}</div>
    </div>
  )
}

export type HealthItem = { label: string; tone: Tone; status: string }

export function healthItems(d: DashboardData): HealthItem[] {
  const h = d.health
  const sinceCheck = h.license_checked_at ? d.now - h.license_checked_at : null
  return [
    { label: 'Internet', tone: h.wan_up ? 'good' : 'critical', status: h.wan_up ? 'Online' : 'Offline' },
    { label: 'Captive portal', tone: h.portal_up ? 'good' : 'critical', status: h.portal_up ? 'Running' : 'Not running' },
    { label: 'WiFi radio', tone: h.wifi_up ? 'good' : 'critical', status: h.wifi_up ? 'Broadcasting' : 'Off' },
    {
      label: 'Coinslot',
      tone: !h.coinslot_enabled ? 'info' : h.coinslot_online ? 'good' : 'warning',
      status: !h.coinslot_enabled ? 'Turned off' : h.coinslot_online ? 'Online' : 'Not responding',
    },
    {
      label: 'License',
      tone: h.license === 'active' ? 'good' : h.license === 'trial' ? 'info' : 'critical',
      status: LICENSE_LABELS[h.license],
    },
    {
      label: 'Cloud check',
      tone: sinceCheck === null ? 'info' : sinceCheck < 2 * 86400 ? 'good' : 'warning',
      status: sinceCheck === null ? 'Not yet' : `${formatDuration(sinceCheck)} ago`,
    },
  ]
}

export type Alert = { tone: Tone; title: string; detail: string }

/** Problems worth the owner's attention, worst first. */
export function buildAlerts(d: DashboardData): Alert[] {
  const h = d.health
  const out: Alert[] = []
  if (!h.wan_up) out.push({ tone: 'critical', title: 'Internet is offline', detail: 'Customers can connect but can’t browse. Check the upstream modem or cable.' })
  if (!h.portal_up) out.push({ tone: 'critical', title: 'Captive portal isn’t running', detail: 'Restart the router from System if this doesn’t clear in a minute.' })
  if (!h.wifi_up) out.push({ tone: 'critical', title: 'WiFi is not broadcasting', detail: 'Customers can’t see the network.' })
  if (h.license === 'expired') out.push({ tone: 'critical', title: 'License expired', detail: 'Customers can’t start new sessions. Activate a license under System.' })
  if (h.license === 'unverified')
    out.push({ tone: 'critical', title: 'License not confirmed', detail: `The router hasn’t reached ChromeFi Manager for ${LICENSE_OFFLINE_DAYS} days, so customers can’t start new sessions. Connect it to the internet: it unlocks within a few minutes.` })
  const sinceCheck = h.license_checked_at ? d.now - h.license_checked_at : 0
  if (h.license === 'active' && sinceCheck > 2 * 86400) {
    const daysLeft = Math.max(1, Math.ceil((LICENSE_OFFLINE_DAYS * 86400 - sinceCheck) / 86400))
    out.push({ tone: 'warning', title: 'License not confirmed recently', detail: `The router hasn’t reached ChromeFi Manager for ${formatDuration(sinceCheck)}. It locks in about ${daysLeft} day${daysLeft === 1 ? '' : 's'} unless it does.` })
  }
  if (h.coinslot_enabled && !h.coinslot_online)
    out.push({ tone: 'warning', title: 'Coinslot not responding', detail: 'Coins can’t be accepted. New setup? Pair it on the Coinslot page. Otherwise check the ESP32’s power and WiFi link.' })
  if (h.flash_used_pct >= 80) out.push({ tone: 'warning', title: `Storage ${h.flash_used_pct}% full`, detail: 'Logs and settings may stop saving when it fills.' })
  if (h.mem_used_pct >= 85) out.push({ tone: 'warning', title: `Memory ${h.mem_used_pct}% used`, detail: 'The router may slow down or restart.' })
  const stock = d.voucher_stock.reduce((s, v) => s + v.count, 0)
  if (stock < 10) out.push({ tone: 'warning', title: stock === 0 ? 'No vouchers left to sell' : `Only ${stock} vouchers left`, detail: 'Generate more under Vouchers.' })
  if (h.uptime_secs < 3600) out.push({ tone: 'info', title: 'Router restarted recently', detail: `It has been up for ${formatDuration(h.uptime_secs)}.` })
  if (h.license === 'trial') out.push({ tone: 'info', title: 'Running on a trial license', detail: 'Activate a license under System before the trial ends.' })
  return out
}

export function machineOnline(d: DashboardData) {
  return d.health.wan_up && d.health.portal_up && d.health.wifi_up
}

export function stockLabel(v: { seconds: number; price: number }) {
  return v.price > 0 ? formatPeso(v.price) : null
}
