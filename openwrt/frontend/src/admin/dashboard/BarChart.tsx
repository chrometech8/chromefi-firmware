import { useLayoutEffect, useRef, useState } from 'react'

export type BarDatum = {
  /** Axis label; '' to skip a tick (e.g. every third hour). */
  label: string
  /** Full name for the tooltip and the screen-reader table. */
  title: string
  value: number
  /** Optional second tooltip line, e.g. "12 transactions". */
  detail?: string
}

type BarChartProps = {
  data: BarDatum[]
  /** Formats a value for the axis and tooltip. */
  format: (v: number) => string
  /** Names the series for screen readers, e.g. "Revenue". */
  seriesName: string
  height?: number
  /** Marks one bar as current (today, this hour) with a stronger fill. */
  highlightIndex?: number
}

const AXIS_W = 44
const LABEL_H = 22
const TOP = 10

/** Rounded-up "nice" axis maximum, so gridlines land on round numbers. */
function niceMax(v: number) {
  if (v <= 0) return 1
  const mag = 10 ** Math.floor(Math.log10(v))
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * mag >= v) return step * mag
  }
  return 10 * mag
}

/**
 * Single-series bar chart in plain SVG. Bars are the accent colour with
 * 4px rounded data-ends anchored to the baseline and a 2px gap between
 * them; gridlines and axis text stay recessive; each bar has a hover /
 * focus tooltip with a hit area the full column height.
 */
export function BarChart({ data, format, seriesName, height = 220, highlightIndex }: BarChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [hover, setHover] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(200, entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const max = niceMax(Math.max(0, ...data.map((d) => d.value)))
  const plotW = width - AXIS_W
  const plotH = height - LABEL_H - TOP
  const slot = plotW / Math.max(1, data.length)
  const barW = Math.max(2, Math.min(36, slot - 2))
  const ticks = [0, max / 2, max]
  const y = (v: number) => TOP + plotH - (v / max) * plotH

  const hovered = hover !== null ? data[hover] : null
  const tipX = hover !== null ? AXIS_W + slot * hover + slot / 2 : 0

  return (
    <div ref={wrapRef} className="relative w-full">
      <svg width={width} height={height} role="img" aria-label={`${seriesName} chart`} className="block">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={AXIS_W} x2={width} y1={y(t)} y2={y(t)} stroke="var(--color-border)" strokeWidth={1} />
            <text x={AXIS_W - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--color-text)" opacity={0.7}>
              {format(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = AXIS_W + slot * i + (slot - barW) / 2
          const h = d.value > 0 ? Math.max(2, (d.value / max) * plotH) : 0
          const top = TOP + plotH - h
          const r = Math.min(4, barW / 2, h)
          const strong = hover === i || highlightIndex === i
          return (
            <g key={i}>
              {h > 0 && (
                <path
                  d={`M${x},${TOP + plotH}V${top + r}Q${x},${top} ${x + r},${top}H${x + barW - r}Q${x + barW},${top} ${x + barW},${top + r}V${TOP + plotH}Z`}
                  fill="var(--color-accent)"
                  opacity={hover === null ? (highlightIndex === undefined || strong ? 1 : 0.75) : strong ? 1 : 0.45}
                />
              )}
              {d.label && (
                <text x={x + barW / 2} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--color-text)" opacity={0.7}>
                  {d.label}
                </text>
              )}
              <rect
                x={AXIS_W + slot * i}
                y={TOP}
                width={slot}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                aria-label={`${d.title}: ${format(d.value)}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                style={{ outline: 'none' }}
              />
            </g>
          )
        })}
      </svg>
      {hovered && (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border border-border bg-code-bg px-3 py-2 text-sm shadow-md"
          style={{ left: Math.min(Math.max(tipX, 70), width - 70) }}
        >
          <div className="text-text">{hovered.title}</div>
          <div className="font-medium text-text-heading">{format(hovered.value)}</div>
          {hovered.detail && <div className="text-text">{hovered.detail}</div>}
        </div>
      )}
      <table className="sr-only">
        <caption>{seriesName}</caption>
        <tbody>
          {data.map((d, i) => (
            <tr key={i}>
              <th scope="row">{d.title}</th>
              <td>{format(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
