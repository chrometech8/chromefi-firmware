import { useId, type ReactNode } from 'react'
import { cx } from '../design-system/cx.ts'

export type CheckboxProps = {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  hint?: string
  error?: string
  disabled?: boolean
  /** Keeps `label` for screen readers but hides it visually. */
  hideLabel?: boolean
}

export function Checkbox({ label, checked, onChange, hint, error, disabled = false, hideLabel = false }: CheckboxProps) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint && !error && hintId, error && errorId].filter(Boolean).join(' ') || undefined

  return (
    <label
      htmlFor={id}
      className={cx(
        'flex items-start gap-2 text-left font-sans',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className="mt-[2px] size-4 shrink-0 cursor-pointer accent-accent disabled:cursor-not-allowed"
      />
      <span className="flex flex-col gap-1">
        <span className={cx('text-sm text-text-heading', hideLabel && 'sr-only')}>{label}</span>
        {hint && !error && (
          <span id={hintId} className="text-sm text-text">
            {hint}
          </span>
        )}
        {error && (
          <span id={errorId} className="text-sm text-danger">
            {error}
          </span>
        )}
      </span>
    </label>
  )
}

export type CheckboxGroupProps = {
  legend: string
  children: ReactNode
  error?: string
}

export function CheckboxGroup({ legend, children, error }: CheckboxGroupProps) {
  const errorId = useId()

  return (
    <fieldset aria-describedby={error ? errorId : undefined} className="flex flex-col gap-2 text-left font-sans">
      <legend className="mb-2 text-sm font-medium text-text-heading">{legend}</legend>
      {children}
      {error && (
        <span id={errorId} className="text-sm text-danger">
          {error}
        </span>
      )}
    </fieldset>
  )
}
