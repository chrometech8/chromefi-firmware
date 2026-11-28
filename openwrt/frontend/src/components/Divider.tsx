export type DividerProps = {
  /** Centered text between two rules, e.g. "or". */
  label?: string
}

export function Divider({ label }: DividerProps) {
  if (!label) return <hr className="w-full border-0 border-t border-border" />

  return (
    <div role="separator" aria-label={label} className="flex w-full items-center gap-3 font-sans">
      <span aria-hidden className="flex-1 border-t border-border" />
      <span aria-hidden className="text-[12px] font-medium tracking-wider text-text uppercase">
        {label}
      </span>
      <span aria-hidden className="flex-1 border-t border-border" />
    </div>
  )
}
