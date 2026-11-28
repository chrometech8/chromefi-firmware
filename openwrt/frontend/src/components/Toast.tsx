import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '../design-system/cx.ts'

export const TOAST_TONES = ['info', 'success', 'warning', 'danger'] as const

export type ToastTone = (typeof TOAST_TONES)[number]

export type ToastProps = {
  message: string
  tone?: ToastTone
  onDismiss: () => void
  /** Auto-dismiss after this long. */
  durationMs?: number
  /** Plays a brief shake on appearance - for an error that needs to grab
   * attention (e.g. "Machine Offline"), not routine confirmations. */
  shake?: boolean
}

const toneClasses = {
  info: 'border-accent-border text-accent',
  success: 'border-success text-success',
  warning: 'border-[#fbbf24] text-[#fbbf24]',
  danger: 'border-danger text-danger',
} satisfies Record<ToastTone, string>

/**
 * A transient, self-dismissing confirmation, portaled to the bottom of the viewport. For a
 * message inside page content, use Alert; for a page-wide status strip, use Banner.
 */
export function Toast({ message, tone = 'success', onDismiss, durationMs = 4000, shake = false }: ToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, durationMs)
    return () => window.clearTimeout(timer)
  }, [onDismiss, durationMs, message])

  return createPortal(
    <div className="fixed inset-x-0 bottom-4 z-50 flex justify-center px-4 sm:inset-x-auto sm:right-4 sm:justify-end">
      <div
        role="status"
        aria-live="polite"
        className={cx(
          'flex items-center gap-3 rounded-lg border bg-code-bg px-4 py-3 text-left font-sans text-sm shadow-md',
          toneClasses[tone],
          shake && 'animate-toast-shake',
        )}
      >
        <span className="text-text-heading">{message}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="shrink-0 cursor-pointer text-current opacity-70 transition-opacity hover:opacity-100"
        >
          <svg className="size-[1rem]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>,
    document.body,
  )
}
