import { Spinner, Text } from '@ds'
import type { Transaction } from '../api.ts'
import { BarChart } from '../dashboard/BarChart.tsx'
import { EarningsPanel } from '../dashboard/EarningsPanel.tsx'
import {
  dateLabel,
  formatBytes,
  formatCount,
  formatDuration,
  formatLength,
  formatPeso,
  fairGrowth,
  hourRange,
  monthToDate,
  peakWindow,
  sum,
  timeOfDay,
  voucherPrice,
  whenLabel,
} from '../dashboard/model.ts'
import {
  Delta,
  KpiCard,
  Metric,
  Section,
  ToneIcon,
  buildAlerts,
  healthItems,
  machineOnline,
  type Navigate,
} from '../dashboard/parts.tsx'
import { useDashboard } from '../dashboard/useDashboard.ts'

const kpiIcon = (d: string) => (
  <svg className="size-[20px]" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
    <path d={d} />
  </svg>
)

const ICONS = {
  trend: kpiIcon('M3 17l6-6 4 4 8-8M15 7h6v6'),
  users: kpiIcon('M16 19v-1a4 4 0 00-4-4H6a4 4 0 00-4 4v1M9 10a3 3 0 100-6 3 3 0 000 6zM22 19v-1a4 4 0 00-3-3.87M16 4.13a4 4 0 010 7.75'),
  wallet: kpiIcon('M3 7h15a3 3 0 013 3v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7zm0 0l12-3v3m1 6.5h2'),
  ticket: kpiIcon('M4 8a2 2 0 012-2h12a2 2 0 012 2 2 2 0 000 8 2 2 0 01-2 2H6a2 2 0 01-2-2 2 2 0 000-8zM14 7v10'),
  coin: kpiIcon('M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v10M14.5 9.5h-3.75a1.75 1.75 0 000 3.5h2.5a1.75 1.75 0 010 3.5H9.5'),
  router: kpiIcon('M3 14h18v5H3zM7 16.5h.01M11 16.5h.01M8 10a5.5 5.5 0 018 0M5.5 7.5a9 9 0 0113 0'),
}

function TxRow({ t, price, clock }: { t: Transaction; price: number; clock: { today_start: number; tz_offset: number } }) {
  const coin = t.source === 'coin'
  return (
    <li className="flex items-center gap-3 border-b border-border py-2 last:border-b-0">
      <span className="flex size-[36px] shrink-0 items-center justify-center rounded-lg bg-accent-bg text-accent" aria-hidden>
        {coin ? ICONS.coin : ICONS.ticket}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-medium text-text-heading">{price > 0 ? formatPeso(price) : formatLength(t.added_secs)}</span>
          <span className="shrink-0 text-sm text-text opacity-80">{whenLabel(t.epoch, clock)}</span>
        </div>
        <div className="flex items-baseline justify-between gap-2 text-sm text-text">
          <span className="truncate">
            {coin ? 'Coin' : 'Voucher'} · #{String(t.id).padStart(6, '0')}
          </span>
          <span className="shrink-0">{coin ? 'Paid' : 'Redeemed'}</span>
        </div>
      </div>
    </li>
  )
}

