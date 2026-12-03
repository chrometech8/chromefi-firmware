// Building blocks of the portal landing page (PortalApp lays them out):
// the connection card, action tiles, WiFi packages list and promo carousel.
// Only real data is shown: speeds come from an on-demand speed test the
// customer runs (speedtest.ts), prices from the admin's rates and campaigns.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Theme } from '../themes.ts'
import { promoImageUrl, type PortalPromo, type PortalRate } from './api.ts'
import { runSpeedTest, type SpeedProgress, type SpeedResult } from './speedtest.ts'
import { ArrowDownIcon, ArrowUpIcon, ChevronIcon, ClockIcon, GaugeIcon, GiftIcon, PauseIcon, WifiIcon, WifiOffIcon } from './icons.tsx'

/** "22:00" -> "10:00 PM". */
export function clock12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** 30 -> "30 Minutes", 60 -> "1 Hour", 90 -> "1 Hr 30 Min", 1440 -> "1 Day". */
export function packageLength(minutes: number) {
  if (minutes < 60) return `${minutes} Minute${minutes === 1 ? '' : 's'}`
  if (minutes % 1440 === 0) return `${minutes / 1440} Day${minutes === 1440 ? '' : 's'}`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!m) return `${h} Hour${h === 1 ? '' : 's'}`
  return `${h} Hr ${m} Min`
}

