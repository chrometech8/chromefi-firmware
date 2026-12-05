import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { DashboardData } from '../api.ts'
import { timeOfDay } from './model.ts'
import { ToneIcon } from './parts.tsx'

/** Router memory and flash sizes come in KB (1024 bytes): "84.2 MB", "1.3 GB". */
function formatKb(kb: number) {
  if (kb < 1024) return `${Math.round(kb)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
  return `${(mb / 1024).toFixed(1)} GB`
}

type Level = 'normal' | 'high' | 'critical'

function level(pct: number, highAt: number, criticalAt: number): Level {
  return pct >= criticalAt ? 'critical' : pct >= highAt ? 'high' : 'normal'
}

// A meter's fill carries severity; its track is a lighter step of the same hue.
const LEVEL_STYLE: Record<Level, { fill: string; track: string }> = {
  normal: { fill: 'var(--color-accent)', track: 'var(--color-accent-bg)' },
  high: { fill: '#fbbf24', track: 'rgba(251, 191, 36, 0.15)' },
  critical: { fill: 'var(--color-danger)', track: 'var(--color-danger-bg)' },
}

function Meter({
  label,
  pct,
  detail,
  highAt,
  criticalAt,
}: {
  label: string
  pct: number | null
  detail: string
  highAt: number
  criticalAt: number
}) {
  const value = pct === null ? null : Math.max(0, Math.min(100, pct))
  const lvl = value === null ? 'normal' : level(value, highAt, criticalAt)
  const style = LEVEL_STYLE[lvl]
  return (
    <li className="border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium text-text-heading">{label}</span>
        <span className="flex items-center gap-2">
          {lvl !== 'normal' && (
            <span className="flex items-center gap-1 text-sm text-text">
              <ToneIcon tone={lvl === 'critical' ? 'critical' : 'warning'} />
              {lvl === 'critical' ? 'Very high' : 'High'}
            </span>
          )}
          <span className="font-heading text-lg font-semibold text-text-heading tabular-nums">
            {value === null ? '-' : `${value}%`}
          </span>
        </span>
      </div>
      <div
        className="mt-2 h-[8px] overflow-hidden rounded-full"
        style={{ background: style.track }}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value ?? undefined}
        aria-valuetext={value === null ? 'Measuring' : `${value}%`}
      >
        {value !== null && value > 0 && (
          <div className="h-full rounded-full" style={{ width: `${Math.max(value, 2)}%`, background: style.fill }} />
        )}
      </div>
      <div className="mt-1 text-sm text-text">{detail}</div>
    </li>
  )
}

const SERIES = [
  { key: 1, name: 'CPU', color: 'var(--color-accent)', swatch: 'bg-accent' },
  { key: 2, name: 'Memory', color: 'var(--color-series-2)', swatch: 'bg-series-2' },
] as const

const WINDOW_SECS = 3600
// A missing minute or two is a cron hiccup; a longer gap (a reboot) breaks the line.
const GAP_SECS = 150
const AXIS_W = 40
const RIGHT_W = 64
const TOP = 10
const LABEL_H = 22

type Point = [number, number, number]

/**
 * CPU and memory % over the last hour, one point a minute, on a fixed
 * 0-100% axis. Plain SVG like BarChart: 2px lines, an end dot with a
 * surface ring and a direct label per series, a crosshair that snaps to the
 * nearest minute with one tooltip listing both values (also by keyboard),
 * and a screen-reader table.
 */
function PerfChart({ points, now, tzOffset, height = 200 }: { points: Point[]; now: number; tzOffset: number; height?: number }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [hover, setHover] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const start = now - WINDOW_SECS
  const pts = points.filter((p) => p[0] >= start && p[0] <= now + 60)
  const plotW = width - AXIS_W - RIGHT_W
  const plotH = height - TOP - LABEL_H
  const x = (ts: number) => AXIS_W + ((Math.min(ts, now) - start) / WINDOW_SECS) * plotW
  const y = (pct: number) => TOP + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH

  // One wrapper for both states, so the ResizeObserver keeps measuring it
  // when the first points arrive.
  if (pts.length < 2) {
    return (
      <div ref={wrapRef} className="relative w-full">
        <div className="flex items-center justify-center rounded-md border border-dashed border-border px-4 text-center text-sm text-text" style={{ height }}>
          Collecting data. The graph adds a point every minute and shows the last hour.
        </div>
      </div>
    )
  }

  const path = (i: 1 | 2) =>
    pts
      .map((p, n) => `${n === 0 || p[0] - pts[n - 1][0] > GAP_SECS ? 'M' : 'L'}${x(p[0]).toFixed(1)},${y(p[i]).toFixed(1)}`)
      .join('')

  const last = pts[pts.length - 1]
  // Direct labels at the line ends, pushed apart when the values are close.
  let ly1 = y(last[1])
  let ly2 = y(last[2])
  if (Math.abs(ly1 - ly2) < 14) {
    const mid = (ly1 + ly2) / 2
    const up = ly1 <= ly2 ? -7 : 7
    ly1 = mid + up
    ly2 = mid - up
  }
  const labelY = [0, ly1, ly2]

  const nearest = (px: number) => {
    let best = 0
    for (let n = 1; n < pts.length; n++) {
      if (Math.abs(x(pts[n][0]) - px) < Math.abs(x(pts[best][0]) - px)) best = n
    }
    return best
  }
  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.ownerSVGElement?.getBoundingClientRect()
    if (box) setHover(nearest(e.clientX - box.left))
  }
  const onKey = (e: KeyboardEvent<SVGRectElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const cur = hover ?? pts.length - 1
    setHover(Math.max(0, Math.min(pts.length - 1, cur + (e.key === 'ArrowLeft' ? -1 : 1))))
  }

  const hp = hover !== null ? pts[hover] : null
  const tipX = hp ? x(hp[0]) : 0

  return (
    <div ref={wrapRef} className="relative w-full">
      <svg width={width} height={height} role="img" aria-label="CPU and memory use over the last hour" className="block">
        {[0, 50, 100].map((t) => (
          <g key={t}>
            <line x1={AXIS_W} x2={AXIS_W + plotW} y1={y(t)} y2={y(t)} stroke="var(--color-border)" strokeWidth={1} />
            <text x={AXIS_W - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--color-text)" opacity={0.7}>
              {t}%
            </text>
          </g>
        ))}
        {(
          [
            [start, 'start', '1 hr ago'],
            [start + WINDOW_SECS / 2, 'middle', '30 min ago'],
            [now, 'end', 'Now'],
          ] as const
        ).map(([ts, anchor, text]) => (
          <text key={text} x={x(ts)} y={height - 6} textAnchor={anchor} fontSize={11} fill="var(--color-text)" opacity={0.7}>
            {text}
          </text>
        ))}

        {SERIES.map((s) => (
          <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}

        {hp && <line x1={tipX} x2={tipX} y1={TOP} y2={TOP + plotH} stroke="var(--color-text)" strokeOpacity={0.5} strokeWidth={1} />}

        {SERIES.map((s) => {
          const p = hp ?? last
          return <circle key={s.key} cx={x(p[0])} cy={y(p[s.key])} r={4} fill={s.color} stroke="var(--color-code-bg)" strokeWidth={2} />
        })}

        {SERIES.map((s) => (
          <text key={s.key} x={x(last[0]) + 10} y={labelY[s.key]} dy="0.32em" fontSize={12} fill="var(--color-text-heading)">
            {s.name}
          </text>
        ))}

        <rect
          x={AXIS_W}
          y={TOP}
          width={plotW}
          height={plotH}
          fill="transparent"
          tabIndex={0}
          aria-label="Move through the minutes with the left and right arrow keys"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
          style={{ outline: 'none', touchAction: 'pan-y' }}
        />
      </svg>

      {hp && (
        <div
          className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border border-border bg-code-bg px-3 py-2 text-sm shadow-md"
          style={{ left: Math.min(Math.max(tipX, 70), width - 70) }}
        >
          <div className="text-text">{timeOfDay(hp[0], tzOffset)}</div>
          {SERIES.map((s) => (
            <div key={s.key} className="flex items-center gap-2">
              <span className={`size-[8px] rounded-full ${s.swatch}`} aria-hidden />
              <span className="font-semibold text-text-heading tabular-nums">{hp[s.key]}%</span>
              <span className="text-text">{s.name}</span>
            </div>
          ))}
        </div>
      )}

      <table className="sr-only">
        <caption>CPU and memory use, last hour</caption>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">CPU</th>
            <th scope="col">Memory</th>
          </tr>
        </thead>
        <tbody>
          {pts.map((p) => (
            <tr key={p[0]}>
              <th scope="row">{timeOfDay(p[0], tzOffset)}</th>
              <td>{p[1]}%</td>
              <td>{p[2]}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Live CPU / memory / storage meters beside the last hour of CPU and memory. */
export function PerformancePanel({ data: d }: { data: DashboardData }) {
  const h = d.health
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <ul className="flex flex-col">
        <Meter label="CPU" pct={h.cpu_pct} highAt={80} criticalAt={95} detail={h.cpu_pct === null ? 'Measuring…' : `Load average ${h.cpu_load}`} />
        <Meter
          label="Memory"
          pct={h.mem_used_pct}
          highAt={85}
          criticalAt={95}
          detail={h.mem_total_kb ? `${formatKb(h.mem_used_kb)} of ${formatKb(h.mem_total_kb)} used` : ''}
        />
        <Meter
          label="Storage"
          pct={h.flash_used_pct}
          highAt={80}
          criticalAt={95}
          detail={h.flash_total_kb ? `${formatKb(h.flash_used_kb)} of ${formatKb(h.flash_total_kb)} used` : ''}
        />
      </ul>
      <div className="min-w-0 lg:col-span-2">
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text">
          {SERIES.map((s) => (
            <span key={s.key} className="flex items-center gap-2">
              <span className={`h-[3px] w-[14px] rounded-full ${s.swatch}`} aria-hidden />
              {s.name}
            </span>
          ))}
          <span className="opacity-70">Last hour, every minute</span>
        </div>
        <PerfChart points={d.perf_history ?? []} now={d.now} tzOffset={d.tz_offset} />
      </div>
    </div>
  )
}
