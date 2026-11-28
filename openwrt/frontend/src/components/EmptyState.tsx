import type { ReactNode } from 'react'

export type EmptyStateProps = {
  title: string
  description?: string
  /** Replaces the default clipboard glyph. Size it to fit a 28px box. */
  icon?: ReactNode
  /** Usually a `Button`. */
  action?: ReactNode
}

function DefaultIcon() {
  return (
    <svg className="size-[1.75rem] text-text" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.5}
        d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
      />
    </svg>
  )
}

export function EmptyState({ title, description, icon, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-8 text-center font-sans">
      <div className="mb-4 flex size-[3.5rem] items-center justify-center rounded-full bg-code-bg">
        {icon ?? <DefaultIcon />}
      </div>
      <h3 className="mb-1 text-md font-semibold text-text-heading">{title}</h3>
      {description && <p className="mb-6 max-w-[20rem] text-sm text-text">{description}</p>}
      {action}
    </div>
  )
}
