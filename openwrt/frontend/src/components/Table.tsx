import { useState, type ReactNode } from 'react'
import { cx } from '../design-system/cx.ts'
import { Button } from './Button.tsx'

const PAGE_SIZE = 10

type TableColumnBase = {
  header: string
  /** Full custom header content, e.g. a sort button. Falls back to `header`. */
  renderHeader?: () => ReactNode
  /** Keeps `header` for screen readers but hides it visually, e.g. for an actions column. */
  srOnly?: boolean
  /** Let cell content wrap instead of staying on one line. */
  wrap?: boolean
}

/**
 * A column keyed by a field of the row may omit `render` and shows that field
 * as text. Any other key (a computed or actions column) must supply `render`.
 */
export type TableColumn<T> = TableColumnBase &
  (
    | { key: Extract<keyof T, string>; render?: (row: T) => ReactNode }
    | { key: string; render: (row: T) => ReactNode }
  )

export type TableProps<T> = {
  columns: ReadonlyArray<TableColumn<T>>
  rows: ReadonlyArray<T>
  getRowKey: (row: T) => string
  emptyMessage?: string
  /** Makes each row a keyboard-operable button (Enter or Space). */
  onRowClick?: (row: T) => void
  /** Accessible name for a clickable row; without it the row is read as its cell text. */
  getRowAriaLabel?: (row: T) => string
  /** Extra classes for one row, e.g. to draw attention to a row in a bad state. */
  getRowClassName?: (row: T) => string
  /** Pins the header row while scrolling, instead of it scrolling away with the rows. */
  stickyHeader?: boolean
  /** Pins the first column while scrolling horizontally. */
  stickyFirstColumn?: boolean
  /** Width class for the sticky first column. */
  stickyFirstColumnWidth?: string
}

function cellContent<T>(column: TableColumn<T>, row: T): ReactNode {
  if (column.render) return column.render(row)
  return String(row[column.key as keyof T] ?? '')
}

export function Table<T>({
  columns,
  rows,
  getRowKey,
  emptyMessage = 'No records found.',
  onRowClick,
  getRowAriaLabel,
  getRowClassName,
  stickyHeader = false,
  stickyFirstColumn = false,
  stickyFirstColumnWidth = 'w-[16rem]',
}: TableProps<T>) {
  const [page, setPage] = useState(1)
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  // Clamped rather than stored -- if `rows` shrinks (a reload, a filter)
  // while sitting on a now out-of-range page, this snaps back to the last
  // valid one on its own instead of rendering an empty page with no way
  // back.
  const currentPage = Math.min(page, totalPages)
  const pageRows = rows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  return (
    <div className="overflow-hidden rounded-lg border border-border font-sans shadow-sm">
      {/* Phone widths: a real <table> forces either tiny unreadable text or
          a horizontal scroll that clips the first column out of view with
          no obvious affordance to scroll back -- a stacked label/value
          card per row keeps every column on screen with no scrolling. */}
      <div className="divide-y divide-border bg-code-bg sm:hidden">
        {rows.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-text">{emptyMessage}</div>
        ) : (
          pageRows.map((row) => {
            const rowOverride = getRowClassName?.(row) ?? ''
            return (
              <div
                key={getRowKey(row)}
                role={onRowClick ? 'button' : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                aria-label={getRowAriaLabel?.(row)}
                onClick={onRowClick && (() => onRowClick(row))}
                onKeyDown={
                  onRowClick &&
                  ((event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onRowClick(row)
                    }
                  })
                }
                className={cx(
                  'flex flex-col gap-2 px-4 py-3',
                  onRowClick && 'cursor-pointer outline-none focus-visible:bg-accent-bg',
                  rowOverride,
                )}
              >
                {columns.map((column) =>
                  column.srOnly ? (
                    <div key={column.key} className="mt-1 border-t border-border pt-2 text-sm text-text-heading">
                      {cellContent(column, row)}
                    </div>
                  ) : (
                    <div key={column.key} className="flex items-start justify-between gap-3">
                      <span className="shrink-0 text-xs font-medium tracking-wide text-text uppercase">{column.header}</span>
                      <span className="text-right text-sm text-text-heading">{cellContent(column, row)}</span>
                    </div>
                  ),
                )}
              </div>
            )
          })
        )}
      </div>

      <div className={cx('hidden overflow-x-auto sm:block', stickyHeader && 'max-h-[32rem] overflow-y-auto')}>
        <table className="min-w-full divide-y divide-border text-left">
          <thead className="bg-bg">
            <tr>
              {columns.map((column, columnIndex) => {
                const isStickyCorner = stickyFirstColumn && columnIndex === 0
                return (
                  <th
                    key={column.key}
                    scope="col"
                    className={cx(
                      'bg-bg px-6 py-3 text-sm font-medium tracking-wider whitespace-nowrap text-text uppercase',
                      stickyHeader && 'sticky top-0 z-20',
                      isStickyCorner && cx('sticky left-0 z-30 overflow-hidden truncate', stickyFirstColumnWidth),
                    )}
                  >
                    {column.renderHeader ? (
                      column.renderHeader()
                    ) : column.srOnly ? (
                      <span className="sr-only">{column.header}</span>
                    ) : (
                      column.header
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-border bg-code-bg">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-6 py-8 text-center text-sm text-text">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              pageRows.map((row) => {
                const rowOverride = getRowClassName?.(row) ?? ''
                const stickyCellBg = rowOverride || 'bg-code-bg group-hover:bg-bg'
                return (
                  <tr
                    key={getRowKey(row)}
                    role={onRowClick ? 'button' : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    aria-label={getRowAriaLabel?.(row)}
                    onClick={onRowClick && (() => onRowClick(row))}
                    onKeyDown={
                      onRowClick &&
                      ((event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          onRowClick(row)
                        }
                      })
                    }
                    className={cx(
                      'group transition-colors hover:bg-bg',
                      onRowClick && 'cursor-pointer outline-none focus-visible:bg-accent-bg',
                      rowOverride,
                    )}
                  >
                    {columns.map((column, columnIndex) => (
                      <td
                        key={column.key}
                        className={cx(
                          'px-6 py-4 text-sm text-text-heading',
                          column.wrap ? 'whitespace-normal' : 'whitespace-nowrap',
                          stickyFirstColumn &&
                            columnIndex === 0 &&
                            cx('sticky left-0 z-10 overflow-hidden truncate', stickyFirstColumnWidth, stickyCellBg),
                        )}
                      >
                        {cellContent(column, row)}
                      </td>
                    ))}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {rows.length > PAGE_SIZE && (
        <div className="flex items-center justify-between gap-3 border-t border-border bg-bg px-4 py-3">
          <span className="text-sm text-text">
            Page {currentPage} of {totalPages}
          </span>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" disabled={currentPage <= 1} onPress={() => setPage(currentPage - 1)}>
              Previous
            </Button>
            <Button variant="secondary" size="sm" disabled={currentPage >= totalPages} onPress={() => setPage(currentPage + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
