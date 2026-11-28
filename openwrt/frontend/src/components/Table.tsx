import type { ReactNode } from 'react'
import { cx } from '../design-system/cx.ts'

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
  return (
    <div className="overflow-hidden rounded-lg border border-border font-sans shadow-sm">
      <div className={cx('overflow-x-auto', stickyHeader && 'max-h-[32rem] overflow-y-auto')}>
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
              rows.map((row) => {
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
    </div>
  )
}
