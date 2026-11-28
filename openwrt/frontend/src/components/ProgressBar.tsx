export const PROGRESS_BAR_TONES = ['accent', 'success', 'danger'] as const

export type ProgressBarTone = (typeof PROGRESS_BAR_TONES)[number]

export type ProgressBarSegment = {
  value: number
  tone: ProgressBarTone
}

export type ProgressBarProps = {
  /** Filled left to right; whatever `total` leaves over shows as empty track. */
  segments: ReadonlyArray<ProgressBarSegment>
  total: number
  /** Shown beside the bar, e.g. "3 / 8". The bar fills its container's width. */
  label?: string
}

const toneClasses = {
  accent: 'fill-accent',
  success: 'fill-success',
  danger: 'fill-danger',
} satisfies Record<ProgressBarTone, string>

const percent = (value: number, total: number) => (total <= 0 ? 0 : Math.min(100, Math.max(0, (value / total) * 100)))

/**
 * Segment widths are SVG geometry attributes rather than CSS, so a runtime
 * percentage needs neither an inline style nor a generated class.
 */
export function ProgressBar({ segments, total, label }: ProgressBarProps) {
  const offsets = segments.reduce<number[]>((acc, s) => [...acc, acc[acc.length - 1] + percent(s.value, total)], [0])

  return (
    <div className="flex w-full items-center gap-2 font-sans">
      <svg className="h-[6px] min-w-0 flex-1 overflow-hidden rounded-full bg-code-bg" aria-hidden>
        {segments.map((segment, i) => (
          <rect
            key={i}
            x={`${offsets[i]}%`}
            width={`${Math.min(percent(segment.value, total), 100 - offsets[i])}%`}
            height="100%"
            className={toneClasses[segment.tone]}
          />
        ))}
      </svg>
      {label && <span className="shrink-0 text-sm font-semibold text-text tabular-nums">{label}</span>}
    </div>
  )
}
