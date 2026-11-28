import { useId } from 'react'
import { cx } from '../design-system/cx.ts'

export type RadioProps = {
  label: string
  /** Radios sharing a name form one keyboard-navigable group. */
  name: string
  value: string
  checked: boolean
  onSelect: () => void
  hint?: string
  disabled?: boolean
}

export function Radio({ label, name, value, checked, onSelect, hint, disabled = false }: RadioProps) {
  const id = useId()
  const hintId = `${id}-hint`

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
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onSelect}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
        className="mt-[2px] size-4 shrink-0 cursor-pointer accent-accent disabled:cursor-not-allowed"
      />
      <span className="flex flex-col gap-1">
        <span className="text-sm text-text-heading">{label}</span>
        {hint && (
          <span id={hintId} className="text-sm text-text">
            {hint}
          </span>
        )}
      </span>
    </label>
  )
}

export type RadioOption<V extends string> = {
  value: V
  label: string
  hint?: string
  disabled?: boolean
}

export type RadioGroupProps<V extends string> = {
  legend: string
  options: ReadonlyArray<RadioOption<V>>
  /** Undefined means nothing is selected yet. */
  value: V | undefined
  onChange: (value: V) => void
  error?: string
}

/** Generic over the option values, so passing a closed union keeps onChange typed to that union. */
export function RadioGroup<V extends string>({ legend, options, value, onChange, error }: RadioGroupProps<V>) {
  const name = useId()
  const errorId = `${name}-error`

  return (
    <fieldset aria-describedby={error ? errorId : undefined} className="flex flex-col gap-2 text-left font-sans">
      <legend className="mb-2 text-sm font-medium text-text-heading">{legend}</legend>
      {options.map((option) => (
        <Radio
          key={option.value}
          name={name}
          value={option.value}
          label={option.label}
          hint={option.hint}
          disabled={option.disabled}
          checked={value === option.value}
          onSelect={() => onChange(option.value)}
        />
      ))}
      {error && (
        <span id={errorId} className="text-sm text-danger">
          {error}
        </span>
      )}
    </fieldset>
  )
}
