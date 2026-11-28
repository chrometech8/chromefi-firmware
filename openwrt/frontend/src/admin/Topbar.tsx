export type TopbarProps = {
  title: string
  onMenuToggle: () => void
}

export function Topbar({ title, onMenuToggle }: TopbarProps) {
  return (
    <header className="flex h-[56px] shrink-0 items-center gap-3 border-b border-border bg-bg px-4 sm:px-6 lg:hidden">
      <button
        type="button"
        onClick={onMenuToggle}
        aria-label="Open navigation"
        className="flex size-[32px] shrink-0 cursor-pointer items-center justify-center rounded-md text-text hover:bg-code-bg"
      >
        <svg className="size-[20px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>
      <span className="font-heading text-md font-medium text-text-heading">{title}</span>
    </header>
  )
}
