import type { ReactNode } from 'react'
import { cx } from '../design-system/cx.ts'

export const BANNER_TONES = ['info', 'warning', 'danger'] as const

export type BannerTone = (typeof BANNER_TONES)[number]

export type BannerProps = {
  children: ReactNode
  tone?: BannerTone
}

const toneClasses = {
  info: 'border-accent-border text-accent',
  warning: 'border-[#fbbf24] text-[#fbbf24]',
  danger: 'border-danger text-danger',
} satisfies Record<BannerTone, string>

/**
 * A full-width, page-level status strip (maintenance, offline, read-only mode). Render it first in the page
 * layout; it sticks to the top of its scroll container. For a message inside page content, use Alert.
 */
export function Banner({ children, tone = 'info' }: BannerProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cx(
        'sticky inset-x-0 top-0 z-40 flex w-full items-center justify-center gap-2 border-b bg-bg px-4 py-2 font-sans text-sm font-medium shadow-sm',
        toneClasses[tone],
      )}
    >
      {children}
    </div>
  )
}
