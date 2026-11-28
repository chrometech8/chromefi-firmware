import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '../design-system/cx.ts'
import { type FloatingPlacement, useFloatingPanel } from '../design-system/useFloatingPanel.ts'

export const SELECT_SIZES = ['sm', 'md'] as const
export const SELECT_OPTION_TONES = ['neutral', 'accent', 'success', 'danger'] as const

export type SelectSize = (typeof SELECT_SIZES)[number]
export type SelectOptionTone = (typeof SELECT_OPTION_TONES)[number]

export type SelectOption<V extends string> = {
  value: V
  label: string
  disabled?: boolean
  /** Shown on hover over a disabled option, to say why it can't be picked. */
  disabledReason?: string
  /** A colored dot before the label. If any option has a tone, every row reserves the dot's space. */
  tone?: SelectOptionTone
  /** A 16px glyph before the label. If any option has an icon, every row reserves the icon's space. */
  icon?: ReactNode
  /** Draws a separator line after this option. */
  divider?: boolean
  /** A header with this text renders above the first option of each consecutive run sharing it. */
  group?: string
}

export type SelectProps<V extends string> = {
  label: string
  options: ReadonlyArray<SelectOption<V>>
  /** Undefined means nothing is selected yet; the trigger shows `placeholder`. */
  value: V | undefined
  onChange: (value: V) => void
  placeholder?: string
  error?: string
  hint?: string
  disabled?: boolean
  size?: SelectSize
}

const sizeClasses = {
  sm: 'px-2 py-1 text-sm',
  md: 'px-3 py-2 text-md',
} satisfies Record<SelectSize, string>

const toneClasses = {
  neutral: 'bg-text',
  accent: 'bg-accent',
  success: 'bg-success',
  danger: 'bg-danger',
} satisfies Record<SelectOptionTone, string>

// The panel grows out of, and SelectSearch's search box sits on, the edge nearest the trigger.
const placementClasses = {
  bottom: 'origin-top flex-col',
  top: 'origin-bottom flex-col-reverse',
} satisfies Record<FloatingPlacement, string>

/** Single-choice dropdown. Generic over the option values, so a closed union keeps onChange typed to it. */
export function Select<V extends string>(props: SelectProps<V>) {
  return <SelectField {...props} searchPlaceholder={undefined} />
}

/**
 * The shared implementation behind `Select` (and a future SelectSearch); not part of the public API.
 * A defined `searchPlaceholder` turns on the filter box.
 */
