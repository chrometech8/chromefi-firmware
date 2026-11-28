import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '../design-system/cx.ts'
import { type ComputeFloatingPosition, type FloatingPlacement, useFloatingPanel } from '../design-system/useFloatingPanel.ts'

export const POPOVER_ALIGNS = ['start', 'end'] as const
export const POPOVER_PADDINGS = ['md', 'none'] as const

export type PopoverAlign = (typeof POPOVER_ALIGNS)[number]
export type PopoverPadding = (typeof POPOVER_PADDINGS)[number]

/** Spread onto the `<button>` that opens the popover. */
export type PopoverTriggerProps = {
  ref: RefObject<HTMLButtonElement | null>
  onClick: () => void
  onKeyDown: (event: KeyboardEvent) => void
  'aria-expanded': boolean
  'aria-haspopup': 'dialog'
  'aria-controls': string | undefined
}

export type PopoverProps = {
  /** Renders the trigger. Spread `props` onto a `<button>`; `open` is there to style it while open. */
  trigger: (props: PopoverTriggerProps, open: boolean) => ReactNode
  /** Renders the panel's contents. `close` dismisses the panel. */
  children: (close: () => void) => ReactNode
  /** Accessible name for the panel, which is a non-modal dialog. */
  label: string
  /** Which trigger edge the panel lines up with. The panel flips above the trigger on its own when there's no room below. */
  align?: PopoverAlign
  /** Panel padding. `none` is for edge-to-edge content such as a menu list. */
  padding?: PopoverPadding
}

// Mirror useFloatingPanel's own gap and viewport margin, so `end` sits exactly like the default `start`.
const ANCHOR_GAP = 4
const VIEWPORT_MARGIN = 8

const alignEnd: ComputeFloatingPosition = (anchorRect, panelRect, placement) => {
  const rightmost = window.innerWidth - VIEWPORT_MARGIN - panelRect.width
  const left = Math.max(VIEWPORT_MARGIN, Math.min(anchorRect.right - panelRect.width, rightmost))
  const top =
    placement === 'bottom'
      ? anchorRect.bottom + ANCHOR_GAP
      : Math.max(VIEWPORT_MARGIN, anchorRect.top - panelRect.height - ANCHOR_GAP)
  return { top, left }
}

// `undefined` is the hook's default, which aligns the panel's left edge with the trigger's.
const alignPositions = {
  start: undefined,
  end: alignEnd,
} satisfies Record<PopoverAlign, ComputeFloatingPosition | undefined>

const paddingClasses = {
  md: 'p-4',
  none: 'p-0',
} satisfies Record<PopoverPadding, string>

// Grows out of the edge nearest the trigger.
const placementClasses = {
  bottom: 'origin-top',
  top: 'origin-bottom',
} satisfies Record<FloatingPlacement, string>

/**
 * A trigger plus a floating panel, portaled to document.body so no ancestor's overflow clips it.
 * Closes on outside press, Escape (which returns focus to the trigger), or `close()`. Opening
 * moves focus into the panel so Escape and Tab work from there.
 */
export function Popover({ trigger, children, label, align = 'start', padding = 'md' }: PopoverProps) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const { panelRef, placement } = useFloatingPanel(open, triggerRef, alignPositions[align])
  const panelId = useId()

  const close = () => setOpen(false)

  useEffect(() => {
    if (!open) return
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-floating-panel]')) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [open, panelRef])

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => panelRef.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [open, panelRef])

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return
    event.stopPropagation()
    setOpen(false)
    triggerRef.current?.focus()
  }

  const triggerProps: PopoverTriggerProps = {
    ref: triggerRef,
    onClick: () => setOpen((prev) => !prev),
    onKeyDown: handleKeyDown,
    'aria-expanded': open,
    'aria-haspopup': 'dialog',
    'aria-controls': open ? panelId : undefined,
  }

  return (
    <>
      {trigger(triggerProps, open)}
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label={label}
            tabIndex={-1}
            onKeyDown={handleKeyDown}
            data-floating-panel=""
            className={cx(
              'z-50 max-w-[calc(100vw-1rem)] rounded-md border border-border bg-bg text-left font-sans text-md text-text shadow-md outline-none',
              'transition-[opacity,scale] duration-150 starting:scale-95 starting:opacity-0',
              paddingClasses[padding],
              placementClasses[placement],
            )}
          >
            {children(close)}
          </div>,
          document.body,
        )}
    </>
  )
}
