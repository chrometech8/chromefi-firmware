import type { ReactNode } from 'react'
import { cx } from '../design-system/cx.ts'

export const TABS_SIZES = ['sm', 'md'] as const
export const TAB_TONES = ['neutral', 'danger'] as const

export type TabsSize = (typeof TABS_SIZES)[number]
export type TabTone = (typeof TAB_TONES)[number]

export type TabItem<Id extends string = string> = {
  id: Id
  label: string
  icon?: ReactNode
  /** Rendered after the label, e.g. a count. */
  badge?: ReactNode
  /** "danger" tints the tab to flag something that needs attention. */
  tone?: TabTone
}

export type TabsProps<Id extends string = string> = {
  items: ReadonlyArray<TabItem<Id>>
  active: Id
  onChange: (id: Id) => void
  /** Accessible name for the tab list. */
  label: string
  size?: TabsSize
}

const sizeClasses = {
  sm: 'gap-1 rounded-md px-3 py-1 text-sm',
  md: 'gap-2 rounded-lg px-4 py-2 text-sm',
} satisfies Record<TabsSize, string>

const toneClasses = {
  neutral: {
    active: 'bg-accent text-bg shadow-sm',
    inactive: 'text-text hover:bg-code-bg hover:text-text-heading',
  },
  danger: {
    active: 'bg-danger text-bg shadow-sm',
    inactive: 'text-danger hover:bg-danger-bg',
  },
} satisfies Record<TabTone, { active: string; inactive: string }>

/**
 * A controlled `role="tablist"` row of tab buttons only. Surrounding chrome
 * (border, padding, background) belongs to the caller's layout.
 */
export function Tabs<Id extends string>({ items, active, onChange, label, size = 'md' }: TabsProps<Id>) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex items-center font-sans">
      {items.map((item) => {
        const isActive = item.id === active
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.id)}
            className={cx(
              'inline-flex shrink-0 cursor-pointer items-center font-medium whitespace-nowrap transition-colors',
              sizeClasses[size],
              toneClasses[item.tone ?? 'neutral'][isActive ? 'active' : 'inactive'],
            )}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge}
          </button>
        )
      })}
    </div>
  )
}