export function SelectField<V extends string>({
  label,
  options,
  value,
  onChange,
  placeholder = 'Select…',
  error,
  hint,
  disabled = false,
  size = 'md',
  searchPlaceholder,
}: SelectProps<V> & { searchPlaceholder: string | undefined }) {
  const searchable = searchPlaceholder !== undefined
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeValue, setActiveValue] = useState<V>()
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const isOpen = open && !disabled
  // Portaled to document.body so an ancestor's overflow (e.g. a Modal body) can't clip the menu.
  const { panelRef, placement } = useFloatingPanel(isOpen, triggerRef, undefined, true)

  const id = useId()
  const labelId = `${id}-label`
  const valueId = `${id}-value`
  const listboxId = `${id}-listbox`
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined
  const optionId = (optionValue: V) => `${id}-option-${options.findIndex((o) => o.value === optionValue)}`

  // A disabled option that is the current value still shows in the trigger; it just can't be re-picked.
  const selected = options.find((o) => o.value === value)
  const normalizedQuery = query.trim().toLowerCase()
  const visible = searchable ? options.filter((o) => o.label.toLowerCase().includes(normalizedQuery)) : options
  const selectable = visible.filter((o) => !o.disabled)
  const active = selectable.find((o) => o.value === activeValue)
  const hasTones = options.some((o) => o.tone)
  const hasIcons = options.some((o) => o.icon)

  const close = () => {
    setOpen(false)
    setQuery('')
    setActiveValue(undefined)
  }

  const openMenu = () => {
    setOpen(true)
    setActiveValue(selected && !selected.disabled ? selected.value : undefined)
  }

  const choose = (option: SelectOption<V>) => {
    if (option.disabled) return
    onChange(option.value)
    close()
    triggerRef.current?.focus()
  }

  const moveActive = (step: 1 | -1) => {
    if (selectable.length === 0) return
    const current = active ? selectable.indexOf(active) : step === 1 ? -1 : selectable.length
    const next = Math.min(Math.max(current + step, 0), selectable.length - 1)
    setActiveValue(selectable[next].value)
  }

  // The menu is portaled outside containerRef, so a press inside it must not count as outside.
  useEffect(() => {
    if (!isOpen) return
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (!containerRef.current?.contains(target) && !panelRef.current?.contains(target)) close()
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [isOpen, panelRef])

  // useFloatingPanel keeps the panel `visibility: hidden` until a microtask after commit, and a
  // hidden element can't take focus, so autoFocus or a synchronous focus() here would be dropped.
  useEffect(() => {
    if (!isOpen || !searchable) return
    const timer = setTimeout(() => searchRef.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [isOpen, searchable])

  useEffect(() => {
    if (!isOpen || activeValue === undefined) return
    document.getElementById(optionId(activeValue))?.scrollIntoView({ block: 'nearest' })
  })

  const handleKeyDown = (event: KeyboardEvent) => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault()
        if (!isOpen) openMenu()
        else moveActive(event.key === 'ArrowDown' ? 1 : -1)
        break
      case ' ':
      case 'Enter':
        // In the search box a space is just a character.
        if (event.key === ' ' && searchable && isOpen) break
        // Prevented so the trigger button's native click doesn't toggle the menu a second time.
        event.preventDefault()
        if (!isOpen) openMenu()
        else if (active) choose(active)
        break
      case 'Escape':
        // A closed menu lets Escape through to whatever is behind it (e.g. a Modal).
        if (!isOpen) break
        event.stopPropagation()
        close()
        triggerRef.current?.focus()
        break
      case 'Tab':
        if (!isOpen) break
        close()
        if (searchable) triggerRef.current?.focus()
        break
    }
  }

  return (
    <div ref={containerRef} className="flex flex-col gap-1 text-left font-sans">
      <label id={labelId} htmlFor={`${id}-trigger`} className="text-sm font-medium text-text-heading">
        {label}
      </label>
      <button
        ref={triggerRef}
        id={`${id}-trigger`}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={isOpen && !searchable && active ? optionId(active.value) : undefined}
        aria-labelledby={`${labelId} ${valueId}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onClick={() => (isOpen ? close() : openMenu())}
        onKeyDown={handleKeyDown}
        className={cx(
          'flex w-full cursor-pointer items-center gap-2 rounded-md border bg-bg text-left outline-none',
          'focus:border-accent disabled:cursor-not-allowed disabled:opacity-50',
          error ? 'border-danger' : 'border-border',
          sizeClasses[size],
        )}
      >
        {hasIcons ? (
          <LeadingIcon icon={selected?.icon} />
        ) : hasTones ? (
          <LeadingDot tone={selected?.tone} />
        ) : null}
        <span id={valueId} className={cx('flex-1 truncate', selected ? 'text-text-heading' : 'text-text')}>
          {selected?.label ?? placeholder}
        </span>
        <svg
          className={cx('size-4 shrink-0 text-text transition-transform', isOpen && 'rotate-180')}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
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

      {isOpen &&
        createPortal(
          <div
            ref={panelRef}
            data-floating-panel=""
            className={cx(
              'z-50 flex overflow-hidden rounded-md border border-border bg-bg text-left font-sans shadow-md',
              'transition-[opacity,scale] duration-150 starting:scale-95 starting:opacity-0',
              placementClasses[placement],
            )}
          >
            {searchable && (
              <div className="p-2">
                <input
                  ref={searchRef}
                  type="text"
                  role="combobox"
                  aria-label={`Search ${label}`}
                  aria-expanded
                  aria-controls={listboxId}
                  aria-autocomplete="list"
                  aria-activedescendant={active ? optionId(active.value) : undefined}
                  value={query}
                  placeholder={searchPlaceholder}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    setActiveValue(undefined)
                  }}
                  onKeyDown={handleKeyDown}
                  className="w-full rounded-sm border border-border bg-bg px-2 py-1 text-sm text-text-heading outline-none placeholder:text-text focus:border-accent"
                />
              </div>
            )}
            <ul id={listboxId} role="listbox" aria-labelledby={labelId} className="m-0 max-h-[15rem] list-none overflow-y-auto p-0 py-1">
              {visible.length === 0 && <li className={cx('text-center text-text', sizeClasses[size])}>No results</li>}
              {visible.map((option, index) => {
                const isSelected = option.value === value
                const isActive = option === active
                const showGroup = option.group !== undefined && option.group !== visible[index - 1]?.group
                return (
                  <Fragment key={option.value}>
                    {showGroup && (
                      <li
                        role="presentation"
                        className="px-3 pt-2 pb-1 text-[0.75rem] font-semibold tracking-wide text-text uppercase"
                      >
                        {option.group}
                      </li>
                    )}
                    <li
                      id={optionId(option.value)}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={option.disabled || undefined}
                      title={option.disabled ? option.disabledReason : undefined}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => choose(option)}
                      onMouseEnter={() => !option.disabled && setActiveValue(option.value)}
                      className={cx(
                        'flex items-center gap-2 select-none',
                        sizeClasses[size],
                        option.disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
                        isActive && 'bg-accent-bg',
                        isSelected && !option.disabled ? 'font-medium text-accent' : 'text-text-heading',
                      )}
                    >
                      {hasIcons ? <LeadingIcon icon={option.icon} /> : hasTones ? <LeadingDot tone={option.tone} /> : null}
                      <span className="flex-1">{option.label}</span>
                      {isSelected && !option.disabled && (
                        <svg className="size-4 shrink-0 text-accent" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                          <path
                            fillRule="evenodd"
                            d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                            clipRule="evenodd"
                          />
                        </svg>
                      )}
                    </li>
                    {option.divider && <li role="separator" className="my-1 border-t border-border" />}
                  </Fragment>
                )
              })}
            </ul>
          </div>,
          document.body,
        )}
    </div>
  )
}

function LeadingDot({ tone }: { tone: SelectOptionTone | undefined }) {
  return <span aria-hidden className={cx('size-2 shrink-0 rounded-full', tone ? toneClasses[tone] : 'bg-transparent')} />
}

function LeadingIcon({ icon }: { icon: ReactNode }) {
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center text-text">
      {icon}
    </span>
  )
}
