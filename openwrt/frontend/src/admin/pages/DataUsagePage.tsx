import { useEffect, useState } from 'react'
import { Button, Spinner, Table, Tabs, Text, TextField, type TableColumn } from '@ds'
import { ApiError } from '../../api.ts'
import { getDataUsage, saveDataPlan, type DataUsage, type DeviceUsage } from '../api.ts'
import { BarChart } from '../dashboard/BarChart.tsx'
import {
  MONTH,
  PERIODS,
  dateLabel,
  formatAgo,
  formatBytes,
  formatPeso,
  hourLabel,
  hourRange,
  routerClock,
  type PeriodKey,
} from '../dashboard/model.ts'
import { Metric, Section, ToneIcon, type Tone } from '../dashboard/parts.tsx'

type Bucket = { label: string; title: string; rx: number; tx: number }

/** Chart buckets for a period: hours today, days, or calendar months. */
function bucketsFor(d: DataUsage, period: PeriodKey): Bucket[] {
  if (period === 'today')
    return d.hourly_today.rx.map((rx, h) => ({
      label: h % 3 === 0 ? hourLabel(h).replace(' ', '').toLowerCase() : '',
      title: hourRange(h, h + 1),
      rx,
      tx: d.hourly_today.tx[h] ?? 0,
    }))
  if (period === '12m') {
    const map = new Map<number, Bucket>()
    for (let i = d.daily.rx.length - 1; i >= 0; i--) {
      const c = routerClock(d.today_start - i * 86400, d.tz_offset)
      const order = c.getUTCFullYear() * 12 + c.getUTCMonth()
      const b = map.get(order) ?? { label: MONTH[c.getUTCMonth()], title: `${MONTH[c.getUTCMonth()]} ${c.getUTCFullYear()}`, rx: 0, tx: 0 }
      b.rx += d.daily.rx[i] ?? 0
      b.tx += d.daily.tx[i] ?? 0
      map.set(order, b)
    }
    return [...map.entries()].sort(([a], [b]) => a - b).map(([, b]) => b).slice(-12)
  }
  const days = period === '7d' ? 7 : 30
  const out: Bucket[] = []
  for (let i = days - 1; i >= 0; i--) {
    const start = d.today_start - i * 86400
    const c = routerClock(start, d.tz_offset)
    out.push({
      // Every 5th day on the 30-day chart, so labels don't collide on phones.
      label: days <= 7 ? dateLabel(start, d.tz_offset).slice(0, 3) : i % 5 === 0 ? String(c.getUTCDate()) : '',
      title: dateLabel(start, d.tz_offset),
      rx: d.daily.rx[i] ?? 0,
      tx: d.daily.tx[i] ?? 0,
    })
  }
  return out
}

const sumRange = (a: number[], from: number, to: number) => a.slice(from, to).reduce((s, v) => s + v, 0)
const mbpsOf = (bytes: number, secs: number) => (bytes * 8) / secs / 1e6
const axisBytes = (v: number) => (v === 0 ? '0' : formatBytes(v).replace(' ', ''))

/** Whole days recorded within the last `days` (so averages aren't diluted by days before recording began). */
function daysRecorded(d: DataUsage, days: number) {
  if (!d.recording_since) return 0
  return Math.max(1, Math.min(days, Math.ceil((d.today_start + 86400 - d.recording_since) / 86400)))
}