export function DashboardPage({ onNavigate }: { onNavigate: Navigate }) {
  const { data: d, transactions, priceForSecs, error, updatedAt } = useDashboard(10)

  if (!d) {
    return error ? (
      <Text variant="body">Couldn’t load the dashboard. Check the router is reachable, then refresh.</Text>
    ) : (
      <Spinner fullPage />
    )
  }

  const online = machineOnline(d)
  const peakToday = Math.max(d.peak_today, d.active_now)
  const mtd = monthToDate(d)
  const stock = d.voucher_stock.reduce((s, v) => s + v.count, 0)
  const alerts = buildAlerts(d)
  const peak = peakWindow(d)
  const coinTx30 = sum(d.daily.coin_tx, 30)
  const rev30 = sum(d.daily.revenue, 30)
  const currentHour = Math.floor((d.now - d.today_start) / 3600)
  const hasActivity = d.hourly_today.peak_users.some((v) => v > 0) || d.hourly_today.tx.some((v) => v > 0)
  const busiestHour =d.hourly_today.peak_users.reduce((best, v, h, a) => (v > a[best] ? h : best), 0)
  const bestRevHour = d.hourly_today.revenue.reduce((best, v, h, a) => (v > a[best] ? h : best), 0)

  // Stock grouped by sale price; lengths with no matching rate listed by length.
  const byPrice = new Map<string, number>()
  for (const v of d.voucher_stock) {
    const key = v.price > 0 ? formatPeso(v.price) : formatLength(v.seconds)
    byPrice.set(key, (byPrice.get(key) ?? 0) + v.count)
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="display">Dashboard</Text>
        <div className="flex items-center gap-2 text-sm text-text">
          <ToneIcon tone={online ? 'good' : 'critical'} />
          <span className="font-medium text-text-heading">{online ? 'Online' : 'Needs attention'}</span>
          {updatedAt && <span className="opacity-70">· Updated {timeOfDay(Math.floor(updatedAt / 1000), d.tz_offset)}</span>}
          {error && <span className="text-danger">· Connection lost, retrying</span>}
        </div>
      </div>

      {/* Level 1: business */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5">
        <KpiCard
          label="Today's revenue"
          icon={ICONS.trend}
          value={formatPeso(d.daily.revenue[0] ?? 0)}
          sub={`${formatCount(d.daily.coin_tx[0] ?? 0)} coin payments`}
          foot={<Delta pct={fairGrowth(d.daily.revenue[0] ?? 0, d.yesterday_same_time)} label="vs yesterday" />}
          onPress={() => onNavigate('revenue')}
        />
        <KpiCard
          label="Active sessions"
          icon={ICONS.users}
          value={formatCount(d.active_now)}
          sub="Currently connected"
          foot={<span className="text-sm text-text">Peak today: {peakToday}</span>}
          onPress={() => onNavigate('sessions')}
        />
        <KpiCard
          label="Total revenue"
          icon={ICONS.wallet}
          value={formatPeso(d.total_revenue)}
          sub={d.first_epoch ? `Since ${dateLabel(d.first_epoch, d.tz_offset)}` : 'No payments yet'}
          foot={<Delta pct={mtd.compare ? fairGrowth(mtd.compare.current, mtd.compare.previous) : null} label="this month" />}
          onPress={() => onNavigate('revenue')}
        />
        <KpiCard
          label="Vouchers used"
          icon={ICONS.ticket}
          value={formatCount(d.daily.voucher_tx[0] ?? 0)}
          sub="Today"
          foot={<span className="text-sm text-text">≈ {formatPeso(d.daily.voucher_value[0] ?? 0)} at your rates</span>}
          onPress={() => onNavigate('vouchers')}
        />
        <KpiCard
          label="Machine status"
          icon={ICONS.router}
          value={
            <span className="inline-flex items-center gap-2">
              <ToneIcon tone={online ? 'good' : 'critical'} className="size-[20px]" />
              {online ? 'ONLINE' : 'ATTENTION'}
            </span>
          }
          valueClassName={online ? 'text-success' : 'text-danger'}
          sub={`Up ${formatDuration(d.health.uptime_secs)}`}
          foot={<span className="text-sm text-text">Last restart {whenLabel(d.now - d.health.uptime_secs, d)}</span>}
          onPress={() => onNavigate('system')}
        />
      </div>

      <button
        type="button"
        onClick={() => onNavigate('vouchers')}
        className="flex cursor-pointer flex-wrap items-center gap-x-8 gap-y-3 rounded-lg border border-border bg-code-bg p-4 text-left transition-colors hover:border-accent-border"
      >
        <div>
          <div className="text-sm font-medium tracking-wide text-text uppercase">Available vouchers</div>
          <div className="font-heading text-[26px] leading-tight font-semibold text-text-heading">{stock}</div>
          <div className="text-sm text-text">Ready to sell</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {[...byPrice.entries()].map(([label, count]) => (
            <span key={label} className="rounded-md border border-border bg-bg px-3 py-[6px] text-sm">
              <span className="text-text">{label}</span> <span className="ml-1 font-semibold text-text-heading">{count}</span>
            </span>
          ))}
          {stock === 0 && <span className="text-sm text-[#fbbf24]">None left. Generate more under Vouchers.</span>}
        </div>
      </button>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Section title="Earnings" className="xl:col-span-2" action="Revenue details" onAction={() => onNavigate('revenue')}>
          <EarningsPanel data={d} />
        </Section>
        <Section title="Recent transactions" action="See all" onAction={() => onNavigate('transactions')}>
          {transactions.length === 0 ? (
            <Text variant="caption">No transactions yet.</Text>
          ) : (
            <ul>
              {transactions.slice(0, 8).map((t) => (
                <TxRow key={t.id} t={t} price={voucherPrice(t, priceForSecs)} clock={d} />
              ))}
            </ul>
          )}
        </Section>
      </div>

      {/* Level 2: operations */}
      <Section title="Machine performance">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Metric label="Revenue / day" value={formatPeso(rev30 / 30)} hint="Average over the last 30 days" />
          <Metric label="Sessions / day" value={formatCount(Math.round(sum(d.daily.sessions, 30) / 30))} hint="Average over the last 30 days" />
          <Metric label="Avg payment" value={coinTx30 ? formatPeso(rev30 / coinTx30, true) : '-'} hint="Coin revenue ÷ coin payments, last 30 days" />
          <Metric label="Avg session" value={d.avg_session_secs ? formatDuration(d.avg_session_secs) : '-'} hint="Last 30 days, estimated from payments" />
          <Metric label="Peak users today" value={peakToday} />
          <Metric label="Up since restart" value={formatDuration(d.health.uptime_secs)} />
        </div>
      </Section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Section title="Customer activity today">
          {!hasActivity ? (
            <div className="flex h-[180px] items-center justify-center rounded-md border border-dashed border-border text-sm text-text">
              No customers yet today. This fills in hour by hour.
            </div>
          ) : (
          <BarChart
            seriesName="Devices online"
            format={(v) => String(Math.round(v))}
            highlightIndex={currentHour}
            height={180}
            data={d.hourly_today.peak_users.map((v, h) => ({
              label: h % 3 === 0 ? `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}` : '',
              title: hourRange(h, h + 1),
              value: v,
              detail: `${d.hourly_today.tx[h] ?? 0} payments · ${formatPeso(d.hourly_today.revenue[h] ?? 0)}`,
            }))}
          />
          )}
          <div className="mt-3 grid grid-cols-3 gap-3">
            <Metric label="Busiest hour" value={hasActivity ? hourRange(busiestHour, busiestHour + 1) : '-'} />
            <Metric label="Peak users" value={peakToday} />
            <Metric
              label="Best earning hour"
              value={(d.hourly_today.revenue[bestRevHour] ?? 0) > 0 ? formatPeso(d.hourly_today.revenue[bestRevHour]) : '-'}
              hint={hourRange(bestRevHour, bestRevHour + 1)}
            />
          </div>
        </Section>

        <Section title="Machine health" action="Technical details" onAction={() => onNavigate('system')}>
          <ul className="flex flex-col">
            {healthItems(d).map((item) => (
              <li key={item.label} className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-b-0">
                <span className="flex items-center gap-2 text-text-heading">
                  <ToneIcon tone={item.tone} />
                  {item.label}
                </span>
                <span className="text-sm text-text">{item.status}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 grid grid-cols-3 gap-3">
            <Metric label="CPU load" value={d.health.cpu_load} />
            <Metric label="Memory" value={`${d.health.mem_used_pct}%`} />
            <Metric label="Storage" value={`${d.health.flash_used_pct}%`} />
          </div>
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Section title="Alerts" className="xl:col-span-2">
          {alerts.length === 0 ? (
            <div className="flex items-center gap-2 text-text-heading">
              <ToneIcon tone="good" />
              All systems normal
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {alerts.map((a) => (
                <li key={a.title} className="flex items-start gap-3">
                  <ToneIcon tone={a.tone} className="mt-[2px] size-[20px]" />
                  <div>
                    <div className="font-medium text-text-heading">{a.title}</div>
                    <div className="text-sm text-text">{a.detail}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Data usage" action="Details" onAction={() => onNavigate('data-usage')}>
          <div className="grid grid-cols-2 gap-3">
            <Metric label="↓ Download" value={formatBytes(d.data.wan_rx_bytes)} />
            <Metric label="↑ Upload" value={formatBytes(d.data.wan_tx_bytes)} />
            <Metric label="Total" value={formatBytes(d.data.wan_rx_bytes + d.data.wan_tx_bytes)} />
            <Metric label="Busiest hours" value={peak ? peak.label : '-'} hint="Highest-earning two hours over 30 days" />
          </div>
          <div className="mt-2 text-sm text-text opacity-70">Since the router started {formatDuration(d.health.uptime_secs)} ago.</div>
        </Section>
      </div>
    </div>
  )
}
