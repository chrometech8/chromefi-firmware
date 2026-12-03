import { createContext, type ReactNode, type RefObject, useContext, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '../design-system/cx.ts'
import { useRefusalAnimation } from '../design-system/useRefusalAnimation.ts'

export const MODAL_SIZES = ['sm', 'md', 'lg', 'xl', '2xl', '3xl', 'full'] as const
export const MODAL_PADDINGS = ['md', 'none'] as const

export type ModalSize = (typeof MODAL_SIZES)[number]
export type ModalPadding = (typeof MODAL_PADDINGS)[number]

/** The three exits `Modal` itself owns. A Cancel button is the parent's, never ours. */
export type ModalCloseSource = 'backdrop' | 'escape' | 'x'

export type ModalProps = {
  open: boolean
  /** Close now, unconditionally. A submit path calls this directly. */
  onClose: () => void
  /**
   * When provided, the three Modal-owned exits call this instead of `onClose` and Modal never
   * closes itself: the parent decides and calls `onClose`. Omitted, all three call `onClose`.
   */
  onRequestClose?: (source: ModalCloseSource) => void
  title: string
  children: ReactNode
  footer?: ReactNode
  size?: ModalSize
  /** Body padding. `none` is for edge-to-edge content. */
  padding?: ModalPadding
  /** Replaces the default `<h2>{title}</h2>`; `title` still supplies the accessible name. */
  header?: ReactNode
  /** Below `sm:`, the dialog fills the viewport instead of floating as a centered card. */
  mobileFullScreen?: boolean
  /**
   * Politely announced inside the dialog. The caller decides when (e.g. only on the first refused
   * backdrop click, so backdrop-mashing doesn't spam the screen-reader queue).
   */
  srAnnouncement?: string
  /**
   * How many close attempts the parent has refused this open session. Every increment replays the
   * refusal animation, so a refused click reads as "heard you, declining" rather than a frozen app.
   * A count, not a boolean: repeat refusals must each replay.
   */
  refusalCount?: number
  /** Focus this element on open instead of the first focusable element (the header's close button). */
  initialFocusRef?: RefObject<HTMLElement | null>
}

// Every open Modal listens for keydown on `document`, so one Escape would otherwise close a
// nested dialog and the one behind it. This module-level stack orders the open instances so
// only the topmost acts. Every Modal portals to document.body, so overlays are DOM siblings
// regardless of React nesting; `parent` is threaded through context instead, which still
// reflects the React tree across the portal boundary. `overlay` is a getter so a stale node
// is never compared.
type OpenDialog = { overlay: () => HTMLElement | null; parent: OpenDialog | null }

const openDialogStack: OpenDialog[] = []
const ParentDialogContext = createContext<OpenDialog | null>(null)

function isDescendantOf(entry: OpenDialog, ancestor: OpenDialog): boolean {
  for (let p = entry.parent; p; p = p.parent) {
    if (p === ancestor) return true
  }
  return false
}

// Registration order alone is not enough: React runs child effects before parent effects, so a
// nested Modal opening alongside its ancestor registers first. The parent chain settles nesting;
// registration order breaks ties between unrelated siblings (last opened wins).
function isTopmostDialog(self: OpenDialog): boolean {
  const selfIdx = openDialogStack.indexOf(self)
  if (selfIdx === -1) return false
  return !openDialogStack.some((other, otherIdx) => {
    if (otherIdx === selfIdx) return false
    if (isDescendantOf(other, self)) return true
    if (isDescendantOf(self, other)) return false
    return otherIdx > selfIdx
  })
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    const computed = window.getComputedStyle(el)
    return computed.display !== 'none' && computed.visibility !== 'hidden'
  })
}

const sizeClasses = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  '2xl': 'max-w-6xl',
  '3xl': 'max-w-7xl',
  full: 'max-w-none',
} satisfies Record<ModalSize, string>

const paddingClasses = {
  md: 'flex flex-col gap-4 px-6 py-4',
  none: 'p-0',
} satisfies Record<ModalPadding, string>

/**
 * The dialog's chrome: how it sits in the viewport. `size="full"` is edge-to-edge at every
 * breakpoint; `mobileFullScreen` is edge-to-edge only below `sm:`.
 */
function shapeClasses(mobileFullScreen: boolean, size: ModalSize) {
  if (size === 'full') {
    return { overlay: 'p-0', dialog: 'h-dvh rounded-none' }
  }
  if (!mobileFullScreen) {
    return { overlay: 'p-4', dialog: 'max-h-[calc(100dvh-2rem)] rounded-lg' }
  }
  return {
    overlay: 'p-0 sm:p-4',
    dialog: 'h-dvh rounded-none sm:h-auto sm:max-h-[calc(100dvh-2rem)] sm:rounded-lg',
  }
}