function PlanCheck({ d, onSaved }: { d: DataUsage; onSaved: (d: DataUsage) => void }) {
  const [mbps, setMbps] = useState(d.plan.mbps ? String(d.plan.mbps) : '')
  const [cap, setCap] = useState(d.plan.cap_gb ? String(d.plan.cap_gb) : '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>()

  async function save() {
    const m = mbps.trim() ? Number(mbps) : 0
    const c = cap.trim() ? Number(cap) : 0
    if (!Number.isInteger(m) || m < 0 || m > 10000) return setMsg({ ok: false, text: 'Plan speed must be 0 to 10000 Mbps.' })
    if (!Number.isInteger(c) || c < 0 || c > 100000) return setMsg({ ok: false, text: 'Monthly limit must be 0 to 100000 GB.' })
    setBusy(true)
    try {
      onSaved(await saveDataPlan(m, c))
      setMsg({ ok: true, text: 'Saved.' })
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'Save failed.' })
    } finally {
      setBusy(false)
    }
  }

  // Speed: the busiest single hour, averaged over that hour.
  const peakMbps = mbpsOf(d.peak_hour_30d.bytes, 3600)
  const share = d.plan.mbps ? peakMbps / d.plan.mbps : null
  const speed: { tone: Tone; text: string } | null =
    share === null
      ? null
      : share < 0.5
        ? { tone: 'good', text: 'Plenty of room. Your plan handles your busiest hour easily.' }
        : share < 0.8
          ? { tone: 'warning', text: 'Getting busy. Customers may notice slowdowns at peak times.' }
          : { tone: 'critical', text: 'At its limit. A faster plan would likely mean happier customers and longer sessions.' }

  // Monthly limit: this calendar month so far, and where it's heading.
  const c = routerClock(d.now, d.tz_offset)
  const dayOfMonth = c.getUTCDate()
  const daysInMonth = new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth() + 1, 0)).getUTCDate()
  const monthBytes = sumRange(d.daily.rx, 0, dayOfMonth) + sumRange(d.daily.tx, 0, dayOfMonth)
  const elapsedDays = dayOfMonth - 1 + (d.now - d.today_start) / 86400
  const projected = elapsedDays > 0 ? (monthBytes / elapsedDays) * daysInMonth : 0
  const capBytes = d.plan.cap_gb * 1e9

  return (
    <Section title="Is your internet plan big enough?">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <TextField label="Plan speed (Mbps)" value={mbps} onChange={(v) => setMbps(v.replace(/\D/g, ''))} placeholder="e.g. 50" />
          <TextField
            label="Monthly data limit (GB)"
            value={cap}
            onChange={(v) => setCap(v.replace(/\D/g, ''))}
            placeholder="Unlimited"
          />
          <Button variant="secondary" onPress={save} loading={busy}>
            Save plan
          </Button>
        </div>
        {msg && <span className={'text-sm ' + (msg.ok ? 'text-success' : 'text-danger')}>{msg.text}</span>}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-md border border-border bg-bg px-3 py-2">
            <div className="text-sm text-text opacity-80">Busiest hour (last 30 days)</div>
            <div className="font-heading text-lg font-semibold text-text-heading">
              {d.peak_hour_30d.bytes ? `${peakMbps.toFixed(1)} Mbps average` : '-'}
            </div>
            {d.peak_hour_30d.at > 0 && (
              <div className="text-sm text-text">
                {dateLabel(d.peak_hour_30d.at, d.tz_offset)}, {hourRange(Math.floor(((d.peak_hour_30d.at + d.tz_offset) % 86400) / 3600), Math.floor(((d.peak_hour_30d.at + d.tz_offset) % 86400) / 3600) + 1)} ·{' '}
                {formatBytes(d.peak_hour_30d.bytes)}
              </div>
            )}
            {speed ? (
              <p className="mt-2 flex items-start gap-2 text-sm text-text">
                <ToneIcon tone={speed.tone} className="mt-[2px] size-4 flex-none" />
                <span>
                  <span className="font-medium text-text-heading">{Math.round((share ?? 0) * 100)}% of your {d.plan.mbps} Mbps plan.</span>{' '}
                  {speed.text}
                </span>
              </p>
            ) : (
              <p className="mt-2 text-sm text-text">Enter your plan speed to see how close you get to it.</p>
            )}
            <p className="mt-1 text-sm text-text opacity-70">An hour’s average: short bursts within it go higher.</p>
          </div>

          <div className="rounded-md border border-border bg-bg px-3 py-2">
            <div className="text-sm text-text opacity-80">This month so far</div>
            <div className="font-heading text-lg font-semibold text-text-heading">{formatBytes(monthBytes)}</div>
            <div className="text-sm text-text">On track for about {formatBytes(projected)} by the end of the month.</div>
            {capBytes > 0 ? (
              <>
                <div className="mt-2 h-2 rounded-sm bg-border" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((monthBytes / capBytes) * 100)} aria-label="Monthly limit used">
                  <div
                    className={'h-2 rounded-sm ' + (projected > capBytes ? 'bg-danger' : 'bg-accent')}
                    style={{ width: `${Math.min(100, (monthBytes / capBytes) * 100)}%` }}
                  />
                </div>
                <p className="mt-2 flex items-start gap-2 text-sm text-text">
                  <ToneIcon tone={projected > capBytes ? 'critical' : projected > capBytes * 0.8 ? 'warning' : 'good'} className="mt-[2px] size-4 flex-none" />
                  <span>
                    {Math.round((monthBytes / capBytes) * 100)}% of your {d.plan.cap_gb} GB limit.{' '}
                    {projected > capBytes ? 'At this rate you’ll run out before the month ends.' : 'You should stay within it.'}
                  </span>
                </p>
              </>
            ) : (
              <p className="mt-2 text-sm text-text">No monthly limit entered. If your plan has one, add it to track it.</p>
            )}
          </div>
        </div>
      </div>
    </Section>
  )
}

