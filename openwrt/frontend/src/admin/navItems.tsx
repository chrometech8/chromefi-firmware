import type { ReactNode } from 'react'

export const VIEW_KEYS = [
  'dashboard',
  'revenue',
  'vouchers',
  'sessions',
  'time-records',
  'data-usage',
  'transactions',
  'invoices',
  'rates',
  'coinslot',
  'nas',
  'ip-binding',
  'settings',
  'system',
  'campaigns',
  'voucher-design',
  'wallet',
] as const
export type ViewKey = (typeof VIEW_KEYS)[number]

export const NAV_GROUPS = ['Main', 'Configuration', 'Business'] as const
export type NavGroup = (typeof NAV_GROUPS)[number]

const iconProps = {
  className: 'size-[20px] shrink-0',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  viewBox: '0 0 24 24',
  'aria-hidden': true,
} as const

function Icon({ d }: { d: string | string[] }) {
  return (
    <svg {...iconProps}>
      {(Array.isArray(d) ? d : [d]).map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  )
}

export type NavItem = {
  key: ViewKey
  label: string
  /** One-line description, shown as the collapsed rail's tooltip. */
  sublabel: string
  group: NavGroup
  icon: ReactNode
}

export const navItems: NavItem[] = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    sublabel: 'Business overview',
    group: 'Main',
    icon: <Icon d={['M4 5h6v6H4z', 'M14 5h6v4h-6z', 'M14 13h6v6h-6z', 'M4 15h6v4H4z']} />,
  },
  {
    key: 'revenue',
    label: 'Revenue',
    sublabel: 'Earnings & trends',
    group: 'Main',
    icon: <Icon d={['M12 3v18', 'M16.5 7.5c-.8-1.2-2.4-2-4.5-2-2.5 0-4 1.3-4 3s1.6 2.5 4 3c2.6.5 4.5 1.3 4.5 3.3S14.6 18.5 12 18.5c-2.2 0-3.9-.9-4.7-2.3']} />,
  },
  {
    key: 'vouchers',
    label: 'Vouchers',
    sublabel: 'Generate & manage',
    group: 'Main',
    icon: (
      <Icon d="M16.5 6v.75m0 3v.75m0 3v.75m0 3V18m-9-5.25h5.25M7.5 15h3M3.375 5.25c-.621 0-1.125.504-1.125 1.125v3.026a2.999 2.999 0 010 5.198v3.026c0 .621.504 1.125 1.125 1.125h17.25c.621 0 1.125-.504 1.125-1.125v-3.026a2.999 2.999 0 010-5.198V6.375c0-.621-.504-1.125-1.125-1.125H3.375z" />
    ),
  },
  {
    key: 'sessions',
    label: 'Connected Users',
    sublabel: 'Devices online now',
    group: 'Main',
    icon: (
      <Icon d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
    ),
  },
  {
    key: 'time-records',
    label: 'Time Records',
    sublabel: 'Remaining & paused time',
    group: 'Main',
    icon: <Icon d={['M12 21a9 9 0 100-18 9 9 0 000 18z', 'M12 7v5l3 2']} />,
  },
  {
    key: 'data-usage',
    label: 'Data Usage',
    sublabel: 'Bandwidth consumed',
    group: 'Main',
    icon: <Icon d={['M12 3a9 9 0 109 9', 'M12 3v9h9']} />,
  },
  {
    key: 'transactions',
    label: 'Transactions',
    sublabel: 'Payment history',
    group: 'Main',
    icon: <Icon d={['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 8h6', 'M9 12h6', 'M9 16h3']} />,
  },
  {
    key: 'invoices',
    label: 'Invoices',
    sublabel: 'Billing documents',
    group: 'Main',
    icon: <Icon d={['M7 3h7l5 5v13H7z', 'M14 3v5h5', 'M10 13h6', 'M10 17h6']} />,
  },
  {
    key: 'rates',
    label: 'Package Management',
    sublabel: 'Prices, time & speed',
    group: 'Configuration',
    icon: <Icon d={['M4 8l8-4 8 4-8 4z', 'M4 8v8l8 4 8-4V8', 'M12 12v8']} />,
  },
  {
    key: 'coinslot',
    label: 'Coinslot',
    sublabel: 'Coin acceptor & pins',
    group: 'Configuration',
    icon: <Icon d={['M5.25 5.25h13.5v13.5H5.25z', 'M8.25 8.25h7.5v7.5h-7.5z', 'M9 3v2.25m3-2.25v2.25m3-2.25v2.25M9 18.75V21m3-2.25V21m3-2.25V21']} />,
  },
  {
    key: 'nas',
    label: 'NAS Management',
    sublabel: 'Router & network',
    group: 'Configuration',
    icon: <Icon d={['M3 14h18v5H3z', 'M7 16.5h.01', 'M11 16.5h.01', 'M8 10a5.5 5.5 0 018 0', 'M5.5 7.5a9 9 0 0113 0']} />,
  },
  {
    key: 'ip-binding',
    label: 'IP Binding',
    sublabel: 'Reserved & blocked devices',
    group: 'Configuration',
    icon: <Icon d={['M10 14a4 4 0 005.66 0l3-3a4 4 0 00-5.66-5.66l-1 1', 'M14 10a4 4 0 00-5.66 0l-3 3a4 4 0 005.66 5.66l1-1']} />,
  },
  {
    key: 'settings',
    label: 'Settings',
    sublabel: 'Portal & WiFi name',
    group: 'Configuration',
    icon: (
      <Icon
        d={[
          'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z',
          'M15 12a3 3 0 11-6 0 3 3 0 016 0z',
        ]}
      />
    ),
  },
  {
    key: 'system',
    label: 'System',
    sublabel: 'Firmware, license, reboot',
    group: 'Configuration',
    icon: <Icon d={['M11.25 11.25l.041-.021a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021', 'M21 12a9 9 0 11-18 0 9 9 0 0118 0z', 'M12 8.25h.008v.008H12z']} />,
  },
  {
    key: 'campaigns',
    label: 'Campaign Management',
    sublabel: 'Promos & happy hours',
    group: 'Business',
    icon: <Icon d={['M4 10v4h3l6 4V6L7 10z', 'M16.5 9a4 4 0 010 6', 'M19 6.5a7.5 7.5 0 010 11']} />,
  },
  {
    key: 'voucher-design',
    label: 'Voucher Design',
    sublabel: 'Printed voucher layout',
    group: 'Business',
    icon: <Icon d={['M4 20l4-1 10-10-3-3L5 16z', 'M13.5 7.5l3 3', 'M4 4h6', 'M4 8h3']} />,
  },
  {
    key: 'wallet',
    label: 'Wallet',
    sublabel: 'ChromeFi balance',
    group: 'Business',
    icon: <Icon d={['M3 7h15a3 3 0 013 3v8a2 2 0 01-2 2H5a2 2 0 01-2-2z', 'M3 7l12-3v3', 'M16 13.5h2']} />,
  },
]
