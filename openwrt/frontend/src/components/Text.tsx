import type { ReactNode } from 'react'
import { cx } from '../design-system/cx.ts'

export const TEXT_VARIANTS = ['display', 'title', 'body', 'caption', 'code'] as const

export type TextVariant = (typeof TEXT_VARIANTS)[number]

export type TextProps = {
  children: ReactNode
  /** Also picks the element: display h1, title h2, body p, caption span, code code. */
  variant?: TextVariant
  muted?: boolean
}

const variants = {
  display: { Element: 'h1', className: 'm-0 font-heading text-xl font-medium text-text-heading' },
  title: { Element: 'h2', className: 'm-0 font-heading text-lg font-medium text-text-heading' },
  body: { Element: 'p', className: 'm-0 font-sans text-md text-text' },
  caption: { Element: 'span', className: 'font-sans text-sm text-text' },
  code: { Element: 'code', className: 'font-mono text-sm text-text-heading' },
} as const satisfies Record<TextVariant, { Element: 'h1' | 'h2' | 'p' | 'span' | 'code'; className: string }>

export function Text({ children, variant = 'body', muted = false }: TextProps) {
  const { Element, className } = variants[variant]
  return <Element className={cx(className, muted && 'opacity-70')}>{children}</Element>
}