const DEVICE_PERIODS = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
] as const
type DevicePeriod = (typeof DEVICE_PERIODS)[number]['id']

export function DataUsagePage() {
  const [d, setD] = useState<DataUsage | null>(null)
  const [error, setError] = useState(false)
  const [period, setPeriod] = useState<PeriodKey>('30d')
  const [devPeriod, setDevPeriod] = useState<DevicePeriod>('30d')

  useEffect(() => {
    const load = () =>
      getDataUsage()
        .then((r) => {
          setD(r)
          setError(false)
        })
        .catch(() => setError(true))
    load()
    // The recorder adds a reading every 5 minutes.
    const t = setInterval(load, 60_000)
    return () => clearInterval(t)
  }, [])

  if (!d) return error ? <Text variant="body">Couldn’t load data usage. Check the router is reachable.</Text> : <Spinner fullPage />

  const buckets = bucketsFor(d, period)
  const rx = buckets.reduce((s, b) => s + b.rx, 0)
  const tx = buckets.reduce((s, b) => s + b.tx, 0)
  const span = period === 'today' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : 366
  const recorded = daysRecorded(d, span)
  const avgPerDay = recorded ? (rx + tx) / recorded : 0
  const prev =
    period === '7d' || period === '30d'
      ? sumRange(d.daily.rx, span, span * 2) + sumRange(d.daily.tx, span, span * 2)
      : period === 'today'
        ? (d.daily.rx[1] ?? 0) + (d.daily.tx[1] ?? 0)
        : 0
  const canCompare = (period === '7d' || period === '30d') && d.recording_since > 0 && d.recording_since <= d.today_start - (2 * span - 1) * 86400
  const busiest = buckets.reduce<Bucket | null>((m, b) => (b.rx + b.tx > 0 && (!m || b.rx + b.tx > m.rx + m.tx) ? b : m), null)
  const currentHour = Math.floor((d.now - d.today_start) / 3600)

  // Hour of day, averaged per day over the last 30 days.
  const hodDays = daysRecorded(d, 30) || 1
  const hod = d.hour_of_day_30d.rx.map((v, h) => (v + (d.hour_of_day_30d.tx[h] ?? 0)) / hodDays)
  let peakH = -1
  for (let h = 0; h < 24; h++) if (hod[h] > 0 && (peakH < 0 || hod[h] + hod[(h + 1) % 24] > hod[peakH] + hod[(peakH + 1) % 24])) peakH = h

  const stale = d.sampled_at === 0 || d.now - d.sampled_at > 15 * 60
  const devs = d.devices[devPeriod]
  // Share of every device's traffic, not just the top 50 listed.
  const devTotal = devs.total || devs.top.reduce((s, x) => s + x.down + x.up, 0)

  const columns: TableColumn<DeviceUsage & { rank: number }>[] = [
    { key: 'rank', header: '#', render: (r) => r.rank },
    { key: 'mac', header: 'Device (MAC)', render: (r) => <span className="font-mono">{r.mac}</span> },
    { key: 'down', header: 'Download', render: (r) => formatBytes(r.down) },
    { key: 'up', header: 'Upload', render: (r) => formatBytes(r.up) },
    {
      key: 'share',
      header: 'Share',
      render: (r) => {
        const pct = devTotal ? ((r.down + r.up) / devTotal) * 100 : 0
        return (
          <div className="flex min-w-[120px] items-center gap-2">
            <div className="h-2 flex-1 rounded-sm bg-border">
              <div className="h-2 rounded-sm bg-accent" style={{ width: `${pct}%` }} />
            </div>
            <span className="w-[40px] text-right text-sm">{pct < 1 ? '<1' : Math.round(pct)}%</span>
          </div>
        )
      },
    },
    { key: 'paid', header: 'Paid (coins)', render: (r) => (r.paid ? formatPeso(r.paid) : '-') },
    {
      key: 'per',
      header: 'Data per ₱',
      render: (r) => (r.paid ? formatBytes((r.down + r.up) / r.paid) : '-'),
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-[760px] flex-col gap-1">
        <Text variant="display">Data Usage</Text>
        <Text variant="caption" muted>
          How much internet your customers use, measured at the router’s internet (WAN) port. Use it to check your plan is big
          enough and to spot the devices that use the most.
        </Text>
      </div>

      {stale && (
        <div className="flex items-start gap-2 rounded-md border border-border bg-bg px-3 py-2 text-sm text-text">
          <ToneIcon tone="warning" className="mt-[2px] size-4 flex-none" />
          <span>
            {d.sampled_at
              ? `The usage recorder last ran ${formatAgo(d.now - d.sampled_at)}. Usage since then isn’t being counted. Restarting the router usually fixes this.`
              : 'The usage recorder hasn’t run yet. It starts within 5 minutes of the router starting up.'}
          </span>
        </div>
      )}
      {d.recording_since > 0 && d.recording_since > d.today_start - 29 * 86400 && (
        <p className="text-sm text-text">
          Recording since {dateLabel(d.recording_since, d.tz_offset)}. Earlier usage wasn’t recorded, so longer periods only cover the
          days since then.
        </p>
      )}

      <Section title="Usage">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs items={PERIODS} active={period} onChange={setPeriod} label="Usage period" size="sm" />
            <div className="text-right">
              <div className="font-heading text-xl font-semibold text-text-heading">{formatBytes(rx + tx)}</div>
              <div className="text-sm text-text opacity-70">downloaded and uploaded</div>
            </div>
          </div>
          <BarChart
            seriesName="Data used"
            format={axisBytes}
            highlightIndex={period === 'today' ? currentHour : buckets.length - 1}
            data={buckets.map((b) => ({
              label: b.label,
              title: b.title,
              value: b.rx + b.tx,
              detail: `↓ ${formatBytes(b.rx)} · ↑ ${formatBytes(b.tx)}`,
            }))}
          />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Metric label="Downloaded" value={formatBytes(rx)} />
            <Metric label="Uploaded" value={formatBytes(tx)} />
            <Metric label={period === 'today' ? 'So far today' : 'Average per day'} value={formatBytes(period === 'today' ? rx + tx : avgPerDay)} />
            <Metric
              label={period === 'today' ? 'Busiest hour' : period === '12m' ? 'Busiest month' : 'Busiest day'}
              value={busiest ? formatBytes(busiest.rx + busiest.tx) : '-'}
              hint={busiest?.title}
            />
          </div>
          <div className="text-sm text-text opacity-80">
            {busiest && <>Busiest: {busiest.title}. </>}
            {period === 'today'
              ? prev > 0 && <>Yesterday’s total was {formatBytes(prev)}.</>
              : canCompare && (
                  <>
                    {rx + tx >= prev ? 'Up' : 'Down'} {prev ? Math.abs(Math.round(((rx + tx - prev) / prev) * 100)) : 0}% on the {span} days before (
                    {formatBytes(prev)}).
                  </>
                )}
          </div>
        </div>
      </Section>

      <PlanCheck d={d} onSaved={setD} />

      <Section title="Busiest hours (average day, last 30 days)">
        <BarChart
          seriesName="Data used by hour of day"
          format={axisBytes}
          height={200}
          data={hod.map((v, h) => ({
            label: h % 3 === 0 ? `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}` : '',
            title: hourRange(h, h + 1),
            value: v,
            detail: `${mbpsOf(v, 3600).toFixed(1)} Mbps average`,
          }))}
        />
        {peakH >= 0 && (
          <p className="mt-2 text-sm text-text">
            Usage peaks at <span className="font-medium text-text-heading">{hourRange(peakH, peakH + 2)}</span>. That’s when slow
            internet is most noticed, and when a speed upgrade helps most.
          </p>
        )}
      </Section>

      <Section title="Top devices">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <Tabs items={DEVICE_PERIODS} active={devPeriod} onChange={setDevPeriod} label="Device period" size="sm" />
          <span className="text-sm text-text">
            {devs.count} {devs.count === 1 ? 'device' : 'devices'} used data
            {devs.count > devs.top.length ? `, top ${devs.top.length} shown` : ''}
          </span>
        </div>
        <Table
          columns={columns}
          rows={devs.top.map((r, i) => ({ ...r, rank: i + 1 }))}
          getRowKey={(r) => r.mac}
          emptyMessage="No device usage recorded for this period yet."
        />
        <p className="mt-2 text-sm text-text opacity-70">
          Counted only while a device has internet access through the portal. Device detail is kept for 31 days; totals above go back
          a year.
        </p>
      </Section>
    </div>
  )
}
