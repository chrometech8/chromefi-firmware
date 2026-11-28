import type { ReactNode } from 'react'
import { cx } from '../design-system/cx.ts'

export const CARD_PADDINGS = ['sm', 'md', 'lg'] as const
export const CARD_ELEVATIONS = ['flat', 'raised'] as const

export type CardPadding = (typeof CARD_PADDINGS)[number]
export type CardElevation = (typeof CARD_ELEVATIONS)[number]

export type CardProps = {
  children: ReactNode
  padding?: CardPadding
  elevation?: CardElevation
}

const paddingClasses = {
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-6',
} satisfies Record<CardPadding, string>

const elevationClasses = {
  flat: 'shadow-none',
  raised: 'shadow-md',
} satisfies Record<CardElevation, string>

export function Card({ children, padding = 'md', elevation = 'flat' }: CardProps) {
  return (
    <div
      className={cx(
        'rounded-lg border border-border bg-code-bg text-left',
        paddingClasses[padding],
        elevationClasses[elevation],
      )}
    >
      {children}
    </div>
  )
}
