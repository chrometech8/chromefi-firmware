import { useState } from 'react'
import { Tabs } from '@ds'
import type { DashboardData } from '../api.ts'
import { BarChart } from './BarChart.tsx'
import { PERIODS, fairGrowth, formatPeso, peakWindow, summarizePeriod, type PeriodKey } from './model.ts'
import { Delta, Metric } from './parts.tsx'

const axisPeso = (v: number) => (v >= 1000 ? `₱${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `₱${Math.round(v)}`)

/** Revenue chart with period tabs and the numbers that explain it. */
export function EarningsPanel({ data, initial = '7d' }: { data: DashboardData; initial?: PeriodKey }) {
  const [period, setPeriod] = useState<PeriodKey>(initial)
  const s = summarizePeriod(data, period)
  const peak = peakWindow(data)
  const currentHour = Math.floor((data.now - data.today_start) / 3600)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs items={PERIODS} active={period} onChange={setPeriod} label="Earnings period" size="sm" />
        <div className="text-right">
          <div className="font-heading text-xl font-semibold text-text-heading">{formatPeso(s.total)}</div>
          <div className="text-sm text-text opacity-70">coin revenue, {PERIODS.find((p) => p.id === period)?.label.toLowerCase()}</div>
        </div>
      </div>

      <BarChart
        seriesName="Coin revenue"
        format={axisPeso}
        highlightIndex={period === 'today' ? currentHour : s.buckets.length - 1}
        data={s.buckets.map((b) => ({
          label: b.label,
          title: b.title,
          value: b.value,
          detail: `${b.tx} ${b.tx === 1 ? 'payment' : 'payments'}`,
        }))}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric
          label={period === 'today' ? 'Revenue so far' : 'Average per day'}
          value={formatPeso(s.avgPerDay)}
        />
        <Metric label={s.bestLabel} value={s.best ? formatPeso(s.best.value) : '-'} hint={s.best?.title} />
        <Metric label="Peak hours (30 days)" value={peak ? peak.label : '-'} hint="The two hours that earn the most, over the last 30 days" />
        <div className="rounded-md border border-border bg-bg px-3 py-2">
          <div className="text-sm text-text opacity-80">Growth</div>
          <div className="mt-1">
            <Delta pct={fairGrowth(s.total, s.previous)} label={`vs ${s.comparedTo}`} />
          </div>
        </div>
      </div>
      {s.best && (
        <div className="-mt-2 text-sm text-text opacity-70">
          {s.bestLabel}: {s.best.title}
        </div>
      )}
    </div>
  )
}
