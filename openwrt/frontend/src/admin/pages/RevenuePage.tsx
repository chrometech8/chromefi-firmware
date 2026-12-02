import { Spinner, Text } from '@ds'
import { BarChart } from '../dashboard/BarChart.tsx'
import { EarningsPanel } from '../dashboard/EarningsPanel.tsx'
import { fairGrowth, formatCount, formatPeso, hourRange, monthToDate, peakWindow, summarizePeriod } from '../dashboard/model.ts'
import { Delta, Section } from '../dashboard/parts.tsx'
import { useDashboard } from '../dashboard/useDashboard.ts'

/** Labelled horizontal bars for a few named amounts (one series, so no legend). */
function ShareBars({ rows }: { rows: { label: string; value: number; note: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-medium text-text-heading">{r.label}</span>
            <span className="text-text">
              <span className="font-medium text-text-heading">{formatPeso(r.value)}</span> · {r.note}
            </span>
          </div>
          <div className="mt-1 h-2 rounded-sm bg-bg">
            <div className="h-2 rounded-sm bg-accent" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function RevenuePage() {
  const { data: d, error } = useDashboard(1)
  if (!d) return error ? <Text variant="body">Couldn’t load revenue. Check the router is reachable.</Text> : <Spinner fullPage />

  const w = summarizePeriod(d, '7d')
  const m = summarizePeriod(d, '30d')
  const mtd = monthToDate(d)
  const coin30 = m.total
  const coinTx30 = d.daily.coin_tx.slice(0, 30).reduce((a, b) => a + b, 0)
  const peak = peakWindow(d)
  const today = d.daily.revenue[0] ?? 0
  const comparisons = [
    { label: 'Today', current: today, pct: fairGrowth(today, d.yesterday_same_time), vs: 'yesterday at this time' },
    { label: 'Last 7 days', current: w.total, pct: fairGrowth(w.total, w.previous), vs: 'the 7 days before' },
    { label: 'Last 30 days', current: m.total, pct: fairGrowth(m.total, m.previous), vs: 'the 30 days before' },
    {
      label: 'This month',
      current: mtd.current,
      pct: mtd.compare ? fairGrowth(mtd.compare.current, mtd.compare.previous) : null,
      vs: 'same days last month (to yesterday)',
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <Text variant="display">Revenue</Text>

      <Section title="Earnings">
        <EarningsPanel data={d} initial="30d" />
      </Section>

      <Section title="Comparison">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {comparisons.map((c) => (
            <div key={c.label} className="rounded-md border border-border bg-bg px-3 py-2">
              <div className="text-sm text-text opacity-80">{c.label}</div>
              <div className="font-heading text-lg font-semibold text-text-heading">{formatPeso(c.current)}</div>
              <Delta pct={c.pct} label={`vs ${c.vs}`} />
            </div>
          ))}
        </div>
      </Section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Section title="By payment method (30 days)">
          <ShareBars
            rows={[
              { label: 'Coins', value: coin30, note: `${formatCount(coinTx30)} payments` },
              { label: 'Vouchers', value: d.voucher_value_30d, note: `${formatCount(d.vouchers_30d)} redeemed` },
            ]}
          />
          <p className="mt-3 text-sm text-text opacity-70">
            Voucher amounts are estimated at your current WiFi rates: the router records which voucher was used, not what the
            customer paid you for it.
          </p>
        </Section>

        <Section title="By coin denomination (30 days)">
          {d.coin_denominations_30d.length === 0 ? (
            <Text variant="caption">No coin payments in the last 30 days.</Text>
          ) : (
            <ShareBars
              rows={[...d.coin_denominations_30d]
                .sort((a, b) => a.pesos - b.pesos)
                .map((c) => ({ label: `${formatPeso(c.pesos)} coins`, value: c.revenue, note: `${formatCount(c.count)} payments` }))}
            />
          )}
        </Section>
      </div>

      <Section title="Peak earning hours (30 days)">
        <BarChart
          seriesName="Revenue by hour of day"
          format={(v) => (v >= 1000 ? `₱${(v / 1000).toFixed(1)}k` : `₱${Math.round(v)}`)}
          height={200}
          data={d.hour_of_day_30d.revenue.map((v, h) => ({
            label: h % 3 === 0 ? `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}` : '',
            title: hourRange(h, h + 1),
            value: v,
            detail: `${d.hour_of_day_30d.tx[h] ?? 0} transactions`,
          }))}
        />
        {peak && (
          <p className="mt-2 text-sm text-text">
            Your best two hours are <span className="font-medium text-text-heading">{peak.label}</span>, earning{' '}
            {formatPeso(peak.revenue)} over the last 30 days.
          </p>
        )}
      </Section>
    </div>
  )
}