export function Modal({
  open,
  onClose,
  onRequestClose,
  title,
  children,
  footer,
  size = 'md',
  padding = 'md',
  header,
  mobileFullScreen = false,
  srAnnouncement = '',
  refusalCount = 0,
  initialFocusRef,
}: ModalProps) {
  const titleId = useId()
  const overlayRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previouslyFocusedRef = useRef<HTMLElement | null>(null)
  const parentEntry = useContext(ParentDialogContext)
  // Created once at mount (not in the effect) because a nested Modal opened in the same commit
  // reads this entry via context during its own render, before this component's effects run.
  const [entry] = useState<OpenDialog>(() => ({ overlay: () => overlayRef.current, parent: parentEntry }))

  const requestClose = (source: ModalCloseSource) => {
    if (onRequestClose) onRequestClose(source)
    else onClose()
  }

  useRefusalAnimation(dialogRef, refusalCount)

  // Stack registration plus initial focus and focus restore. Not keyed on the callbacks, so an
  // unstable callback identity can't re-steal focus on every re-render. `initialFocusRef` is a
  // ref object (stable from useRef); its .current is read imperatively.
  useEffect(() => {
    if (!open) return
    openDialogStack.push(entry)
    previouslyFocusedRef.current = document.activeElement as HTMLElement | null

    const container = dialogRef.current
    if (container) {
      const target = initialFocusRef?.current ?? getFocusableElements(container)[0] ?? container
      target.focus()
    }

    return () => {
      const idx = openDialogStack.indexOf(entry)
      if (idx !== -1) openDialogStack.splice(idx, 1)
      const previous = previouslyFocusedRef.current
      if (previous && document.contains(previous)) previous.focus()
    }
  }, [open, entry, initialFocusRef])

  // Focus trap and Escape, both only for the topmost open dialog.
  useEffect(() => {
    if (!open) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        const container = dialogRef.current
        if (!container || !isTopmostDialog(entry)) return
        const focusable = getFocusableElements(container)
        if (focusable.length === 0) {
          e.preventDefault()
          container.focus()
          return
        }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const active = document.activeElement
        if (e.shiftKey) {
          if (active === first || !container.contains(active)) {
            e.preventDefault()
            last.focus()
          }
        } else if (active === last || !container.contains(active)) {
          e.preventDefault()
          first.focus()
        }
        return
      }
      if (e.key !== 'Escape' || !isTopmostDialog(entry)) return
      if (onRequestClose) onRequestClose('escape')
      else onClose()
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [open, onClose, onRequestClose, entry])

  if (!open) return null

  const shape = shapeClasses(mobileFullScreen, size)

  // Portaled to document.body so no ancestor's stacking context can trap the overlay below
  // unrelated page chrome.
  return createPortal(
    <div
      ref={overlayRef}
      className={cx('fixed inset-0 z-40 flex items-center justify-center bg-[rgb(0_0_0/0.5)]', shape.overlay)}
      onClick={() => requestClose('backdrop')}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={header ? undefined : titleId}
        aria-label={header ? title : undefined}
        tabIndex={-1}
        className={cx(
          'relative z-50 flex w-full flex-col overflow-hidden bg-bg text-left font-sans shadow-md focus:outline-none',
          sizeClasses[size],
          shape.dialog,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-6 py-4">
          {header ?? (
            <h2 id={titleId} className="m-0 text-lg font-semibold text-text-heading">
              {title}
            </h2>
          )}
          {/* A native title, not <Tooltip>: the tooltip library (Radix +
              floating-ui, ~80 KB) would otherwise ship to the customer portal
              just for this one hint. */}
          <button
            type="button"
            onClick={() => requestClose('x')}
            aria-label="Close modal"
            title="Close"
            className={cx(
              'flex size-[2.75rem] shrink-0 cursor-pointer items-center justify-center rounded-full text-text transition-colors sm:size-[2.25rem]',
              'hover:bg-code-bg hover:text-text-heading focus:outline-none focus-visible:ring-2 focus-visible:ring-accent',
            )}
          >
            <svg className="size-[1.25rem]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Mounted for the dialog's whole life and left empty when there's nothing to say: assistive
            tech announces changes to an existing live region, not a region mounted with its text. */}
        <div role="status" aria-live="polite" className="sr-only">
          {srAnnouncement}
        </div>

        <div className={cx('min-h-0 flex-1 overflow-y-auto text-md text-text', paddingClasses[padding])}>
          <ParentDialogContext.Provider value={entry}>{children}</ParentDialogContext.Provider>
        </div>

        {footer && (
          <div className="flex shrink-0 items-center justify-end gap-3 border-t border-border bg-code-bg px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
