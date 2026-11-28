import { cx } from '../design-system/cx.ts'

export const STATUS_DOT_TONES = ['neutral', 'accent', 'success', 'danger'] as const

export type StatusDotTone = (typeof STATUS_DOT_TONES)[number]

export type StatusDotProps = {
  /** Announced to screen readers and shown on hover; color alone never carries the meaning. */
  label: string
  tone?: StatusDotTone
}

const toneClasses = {
  neutral: 'bg-text',
  accent: 'bg-accent',
  success: 'bg-success',
  danger: 'bg-danger',
} satisfies Record<StatusDotTone, string>

/** Compact stand-in for a status `Badge` where its text would not fit. */
export function StatusDot({ label, tone = 'neutral' }: StatusDotProps) {
  return (
    <span className="inline-flex size-4 items-center justify-center" title={label}>
      <span aria-hidden className={cx('size-2 rounded-full', toneClasses[tone])} />
      <span className="sr-only">{label}</span>
    </span>
  )
}