function hms(secs: number) {
  const s = Math.max(0, Math.floor(secs))
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`
}

export const cardClass =
  'w-full rounded-[20px] border border-sky-900/60 bg-[#0c1830]/85 shadow-[0_8px_30px_rgba(0,0,0,0.35)] backdrop-blur-sm'

// --- connection card ----------------------------------------------------------

export function ConnectionCard({
  connected,
  paused,
  displaySecs,
  pausedSecs,
  sessionPesos,
  mbps,
  ip,
  mac,
  theme,
}: {
  connected: boolean
  paused: boolean
  displaySecs: number
  pausedSecs: number
  sessionPesos: number
  mbps: number
  ip: string
  mac: string
  theme: Theme
}) {
  const tone = connected ? '#34d399' : paused ? '#fbbf24' : '#fb7185'
  const title = connected ? 'Connected' : paused ? 'Paused' : 'Not connected'
  const subtitle = connected
    ? [sessionPesos ? `₱${sessionPesos} package` : null, mbps ? `up to ${mbps} Mbps` : null].filter(Boolean).join(' · ') || 'You’re online'
    : paused
      ? 'Your time is saved. Resume within 30 days.'
      : 'Insert coins or use a voucher to get online'

  return (
    <div className={cardClass + ' p-4'} style={{ borderColor: `${tone}55` }}>
      <div className="flex items-center gap-3">
        <div
          className="relative flex size-[48px] flex-none items-center justify-center rounded-[14px]"
          style={{ background: `${tone}22`, color: tone }}
        >
          {connected && <span aria-hidden className="animate-portal-pulse-ring absolute inset-0 rounded-[14px]" style={{ background: `${tone}33` }} />}
          {connected ? <WifiIcon className="relative size-[26px]" /> : paused ? <PauseIcon className="size-[24px]" /> : <WifiOffIcon className="size-[26px]" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-lg leading-tight font-extrabold" style={{ color: tone }}>
            {title}
          </div>
          <div className="line-clamp-2 text-sm text-white/70">{subtitle}</div>
        </div>
        {(connected || paused) && (
          <div
            className="flex flex-none items-center gap-1 rounded-full border px-3 py-1 font-mono text-sm font-bold"
            style={{ borderColor: `${tone}66`, color: tone, background: `${tone}14` }}
            aria-label={connected ? 'Time remaining' : 'Time saved'}
          >
            <ClockIcon className="size-[14px]" />
            {hms(connected ? displaySecs : pausedSecs)}
          </div>
        )}
      </div>

      {connected && <SpeedTestDropdown theme={theme} planMbps={mbps} />}

      <div className="mt-3 flex justify-between gap-2 font-mono text-[11px] text-white/40">
        <span className="truncate">IP {ip || '-'}</span>
        <span className="truncate">MAC {mac || '-'}</span>
      </div>
    </div>
  )
}

// --- speed test dropdown ---------------------------------------------------------

const SPEED_KEY = 'chromefi_speedtest'
type SpeedState =
  | { status: 'idle' }
  | { status: 'running'; progress: SpeedProgress }
  | { status: 'done'; result: SpeedResult }
  | { status: 'error' }

function savedResult(): SpeedState {
  try {
    const r = JSON.parse(sessionStorage.getItem(SPEED_KEY) ?? 'null') as SpeedResult | null
    if (r && typeof r.downMbps === 'number') return { status: 'done', result: r }
  } catch {
    // no storage (private mode, some sign-in windows): start fresh
  }
  return { status: 'idle' }
}

function ago(at: number) {
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  return `${Math.round(s / 3600)} hr ago`
}

/** Closed by default: nothing is measured until the customer opens it, so
 * phones never load the shared line on their own. Opening runs one test (or
 * shows the last result from this visit); closing stops a test mid-way. */
function SpeedTestDropdown({ theme, planMbps }: { theme: Theme; planMbps: number }) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<SpeedState>(savedResult)
  const ctrlRef = useRef<AbortController | null>(null)

  useEffect(() => () => ctrlRef.current?.abort(), [])

  function start() {
    ctrlRef.current?.abort()
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    setState({ status: 'running', progress: { phase: 'ping' } })
    runSpeedTest((progress) => !ctrl.signal.aborted && setState({ status: 'running', progress }), ctrl.signal)
      .then((result) => {
        setState({ status: 'done', result })
        try {
          sessionStorage.setItem(SPEED_KEY, JSON.stringify(result))
        } catch {
          // fine: the result just isn't remembered
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ status: 'error' })
      })
  }

  function toggle() {
    if (open) {
      if (state.status === 'running') {
        ctrlRef.current?.abort()
        setState(savedResult())
      }
      setOpen(false)
      return
    }
    setOpen(true)
    if (state.status !== 'done') start()
  }

  const fmt = (v: number | undefined) => (v === undefined ? '–' : v >= 10 ? v.toFixed(0) : v.toFixed(1))
  const running = state.status === 'running'
  const p = running ? state.progress : state.status === 'done' ? { ...state.result, phase: null } : null
  const phaseLabel = running
    ? { ping: 'Checking latency…', download: 'Testing download…', upload: 'Testing upload…' }[state.progress.phase]
    : null

  return (
    <div className="mt-4 overflow-hidden rounded-[14px] border border-white/10 bg-black/20">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-bold text-white transition hover:bg-white/5"
      >
        <span className="flex items-center gap-2">
          <GaugeIcon className="size-[16px]" />
          Test Speed Now
        </span>
        <span className="flex items-center gap-2 text-[12px] font-semibold text-white/50">
          {!open && state.status === 'done' && (
            <span className="font-mono">
              ↓{fmt(state.result.downMbps)} ↑{fmt(state.result.upMbps)} Mbps
            </span>
          )}
          <ChevronIcon className={`size-[14px] transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
        </span>
      </button>

      {open && (
        <div className="border-t border-white/10 px-2 pt-2 pb-3">
          <div className="grid grid-cols-3 divide-x divide-white/10 text-center">
            <Stat icon={<ArrowDownIcon className="size-[14px]" />} color={theme.accent} label="Download" value={fmt(p?.downMbps)} unit="Mbps" active={running && state.progress.phase === 'download'} />
            <Stat icon={<ArrowUpIcon className="size-[14px]" />} color={theme.accent2} label="Upload" value={fmt(p?.upMbps)} unit="Mbps" active={running && state.progress.phase === 'upload'} />
            <Stat icon={<GaugeIcon className="size-[14px]" />} color="#fbbf24" label="Latency" value={p?.pingMs === undefined ? '–' : String(Math.round(p.pingMs))} unit="ms" active={running && state.progress.phase === 'ping'} />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[12px] text-white/60">
            <span className="min-w-0">
              {running && phaseLabel}
              {state.status === 'done' && `Tested ${ago(state.result.at)}${planMbps ? ` · plan up to ${planMbps} Mbps` : ''}`}
              {state.status === 'error' && <span className="text-rose-300">Couldn’t reach the speed test. Check that you’re online.</span>}
            </span>
            {!running && (
              <button type="button" onClick={start} className="flex-none rounded-full border border-white/20 px-3 py-1 font-semibold text-white transition hover:bg-white/10">
                {state.status === 'idle' ? 'Start' : 'Test again'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Stat({ icon, color, label, value, unit, active }: { icon: ReactNode; color: string; label: string; value: string; unit: string; active?: boolean }) {
  return (
    <div className={`flex flex-col items-center px-1 ${active ? 'animate-pulse' : ''}`} title={label === 'Latency' ? 'Round trip to the internet' : `Your ${label.toLowerCase()} speed`}>
      <span className="flex items-center gap-1 text-[11px] font-semibold tracking-wide text-white/50">
        <span style={{ color }}>{icon}</span>
        {label.toUpperCase()}
      </span>
      <span className="text-white">
        <span className="font-mono text-lg font-bold">{value}</span> <span className="text-[12px] text-white/60">{unit}</span>
      </span>
    </div>
  )
}

// --- action tiles ----------------------------------------------------------------

export function ActionTile({
  icon,
  label,
  onPress,
  from,
  to,
  disabled,
  shimmer,
}: {
  icon: ReactNode
  label: string
  onPress: () => void
  from: string
  to: string
  disabled?: boolean
  shimmer?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className="relative flex min-h-[92px] flex-col items-center justify-center gap-2 overflow-hidden rounded-[18px] px-1 py-3 text-[13px] leading-tight font-bold text-white shadow-[0_6px_20px_rgba(0,0,0,0.35)] transition hover:-translate-y-[2px] active:translate-y-0 disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-40"
      style={{ background: `linear-gradient(to bottom, ${from}, ${to})` }}
    >
      {shimmer && !disabled && (
        <span
          aria-hidden
          className="animate-portal-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent"
        />
      )}
      <span className="relative flex size-[40px] items-center justify-center rounded-full bg-white/20 shadow-inner">{icon}</span>
      <span className="relative text-center">{label}</span>
    </button>
  )
}

// --- packages ----------------------------------------------------------------------

export type PackageRow = { amount: number; minutes: number; mbps: number | null; promo: { minutes: number; name: string } | null }

/** Rates plus running promos: the best promo per coin amount wins, the same
 * rule the router applies when the coin drops. */
export function packageRows(rates: PortalRate[], promos: PortalPromo[]): PackageRow[] {
  const best = new Map<number, { minutes: number; name: string }>()
  for (const p of promos)
    for (const r of p.rules) if (r.minutes > (best.get(r.amount)?.minutes ?? 0)) best.set(r.amount, { minutes: r.minutes, name: p.name })
  const rows: PackageRow[] = rates.map((r) => ({ amount: r.amount, minutes: r.minutes, mbps: r.mbps, promo: best.get(r.amount) ?? null }))
  for (const [amount, promo] of best) if (!rates.some((r) => r.amount === amount)) rows.push({ amount, minutes: 0, mbps: null, promo })
  return rows.sort((a, b) => a.amount - b.amount)
}

export function PackagesCard({
  rows,
  popular,
  onBuy,
  buyDisabled,
  buyBusy,
  theme,
}: {
  rows: PackageRow[]
  popular: number
  onBuy: () => void
  buyDisabled: boolean
  buyBusy: boolean
  theme: Theme
}) {
  return (
    <section id="packages" className={cardClass + ' scroll-mt-4 p-4'} aria-labelledby="packages-title">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="packages-title" className="flex items-center gap-2 text-md font-bold text-white">
          <GiftIcon className="size-[20px]" />
          WiFi Packages
        </h2>
        {rows.some((r) => r.promo) && (
          <span className="rounded-full px-2 py-1 text-[11px] font-bold text-white" style={{ background: theme.accent2 }}>
            PROMO ON
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="py-3 text-center text-sm text-white/50">No packages set up yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.amount} className="flex items-center gap-3 rounded-[14px] border border-white/10 bg-black/25 px-3 py-2">
              <span className="flex w-[64px] flex-none flex-col">
                <span className="font-mono text-[22px] leading-tight font-black text-white">₱{r.amount}</span>
                {r.mbps ? <span className="text-[11px] text-white/50">{r.mbps} Mbps</span> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                  {r.promo ? packageLength(r.promo.minutes) : packageLength(r.minutes)}
                  {r.promo && r.minutes > 0 && <span className="text-[12px] font-normal text-white/40 line-through">{packageLength(r.minutes)}</span>}
                  {r.amount === popular && !r.promo && (
                    <span className="rounded-full px-2 text-[10px] leading-[18px] font-bold text-white" style={{ background: theme.accent2 }}>
                      Popular
                    </span>
                  )}
                </span>
                {r.promo && (
                  <span className="block truncate text-[12px] font-semibold" style={{ color: theme.accent }}>
                    {r.promo.name}
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={onBuy}
                disabled={buyDisabled}
                aria-label={`Buy ₱${r.amount} package`}
                className="flex-none rounded-full px-4 py-1 text-sm font-bold text-white shadow-[0_2px_10px_rgba(0,0,0,0.3)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                style={{ background: `linear-gradient(to right, ${theme.accent}, ${theme.accentTo})` }}
              >
                {buyBusy ? '...' : 'Buy'}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[12px] text-white/50">Tap Buy, then drop in the coins for that package. Coins add up, so ₱5 + ₱5 buys the ₱10 package.</p>
    </section>
  )
}

// --- promo carousel ----------------------------------------------------------------

function PromoCard({ p, theme }: { p: PortalPromo; theme: Theme }) {
  const head = [...p.rules].sort((a, b) => b.minutes / b.amount - a.minutes / a.amount)[0]
  const rest = p.rules.filter((r) => r !== head)
  return (
    <div
      className="relative flex size-full flex-col justify-center overflow-hidden px-[52px] py-4"
      style={{ background: `linear-gradient(120deg, ${theme.accent2To} 0%, ${theme.accent2} 45%, ${theme.accent} 100%)` }}
    >
      <div aria-hidden className="absolute -top-8 -right-8 size-[140px] rounded-full bg-white/10 blur-xl" />
      <div className="relative text-[12px] font-bold tracking-[0.2em] text-white/80">LIMITED PROMO</div>
      <div className="relative text-[24px] leading-tight font-black text-white uppercase italic drop-shadow-[0_2px_6px_rgba(0,0,0,0.35)]">{p.name}</div>
      {head && (
        <div className="relative text-[22px] font-black text-[#fde047] drop-shadow-[0_2px_6px_rgba(0,0,0,0.35)]">
          ₱{head.amount} = {packageLength(head.minutes).toUpperCase()}
        </div>
      )}
      <div className="relative mt-1 text-[12px] font-semibold text-white/85">
        {rest.length > 0 && <>{rest.map((r) => `₱${r.amount} = ${packageLength(r.minutes)}`).join(' · ')} · </>}
        {p.until ? `Until ${clock12(p.until)}` : 'All day today'}
      </div>
    </div>
  )
}

/** Shows a whole image, never cropped, in a frame of any shape: the image is
 * fitted inside the frame, and any space left over is filled with a blurred,
 * frame-filling copy of the same image, so owners can upload banners of any
 * size without losing text at the edges. */
export function FitImage({ src, alt = '' }: { src: string; alt?: string }) {
  return (
    <>
      <img src={src} alt="" aria-hidden="true" className="absolute inset-0 size-full scale-110 object-cover opacity-70 blur-xl" />
      <img src={src} alt={alt} className="absolute inset-0 size-full object-contain" />
    </>
  )
}

/** Width / height of each image once loaded (undefined until then), so a
 * frame can take the shape of the banner the owner uploaded. Clamped so an
 * extreme upload (a tall phone photo, a thin strip) can't wreck the layout;
 * FitImage covers whatever is left over. */
export function useImageRatios(srcs: string[]): Record<string, number> {
  const [ratios, setRatios] = useState<Record<string, number>>({})
  const key = srcs.join('\n')
  useEffect(() => {
    let live = true
    for (const src of key ? key.split('\n') : []) {
      const img = new Image()
      img.onload = () => {
        if (!live || !img.naturalWidth || !img.naturalHeight) return
        const r = Math.min(4, Math.max(1.25, img.naturalWidth / img.naturalHeight))
        setRatios((m) => (m[src] === r ? m : { ...m, [src]: r }))
      }
      img.src = src
    }
    return () => {
      live = false
    }
  }, [key])
  return ratios
}

export function PromoCarousel({ promos, theme, onOpen }: { promos: PortalPromo[]; theme: Theme; onOpen: () => void }) {
  const [index, setIndex] = useState(0)
  const touchX = useRef<number | null>(null)
  const count = promos.length
  const i = count ? index % count : 0
  const go = (n: number) => setIndex((n + count) % count)
  // Every banner is preloaded so its shape is known before its slide shows.
  const ratios = useImageRatios(promos.filter((x) => x.image_v).map(promoImageUrl))

  // Next slide every 5 seconds; a tap or swipe restarts the wait.
  useEffect(() => {
    if (count < 2) return
    const t = setTimeout(() => setIndex((n) => (n + 1) % count), 5000)
    return () => clearTimeout(t)
  }, [index, count])

  if (!count) return null
  const p = promos[i]
  return (
    <section aria-roledescription="carousel" aria-label="Promos running now" className="w-full">
      <div
        className="relative w-full overflow-hidden rounded-[20px] border shadow-[0_8px_30px_rgba(0,0,0,0.4)] transition-[aspect-ratio] duration-300"
        style={{
          // Banner slides take their image's shape; generated cards are 2.4:1.
          aspectRatio: `${(p.image_v && ratios[promoImageUrl(p)]) || 2.4} / 1`,
          borderColor: `${theme.accent}66`,
        }}
        onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (touchX.current === null) return
          const dx = e.changedTouches[0].clientX - touchX.current
          touchX.current = null
          if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1))
        }}
      >
        <button type="button" onClick={onOpen} className="relative block size-full text-left" aria-label={`${p.name}: see packages`}>
          {p.image_v ? (
            <>
              <FitImage src={promoImageUrl(p)} alt={p.name} />
              <span className="absolute right-2 bottom-2 rounded-full bg-black/60 px-2 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
                {p.until ? `Until ${clock12(p.until)}` : 'All day today'}
              </span>
            </>
          ) : (
            <PromoCard p={p} theme={theme} />
          )}
        </button>
        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(i - 1)}
              aria-label="Previous promo"
              className="absolute top-1/2 left-2 flex size-[32px] -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm"
            >
              <ChevronIcon className="size-[16px] rotate-180" />
            </button>
            <button
              type="button"
              onClick={() => go(i + 1)}
              aria-label="Next promo"
              className="absolute top-1/2 right-2 flex size-[32px] -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm"
            >
              <ChevronIcon className="size-[16px]" />
            </button>
          </>
        )}
      </div>
      {count > 1 && (
        <div className="mt-2 flex justify-center gap-2">
          {promos.map((x, n) => (
            <button
              key={x.id}
              type="button"
              onClick={() => go(n)}
              aria-label={`Promo ${n + 1} of ${count}`}
              aria-current={n === i}
              className="h-[8px] rounded-full transition-all"
              style={{ width: n === i ? 20 : 8, background: n === i ? theme.accent : 'rgba(255,255,255,0.3)' }}
            />
          ))}
        </div>
      )}
    </section>
  )
}
