import type { ReactNode } from 'react'
import { cx } from '../design-system/cx.ts'

export const ALERT_TONES = ['info', 'success', 'warning', 'danger'] as const

export type AlertTone = (typeof ALERT_TONES)[number]

export type AlertProps = {
  children: ReactNode
  tone?: AlertTone
}

// No warning token exists in theme.css yet, so warning uses an arbitrary amber value.
const toneClasses = {
  info: 'border-accent-border bg-accent-bg text-accent',
  success: 'border-success bg-success-bg text-success',
  warning: 'border-[#fbbf24] bg-[rgba(251,191,36,0.15)] text-[#fbbf24]',
  danger: 'border-danger bg-danger-bg text-danger',
} satisfies Record<AlertTone, string>

const iconPaths = {
  info: 'M13 16h-1v-4h-1m1-4h.01M12 2a10 10 0 100 20A10 10 0 0012 2z',
  success: 'M5 13l4 4L19 7',
  warning: 'M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z',
  danger: 'M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z',
} satisfies Record<AlertTone, string>

/** An inline message inside page content. For a page-wide status strip, use Banner. */
export function Alert({ children, tone = 'info' }: AlertProps) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cx('flex gap-3 rounded-lg border p-4 text-left font-sans', toneClasses[tone])}
    >
      <svg aria-hidden className="mt-[2px] size-[20px] shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={iconPaths[tone]} />
      </svg>
      <div className="text-sm">{children}</div>
    </div>
  )
}
