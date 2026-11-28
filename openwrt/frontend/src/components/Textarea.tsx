import { useId } from 'react'
import { cx } from '../design-system/cx.ts'

export type TextareaProps = {
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
  hint?: string
  placeholder?: string
  /** Initial visible height in lines; the user can still resize vertically. */
  rows?: number
  disabled?: boolean
}

export function Textarea({
  label,
  value,
  onChange,
  error,
  hint,
  placeholder,
  rows = 4,
  disabled = false,
}: TextareaProps) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined

  return (
    <div className="flex flex-col gap-1 text-left font-sans">
      <label htmlFor={id} className="text-sm font-medium text-text-heading">
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cx(
          'resize-y rounded-md border bg-bg px-3 py-2 text-md text-text-heading outline-none placeholder:text-text',
          'focus:border-accent disabled:cursor-not-allowed disabled:opacity-50',
          error ? 'border-danger' : 'border-border',
        )}
      />
      {hint && (
        <span id={hintId} className="text-sm text-text">
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} className="text-sm text-danger">
          {error}
        </span>
      )}
    </div>
  )
}
