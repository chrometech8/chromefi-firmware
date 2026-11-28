import { cx } from '../design-system/cx.ts'
import { Button } from './Button.tsx'

export type PaginationProps = {
  /** Total number of records across all pages. */
  total: number
  /** 1-based. */
  page: number
  perPage: number
  onPageChange: (page: number) => void
}

const GAP = 'gap'

/**
 * Every page when there are few; otherwise the first, the last, and the
 * current page's neighbours, with a gap marker wherever pages are skipped.
 */
function visiblePages(page: number, totalPages: number): Array<number | typeof GAP> {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1)
  const kept = [...new Set([1, page - 1, page, page + 1, totalPages])]
    .filter((p) => p >= 1 && p <= totalPages)
    .sort((a, b) => a - b)
  return kept.flatMap((p, i) => (i > 0 && p - kept[i - 1] > 1 ? [GAP, p] : [p]))
}

export function Pagination({ total, page, perPage, onPageChange }: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / perPage))
  const from = total === 0 ? 0 : (page - 1) * perPage + 1
  const to = Math.min(page * perPage, total)

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-col items-center justify-between gap-3 px-4 py-4 font-sans sm:flex-row"
    >
      <p className="text-sm text-text">
        Showing <span className="font-medium text-text-heading">{from}</span>–
        <span className="font-medium text-text-heading">{to}</span> of{' '}
        <span className="font-medium text-text-heading">{total}</span>
      </p>
      <div className="flex items-center gap-1">
        <Button variant="secondary" size="sm" disabled={page <= 1} onPress={() => onPageChange(page - 1)}>
          Previous
        </Button>
        {visiblePages(page, totalPages).map((p, i) =>
          p === GAP ? (
            <span key={`gap-${i}`} aria-hidden className="px-1 text-sm text-text">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange(p)}
              aria-current={p === page ? 'page' : undefined}
              aria-label={`Page ${p}`}
              className={cx(
                'inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-sm transition-colors',
                p === page ? 'bg-accent font-medium text-bg' : 'text-text hover:bg-code-bg',
              )}
            >
              {p}
            </button>
          ),
        )}
        <Button variant="secondary" size="sm" disabled={page >= totalPages} onPress={() => onPageChange(page + 1)}>
          Next
        </Button>
      </div>
    </nav>
  )
}
