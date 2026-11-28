import type { ReactNode } from 'react'
import { cx } from '../design-system/cx.ts'

export const BUTTON_VARIANTS = ['primary', 'secondary', 'ghost', 'danger'] as const
export const BUTTON_SIZES = ['sm', 'md', 'icon'] as const

export type ButtonVariant = (typeof BUTTON_VARIANTS)[number]
export type ButtonSize = (typeof BUTTON_SIZES)[number]

export type ButtonProps = {
  children: ReactNode
  onPress?: () => void
  variant?: ButtonVariant
  size?: ButtonSize
  /** Implies disabled. The label stays in layout (invisible) so the button keeps its width. */
  loading?: boolean
  disabled?: boolean
  /** The DOM default type is "submit", which submits any enclosing form by accident; this defaults to "button". */
  submit?: boolean
  /** Required for an icon-only button (size="icon") -- there's no visible text for it to fall back to. */
  ariaLabel?: string
}

const variantClasses = {
  primary: 'border-accent bg-accent text-bg hover:bg-text-heading hover:border-text-heading',
  secondary: 'border-border bg-bg text-text-heading hover:bg-code-bg',
  ghost: 'border-transparent bg-transparent text-accent hover:bg-accent-bg',
  danger: 'border-danger bg-danger text-bg hover:bg-text-heading hover:border-text-heading',
} satisfies Record<ButtonVariant, string>

const sizeClasses = {
  sm: 'px-3 py-1 text-sm',
  md: 'px-4 py-2 text-md',
  // p-1 (4px), not p-1.5 -- this project's restricted spacing scale
  // (theme.css resets --spacing-* entirely, only 0/1/2/3/4/6/8 exist)
  // silently drops anything outside it.
  icon: 'p-1',
} satisfies Record<ButtonSize, string>

export function Button({
  children,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  submit = false,
  ariaLabel,
}: ButtonProps) {
  return (
    <button
      type={submit ? 'submit' : 'button'}
      onClick={onPress}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-label={ariaLabel}
      className={cx(
        'inline-grid cursor-pointer place-items-center rounded-md border font-sans font-medium transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        variantClasses[variant],
        sizeClasses[size],
      )}
    >
      <span className={cx('col-start-1 row-start-1', loading && 'invisible')}>{children}</span>
      {loading && (
        <span
          aria-hidden
          className="col-start-1 row-start-1 size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
    </button>
  )
}
