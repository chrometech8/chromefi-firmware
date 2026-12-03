import { cx } from '../design-system/cx.ts'

export const SPINNER_SIZES = ['sm', 'lg'] as const

export type SpinnerSize = (typeof SPINNER_SIZES)[number]

export type SpinnerProps = {
  size?: SpinnerSize
  /** Centers the spinner in the space it's given (both ways), for a page or panel still loading.
   * Fills the rest of a flex column (the admin's main area), so it sits mid-screen. */
  fullPage?: boolean
}

const sizeClasses = {
  sm: 'size-4',
  lg: 'size-8',
} satisfies Record<SpinnerSize, string>

export function Spinner({ size = 'lg', fullPage = false }: SpinnerProps) {
  return (
    <span role="status" className={cx(fullPage ? 'flex w-full flex-1 items-center justify-center py-8' : 'inline-flex')}>
      <svg className={cx('animate-spin text-accent', sizeClasses[size])} fill="none" viewBox="0 0 24 24" aria-hidden>
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
      </svg>
      <span className="sr-only">Loading…</span>
    </span>
  )
}
