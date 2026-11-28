import { useEffect, useState } from 'react'
import { Tooltip } from './Tooltip.tsx'

export type CopyButtonProps = {
  /** Called at click time, so the copied text can be computed lazily (e.g. the current URL). */
  getValue: () => string
  /** Accessible name and tooltip text before copying. */
  label?: string
}

type CopyStatus = 'idle' | 'copied' | 'failed'

const statusText = {
  copied: 'Copied!',
  failed: 'Copy failed',
} satisfies Record<Exclude<CopyStatus, 'idle'>, string>

const RESET_AFTER_MS = 2000

export function CopyButton({ getValue, label = 'Copy' }: CopyButtonProps) {
  const [status, setStatus] = useState<CopyStatus>('idle')

  useEffect(() => {
    if (status === 'idle') return
    const timer = setTimeout(() => setStatus('idle'), RESET_AFTER_MS)
    return () => clearTimeout(timer)
  }, [status])

  const handleCopy = () => {
    navigator.clipboard.writeText(getValue()).then(
      () => setStatus('copied'),
      () => setStatus('failed'),
    )
  }

  const text = status === 'idle' ? label : statusText[status]

  return (
    <Tooltip content={text}>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={text}
        className="inline-flex cursor-pointer items-center rounded-sm text-text transition-colors hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
      >
        {status === 'copied' ? (
          <svg aria-hidden className="size-[20px]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        ) : (
          <svg aria-hidden className="size-[20px]" fill="none" viewBox="-4 -4 24 24">
            <path
              fill="currentColor"
              fillRule="evenodd"
              clipRule="evenodd"
              d="M8.22 2.22a3.932 3.932 0 1 1 5.56 5.56l-2.25 2.25-1.06-1.06 2.25-2.25a2.432 2.432 0 0 0-3.44-3.44L7.03 5.53 5.97 4.47zm3.06 3.56-5.5 5.5-1.06-1.06 5.5-5.5zM2.22 8.22l2.25-2.25 1.06 1.06-2.25 2.25a2.432 2.432 0 0 0 3.44 3.44l2.25-2.25 1.06 1.06-2.25 2.25a3.932 3.932 0 1 1-5.56-5.56"
            />
          </svg>
        )}
      </button>
    </Tooltip>
  )
}
