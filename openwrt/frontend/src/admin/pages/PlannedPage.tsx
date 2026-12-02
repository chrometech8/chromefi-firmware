import { Badge, Card, Text } from '@ds'
import type { ViewKey } from '../navItems.tsx'

type Plan = {
  title: string
  summary: string
  planned: string[]
  /** What already exists elsewhere, and where. */
  today?: { text: string; view: ViewKey; link: string }
}

// Pages on the review branch whose backend doesn't exist yet. Each states
// plainly what it will do, so nothing here is mistaken for live data.
export const PLANS: Partial<Record<ViewKey, Plan>> = {
  invoices: {
    title: 'Invoices',
    summary: 'Billing documents, for owners who bill locations or customers on a schedule.',
    planned: ['Create and send invoices', 'Pending, paid and overdue totals', 'Payment reminders'],
  },
  nas: {
    title: 'NAS Management',
    summary: 'The router’s network setup in one place, for support and troubleshooting.',
    planned: [
      'WAN and LAN addresses, gateway and DNS',
      'DHCP leases and network interfaces',
      'Captive portal status and diagnostics',
    ],
    today: { text: 'Firmware, license, restart and board health are on System.', view: 'system', link: 'Open System' },
  },
  'ip-binding': {
    title: 'IP Binding',
    summary: 'Special rules for particular devices.',
    planned: ['Bind a device (MAC) to a fixed IP', 'Always-allowed devices, with a name, notes and expiry', 'Blocked devices list'],
    today: { text: 'Devices can be blocked and unblocked from Connected Users.', view: 'sessions', link: 'Open Connected Users' },
  },
  wallet: {
    title: 'Wallet',
    summary: 'Your ChromeFi account balance, for cloud services and fees.',
    planned: ['Balance and today’s usage', 'Top-ups and service fees history'],
  },
}

export function PlannedPage({ view, onNavigate }: { view: ViewKey; onNavigate: (v: ViewKey) => void }) {
  const plan = PLANS[view]
  if (!plan) return null
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Text variant="display">{plan.title}</Text>
        <Badge tone="accent">Planned</Badge>
      </div>
      <Card>
        <Text variant="body">{plan.summary}</Text>
        <div className="mt-4 text-sm font-medium text-text-heading">What it will include</div>
        <ul className="mt-2 list-disc pl-[20px] text-text">
          {plan.planned.map((p) => (
            <li key={p} className="py-[2px]">
              {p}
            </li>
          ))}
        </ul>
        {plan.today && (
          <div className="mt-4 rounded-md border border-border bg-bg px-3 py-2 text-sm text-text">
            {plan.today.text}{' '}
            <button type="button" onClick={() => onNavigate(plan.today!.view)} className="cursor-pointer font-medium text-accent hover:underline">
              {plan.today.link}
            </button>
          </div>
        )}
      </Card>
    </div>
  )
}
