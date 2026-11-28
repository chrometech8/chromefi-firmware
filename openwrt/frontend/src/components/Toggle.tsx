import { useId } from 'react'
import { cx } from '../design-system/cx.ts'

export const TOGGLE_SIZES = ['sm', 'md'] as const

export type ToggleSize = (typeof TOGGLE_SIZES)[number]

export type ToggleProps = {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Always required so the switch has an accessible name; pass `hideLabel` to keep it screen-reader only. */
  label: string
  hideLabel?: boolean
  hint?: string
  size?: ToggleSize
  disabled?: boolean
}

// Thumb travel = track width - thumb width - 2 * 2px inset.
const trackClasses = {
  sm: 'h-[1.25rem] w-[2.25rem]',
  md: 'h-6 w-[2.75rem]',
} satisfies Record<ToggleSize, string>

const thumbClasses = {
  sm: 'size-[0.875rem]',
  md: 'size-[1.125rem]',
} satisfies Record<ToggleSize, string>

const thumbOnClasses = {
  sm: 'translate-x-[1.125rem]',
  md: 'translate-x-[1.375rem]',
} satisfies Record<ToggleSize, string>

export function Toggle({ checked, onChange, label, hideLabel = false, hint, size = 'md', disabled = false }: ToggleProps) {
  const id = useId()
  const hintId = `${id}-hint`

  return (
    <div className={cx('flex items-start gap-3 text-left font-sans', disabled && 'opacity-50')}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={hint ? hintId : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          'inline-flex shrink-0 cursor-pointer items-center rounded-full px-[2px] transition-colors',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
          'disabled:cursor-not-allowed',
          trackClasses[size],
          checked ? 'bg-accent' : 'bg-text',
        )}
      >
        <span
          aria-hidden
          className={cx('rounded-full bg-bg shadow-sm transition-transform', thumbClasses[size], checked && thumbOnClasses[size])}
        />
      </button>
      <span className="flex flex-col">
        <label htmlFor={id} className={cx('text-sm text-text-heading', hideLabel ? 'sr-only' : !disabled && 'cursor-pointer')}>
          {label}
        </label>
        {hint && (
          <span id={hintId} className="text-sm text-text">
            {hint}
          </span>
        )}
      </span>
    </div>
  )
}
