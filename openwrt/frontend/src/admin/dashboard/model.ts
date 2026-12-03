// Formatting and the period maths the owner dashboard and Revenue page
// share. Everything date-related works in the ROUTER's local time
// (DashboardData.tz_offset), not the browser's, so "today" and "7 PM"
// mean the same thing as on the vendo's own clock.

import type { DashboardData, Transaction } from '../api.ts'

const peso = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 0 })
const peso2 = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function formatPeso(n: number, cents = false) {
  return `₱${(cents ? peso2 : peso).format(n)}`
}

export function formatCount(n: number) {
  return peso.format(n)
}

export function formatBytes(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = bytes
  let i = 0
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000
    i++
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

export function formatDuration(secs: number) {
  const d = Math.floor(secs / 86400)
  const h = Math.floor((secs % 86400) / 3600)
  const m = Math.floor((secs % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return m ? `${h}h ${m}m` : `${h}h`
  return `${m}m`
}

/** "30 min", "1 hr", "5 hrs" - a voucher or package length. */
export function formatLength(secs: number) {
  const mins = Math.round(secs / 60)
  if (mins < 60) return `${mins} min`
  const hrs = mins / 60
  const txt = Number.isInteger(hrs) ? String(hrs) : hrs.toFixed(1)
  return `${txt} ${hrs === 1 ? 'hr' : 'hrs'}`
}

export function formatAgo(secs: number) {
  if (secs < 60) return 'just now'
  if (secs < 3600) return `${Math.floor(secs / 60)} min ago`
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`
  const d = Math.floor(secs / 86400)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

/** Percent change, or null when there's nothing to compare against. */
export function growth(current: number, previous: number): number | null {
  if (previous <= 0) return null
  return ((current - previous) / previous) * 100
}

/**
 * Growth only once there's enough money on either side for the percentage
 * to mean something: at 1 AM, ₱0 against yesterday's ₱5 is "-100%", which
 * reads as an alarm. Below the floor it returns 'early'.
 */
export function fairGrowth(current: number, previous: number | null, floor = 50): number | null | 'early' {
  if (previous === null) return null
  if (current < floor && previous < floor) return 'early'
  return growth(current, previous)
}

// --- router-local dates --------------------------------------------------

/** A Date whose UTC fields read as the router's local wall clock. */
export function routerClock(epoch: number, tzOffset: number) {
  return new Date((epoch + tzOffset) * 1000)
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function hourLabel(h: number) {
  const hr = h % 12 === 0 ? 12 : h % 12
  return `${hr} ${h < 12 ? 'AM' : 'PM'}`
}

/** "7–9 PM" style range for hours [start, end). */
export function hourRange(start: number, end: number) {
  const a = hourLabel(start)
  const b = hourLabel(end % 24)
  const sameHalf = start < 12 === end % 24 < 12 && end !== 24
  return sameHalf ? `${a.split(' ')[0]}–${b}` : `${a}–${b}`
}

export function timeOfDay(epoch: number, tzOffset: number) {
  const d = routerClock(epoch, tzOffset)
  const h = d.getUTCHours()
  const m = String(d.getUTCMinutes()).padStart(2, '0')
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`
}

export function dateLabel(epoch: number, tzOffset: number) {
  const d = routerClock(epoch, tzOffset)
  return `${WEEKDAY[d.getUTCDay()]}, ${MONTH[d.getUTCMonth()]} ${d.getUTCDate()}`
}

/** "7:42 PM" today, "Yesterday 7:42 PM", or "Nov 29, 7:42 PM". */
export function whenLabel(epoch: number, d: Pick<DashboardData, 'today_start' | 'tz_offset'>) {
  const t = timeOfDay(epoch, d.tz_offset)
  if (epoch >= d.today_start) return t
  if (epoch >= d.today_start - 86400) return `Yesterday ${t}`
  const c = routerClock(epoch, d.tz_offset)
  return `${MONTH[c.getUTCMonth()]} ${c.getUTCDate()}, ${t}`
}

// --- chart periods ---------------------------------------------------------

export type PeriodKey = 'today' | '7d' | '30d' | '12m'

export const PERIODS: { id: PeriodKey; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: '12m', label: '12 Months' },
]

export type Bucket = { label: string; title: string; value: number; tx: number }

export type PeriodSummary = {
  buckets: Bucket[]
  total: number
  /** Revenue of the period before, for growth; null if unknown. */
  previous: number | null
  comparedTo: string
  /** Average per day over the period (today: revenue so far). */
  avgPerDay: number
  best: { title: string; value: number } | null
  bestLabel: string
}

function dayBuckets(d: DashboardData, days: number): Bucket[] {
  const out: Bucket[] = []
  for (let i = days - 1; i >= 0; i--) {
    const start = d.today_start - i * 86400
    const c = routerClock(start, d.tz_offset)
    out.push({
      label: days <= 7 ? WEEKDAY[c.getUTCDay()] : String(c.getUTCDate()),
      title: dateLabel(start, d.tz_offset),
      value: d.daily.revenue[i] ?? 0,
      tx: (d.daily.coin_tx[i] ?? 0) + (d.daily.voucher_tx[i] ?? 0),
    })
  }
  return out
}

function sumDays(arr: number[], from: number, to: number) {
  let s = 0
  for (let i = from; i < to; i++) s += arr[i] ?? 0
  return s
}

function monthBuckets(d: DashboardData): Bucket[] {
  // Group the year of daily totals by the router's calendar month.
  const map = new Map<string, Bucket & { order: number }>()
  for (let i = d.daily.revenue.length - 1; i >= 0; i--) {
    const c = routerClock(d.today_start - i * 86400, d.tz_offset)
    const key = `${c.getUTCFullYear()}-${c.getUTCMonth()}`
    let b = map.get(key)
    if (!b) {
      b = {
        label: MONTH[c.getUTCMonth()],
        title: `${MONTH[c.getUTCMonth()]} ${c.getUTCFullYear()}`,
        value: 0,
        tx: 0,
        order: c.getUTCFullYear() * 12 + c.getUTCMonth(),
      }
      map.set(key, b)
    }
    b.value += d.daily.revenue[i] ?? 0
    b.tx += (d.daily.coin_tx[i] ?? 0) + (d.daily.voucher_tx[i] ?? 0)
  }
  return [...map.values()].sort((a, b) => a.order - b.order).slice(-12)
}

export function summarizePeriod(d: DashboardData, period: PeriodKey): PeriodSummary {
  if (period === 'today') {
    const buckets = d.hourly_today.revenue.map((value, h) => ({
      label: h % 3 === 0 ? hourLabel(h).replace(' ', '').toLowerCase() : '',
      title: hourRange(h, h + 1),
      value,
      tx: d.hourly_today.tx[h] ?? 0,
    }))
    const total = d.daily.revenue[0] ?? 0
    const best = buckets.reduce<Bucket | null>((m, b) => (b.value > 0 && (!m || b.value > m.value) ? b : m), null)
    return {
      buckets,
      total,
      previous: d.yesterday_same_time,
      comparedTo: 'yesterday at this time',
      avgPerDay: total,
      best: best && { title: best.title, value: best.value },
      bestLabel: 'Best hour',
    }
  }
  if (period === '12m') {
    const buckets = monthBuckets(d)
    const total = buckets.reduce((s, b) => s + b.value, 0)
    const best = buckets.reduce<Bucket | null>((m, b) => (b.value > 0 && (!m || b.value > m.value) ? b : m), null)
    // Only a year of days is kept, so compare the last full month with
    // the one before rather than year against year.
    const last = buckets[buckets.length - 2]
    const before = buckets[buckets.length - 3]
    const daysCovered = Math.min(d.daily.revenue.length, Math.ceil((d.now - (d.first_epoch || d.now)) / 86400) + 1)
    return {
      buckets,
      total,
      previous: last && before ? before.value : null,
      comparedTo: last ? `${last.title} vs the month before` : '',
      avgPerDay: daysCovered > 0 ? total / daysCovered : 0,
      best: best && { title: best.title, value: best.value },
      bestLabel: 'Best month',
    }
  }
  const days = period === '7d' ? 7 : 30
  const buckets = dayBuckets(d, days)
  const total = sumDays(d.daily.revenue, 0, days)
  const hasPrev = d.first_epoch > 0 && d.first_epoch <= d.today_start - (2 * days - 1) * 86400
  const best = buckets.reduce<Bucket | null>((m, b) => (b.value > 0 && (!m || b.value > m.value) ? b : m), null)
  return {
    buckets,
    total,
    previous: hasPrev ? sumDays(d.daily.revenue, days, days * 2) : null,
    comparedTo: `the ${days} days before`,
    avgPerDay: total / days,
    best: best && { title: best.title, value: best.value },
    bestLabel: 'Best day',
  }
}

/** The busiest two-hour window by revenue over the last 30 days. */
export function peakWindow(d: DashboardData) {
  const r = d.hour_of_day_30d.revenue
  let bestH = -1
  let bestV = 0
  for (let h = 0; h < 24; h++) {
    const v = (r[h] ?? 0) + (r[(h + 1) % 24] ?? 0)
    if (v > bestV) {
      bestV = v
      bestH = h
    }
  }
  return bestH < 0 ? null : { label: hourRange(bestH, bestH + 2), revenue: bestV }
}

/**
 * Revenue this calendar month so far (current, including today), plus a
 * fair comparison: the month's COMPLETED days (1st to yesterday) against
 * the same days of last month. Today is left out of that comparison, or
 * every morning would look like a drop. compare is null on the 1st, or
 * when the log doesn't reach back to last month.
 */
export function monthToDate(d: DashboardData) {
  const c = routerClock(d.now, d.tz_offset)
  const dom = c.getUTCDate()
  const prevLen = new Date(Date.UTC(c.getUTCFullYear(), c.getUTCMonth(), 0)).getUTCDate()
  const current = sumDays(d.daily.revenue, 0, dom)
  const done = dom - 1
  const span = Math.min(done, prevLen)
  // Day j of last month is (dom + prevLen - j) days ago.
  const from = dom + prevLen - span
  const to = dom + prevLen
  const reaches = span > 0 && d.first_epoch > 0 && d.first_epoch <= d.today_start - (to - 1) * 86400
  return {
    current,
    compare: reaches ? { current: sumDays(d.daily.revenue, 1, dom), previous: sumDays(d.daily.revenue, from, to) } : null,
  }
}

export function sum(arr: number[], n = arr.length) {
  return sumDays(arr, 0, n)
}

/** Price of a payment: a voucher's own price, or for vouchers made before
 * prices, the WiFi rate with the same length. */
export function voucherPrice(t: Transaction, priceForSecs: Map<number, number>) {
  if (t.source !== 'voucher') return t.pesos
  return t.price ?? priceForSecs.get(t.added_secs) ?? 0
}
