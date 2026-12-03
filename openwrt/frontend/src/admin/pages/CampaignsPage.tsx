import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, Checkbox, Modal, Spinner, Text, TextField, Toggle, type BadgeTone } from '@ds'
import { ApiError } from '../../api.ts'
import {
  campaignImageUrl,
  deleteCampaign,
  getCampaigns,
  getRates,
  removeCampaignImage,
  saveCampaign,
  toggleCampaign,
  uploadCampaignImage,
  type Campaign,
  type CampaignInput,
  type Rate,
} from '../api.ts'
import { formatAgo, formatCount, formatLength, formatPeso } from '../dashboard/model.ts'
import { Metric } from '../dashboard/parts.tsx'

// --- schedule wording -------------------------------------------------------

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
// Shown Monday first, the way most owners plan a week.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]

function daysLabel(days: string) {
  const set = new Set(days.split('').map(Number))
  if (set.size === 7) return 'Every day'
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return 'Weekdays'
  if (set.size === 2 && set.has(0) && set.has(6)) return 'Weekends'
  return DAY_ORDER.filter((d) => set.has(d))
    .map((d) => DAY_SHORT[d])
    .join(', ')
}

/** "14:00" -> "2:00 PM". */
function clock(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

function hoursLabel(c: Pick<Campaign, 'start_time' | 'end_time'>) {
  if (c.start_time === c.end_time) return 'All day'
  const overnight = c.end_time < c.start_time
  return `${clock(c.start_time)} – ${clock(c.end_time)}${overnight ? ' (next day)' : ''}`
}

/** 40 -> "40 min", 80 -> "1 hr 20 min", 120 -> "2 hrs". */
function mins(m: number) {
  const h = Math.floor(m / 60)
  const r = m % 60
  if (!h) return `${r} min`
  const hrs = `${h} ${h === 1 ? 'hr' : 'hrs'}`
  return r ? `${hrs} ${r} min` : hrs
}

function dateText(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function datesLabel(c: Pick<Campaign, 'start_date' | 'end_date'>) {
  if (c.start_date && c.end_date) return `${dateText(c.start_date)} – ${dateText(c.end_date)}`
  if (c.start_date) return `From ${dateText(c.start_date)}, no end date`
  if (c.end_date) return `Until ${dateText(c.end_date)}`
  return 'No end date'
}

function todayYmd() {
  const t = new Date()
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
}

/** The router says whether it's running now; the rest is worked out from its dates. */
function statusOf(c: Campaign): { label: string; tone: BadgeTone } {
  if (c.active) return { label: 'Running now', tone: 'success' }
  if (!c.enabled) return { label: 'Paused', tone: 'neutral' }
  const today = todayYmd()
  if (c.end_date && c.end_date < today) return { label: 'Ended', tone: 'neutral' }
  if (c.start_date && c.start_date > today) return { label: 'Starts later', tone: 'accent' }
  return { label: 'Scheduled', tone: 'accent' }
}

// --- editor model -----------------------------------------------------------

type RuleDraft = { amount: string; minutes: string }
type Draft = {
  id: number
  name: string
  enabled: boolean
  start_date: string
  end_date: string
  days: Set<number>
  allDay: boolean
  start_time: string
  end_time: string
  rules: RuleDraft[]
  /** The saved banner's version, 0 = none. */
  image_v: number
}

function draftFrom(c: CampaignInput & { image_v?: number }): Draft {
  return {
    id: c.id,
    image_v: c.image_v ?? 0,
    name: c.name,
    enabled: c.enabled,
    start_date: c.start_date,
    end_date: c.end_date,
    days: new Set(c.days.split('').map(Number)),
    allDay: c.start_time === c.end_time,
    start_time: c.start_time === c.end_time ? '08:00' : c.start_time,
    end_time: c.start_time === c.end_time ? '17:00' : c.end_time,
    rules: c.rules.map((r) => ({ amount: String(r.amount), minutes: String(r.minutes) })),
  }
}

/** Minutes a rate gives, scaled and rounded to a tidy 5. */
function boosted(rates: Rate[], factor: number, only?: number[]) {
  return rates
    .filter((r) => !only || only.includes(r.amount))
    .map((r) => ({ amount: r.amount, minutes: Math.max(r.minutes + 1, Math.round((r.minutes * factor) / 5) * 5) }))
}

type Template = { key: string; title: string; blurb: string; make: (rates: Rate[]) => CampaignInput }

const blank = { id: 0, enabled: true, start_date: '', end_date: '' }

// Starting points only: each opens the editor filled in, nothing is saved
// until the owner presses Save. Minutes come from the current WiFi rates.
const TEMPLATES: Template[] = [
  {
    key: 'happy',
    title: 'Happy Hour',
    blurb: 'Weekdays 1–4 PM, 50% more time. Fills the quiet after-lunch hours.',
    make: (rates) => ({ ...blank, name: 'Happy Hour', days: '12345', start_time: '13:00', end_time: '16:00', rules: boosted(rates, 1.5) }),
  },
  {
    key: 'night',
    title: 'Night Promo',
    blurb: 'Every day 10 PM–2 AM, double time. For late-night streaming and gaming.',
    make: (rates) => ({ ...blank, name: 'Night Promo', days: '0123456', start_time: '22:00', end_time: '02:00', rules: boosted(rates, 2) }),
  },
  {
    key: 'student',
    title: 'Student Promo',
    blurb: 'Weekdays 4–7 PM, 50% more on small coins. For after-school homework.',
    make: (rates) => {
      const small = rates.map((r) => r.amount).sort((a, b) => a - b).slice(0, 2)
      return { ...blank, name: 'Student Promo', days: '12345', start_time: '16:00', end_time: '19:00', rules: boosted(rates, 1.5, small) }
    },
  },
  {
    key: 'weekend',
    title: 'Weekend Promo',
    blurb: 'Saturday and Sunday all day, 25% more time.',
    make: (rates) => ({ ...blank, name: 'Weekend Promo', days: '06', start_time: '00:00', end_time: '00:00', rules: boosted(rates, 1.25) }),
  },
]

/** Banners are shown 2.4:1 on the portal; resized to at most 1200 px wide
 * (JPEG) so they load quickly on customers' phones. */
function bannerJpeg(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That file isn’t an image the browser can read.'))
    }
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, 1200 / img.width)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return reject(new Error('This browser can’t resize images.'))
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not convert the image.'))), 'image/jpeg', 0.85)
    }
    img.src = url
  })
}

const inputClass =
  'rounded-md border border-border bg-bg px-3 py-2 text-md text-text-heading outline-none focus:border-accent'

function validate(d: Draft): { input?: CampaignInput; error?: string } {
  const name = d.name.replace(/["|\\]/g, '').trim()
  if (!name) return { error: 'Give the campaign a name.' }
  if (new TextEncoder().encode(name).length > 60) return { error: 'Keep the name shorter (about 40 letters at most).' }
  if (d.start_date && d.end_date && d.end_date < d.start_date) return { error: 'The end date is before the start date.' }
  if (d.days.size === 0) return { error: 'Pick at least one day.' }
  if (!d.allDay && d.start_time === d.end_time) return { error: 'The start and end times are the same - tick “All day” instead.' }
  const rules = []
  for (const r of d.rules) {
    if (!r.amount.trim() && !r.minutes.trim()) continue
    const amount = Number(r.amount)
    const minutes = Number(r.minutes)
    if (!Number.isInteger(amount) || amount < 1 || amount > 1000) return { error: 'Coin amounts must be whole pesos from 1 to 1000.' }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) return { error: 'Minutes must be a whole number from 1 to 10080 (7 days).' }
    rules.push({ amount, minutes })
  }
  if (rules.length === 0) return { error: 'Add at least one coin amount and the minutes it buys.' }
  if (rules.length > 10) return { error: 'Up to 10 coin amounts per campaign.' }
  if (new Set(rules.map((r) => r.amount)).size !== rules.length) return { error: 'Each coin amount can appear only once.' }
  return {
    input: {
      id: d.id,
      name,
      enabled: d.enabled,
      start_date: d.start_date,
      end_date: d.end_date,
      days: [...d.days].sort().join(''),
      start_time: d.allDay ? '00:00' : d.start_time,
      end_time: d.allDay ? '00:00' : d.end_time,
      rules: rules.sort((a, b) => a.amount - b.amount),
    },
  }
}

// --- editor -----------------------------------------------------------------

function Editor({
  draft,
  rates,
  onClose,
  onSaved,
}: {
  draft: Draft
  rates: Rate[]
  onClose: () => void
  onSaved: (list: Campaign[]) => void
}) {
  const [d, setD] = useState(draft)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  // A banner picked but not uploaded yet (it's sent after Save, once a new
  // campaign has an id), or 'remove' to drop the saved one on Save.
  const [banner, setBanner] = useState<{ blob: Blob; url: string } | 'remove' | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => () => {
    if (banner && banner !== 'remove') URL.revokeObjectURL(banner.url)
  }, [banner])
  const bannerUrl = banner === 'remove' ? null : banner ? banner.url : d.image_v ? campaignImageUrl(d.id, d.image_v) : null

  async function pickBanner(file: File | undefined) {
    if (!file) return
    try {
      const blob = await bannerJpeg(file)
      setBanner({ blob, url: URL.createObjectURL(blob) })
      setError(undefined)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t read that image.')
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }))
  const setRule = (i: number, patch: Partial<RuleDraft>) =>
    set({ rules: d.rules.map((r, idx) => (idx === i ? { ...r, ...patch } : r)) })
  const normalMinutes = (amount: string) => rates.find((r) => r.amount === Number(amount))?.minutes

  async function save() {
    const { input, error: problem } = validate(d)
    if (!input) return setError(problem)
    setError(undefined)
    setBusy(true)
    try {
      let list = (await saveCampaign(input)).campaigns
      // A new campaign's id is the highest one now.
      const id = input.id || Math.max(0, ...list.map((c) => c.id))
      if (banner === 'remove' && d.image_v) list = (await removeCampaignImage(id)).campaigns
      else if (banner && banner !== 'remove') list = (await uploadCampaignImage(id, banner.blob)).campaigns
      onSaved(list)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Save failed - check the router is reachable.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={d.id ? 'Edit campaign' : 'New campaign'}
      size="lg"
      mobileFullScreen
      footer={
        <div className="flex flex-wrap items-center justify-end gap-3">
          {error && (
            <span role="alert" className="mr-auto text-sm text-danger">
              {error}
            </span>
          )}
          <Button variant="secondary" onPress={onClose}>
            Cancel
          </Button>
          <Button onPress={save} loading={busy}>
            {d.id ? 'Save changes' : 'Create campaign'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        <TextField label="Name" value={d.name} onChange={(v) => set({ name: v })} placeholder="e.g. Happy Hour" hint="Customers see this on the portal while it runs." />

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-text-heading">Portal banner (optional)</span>
          <div className="overflow-hidden rounded-md border border-border bg-bg" style={{ aspectRatio: '2.4 / 1' }}>
            {bannerUrl ? (
              <img src={bannerUrl} alt="Campaign banner" className="size-full object-cover" />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-1 px-4 text-center text-sm text-text">
                <span className="font-medium text-text-heading">No banner</span>
                <span>Customers see a promo card with the name and prices instead.</span>
              </div>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => pickBanner(e.target.files?.[0])} />
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onPress={() => fileRef.current?.click()}>
              {bannerUrl ? 'Change banner' : 'Upload banner'}
            </Button>
            {bannerUrl && (
              <Button variant="ghost" size="sm" onPress={() => setBanner(d.image_v ? 'remove' : null)}>
                Remove
              </Button>
            )}
            <span className="text-sm text-text">Wide image, 1200 × 500 px works best. Shown on the portal only while the campaign runs.</span>
          </div>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium text-text-heading">Days</legend>
          <div className="flex flex-wrap gap-2">
            {DAY_ORDER.map((day) => {
              const on = d.days.has(day)
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    const next = new Set(d.days)
                    if (on) next.delete(day)
                    else next.add(day)
                    set({ days: next })
                  }}
                  className={
                    'min-w-[52px] cursor-pointer rounded-md border px-3 py-2 text-sm font-medium transition-colors ' +
                    (on ? 'border-accent bg-accent text-bg' : 'border-border bg-bg text-text hover:border-accent')
                  }
                >
                  {DAY_SHORT[day]}
                </button>
              )
            })}
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            {[
              { label: 'Every day', days: [0, 1, 2, 3, 4, 5, 6] },
              { label: 'Weekdays', days: [1, 2, 3, 4, 5] },
              { label: 'Weekends', days: [0, 6] },
            ].map((p) => (
              <button key={p.label} type="button" onClick={() => set({ days: new Set(p.days) })} className="cursor-pointer font-medium text-accent hover:underline">
                {p.label}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-3">
          <Checkbox label="All day" checked={d.allDay} onChange={(v) => set({ allDay: v })} />
          {!d.allDay && (
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium text-text-heading">From</span>
                <input type="time" className={inputClass} value={d.start_time} onChange={(e) => set({ start_time: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium text-text-heading">Until</span>
                <input type="time" className={inputClass} value={d.end_time} onChange={(e) => set({ end_time: e.target.value })} />
              </label>
              {d.end_time < d.start_time && (
                <p className="col-span-2 text-sm text-text">
                  Runs past midnight: a Friday promo keeps going until {clock(d.end_time)} Saturday morning.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField label="Start date (optional)" kind="date" value={d.start_date} onChange={(v) => set({ start_date: v })} hint="Empty: starts right away." />
          <TextField label="End date (optional)" kind="date" value={d.end_date} onChange={(v) => set({ end_date: v })} hint="Empty: runs until you pause it." />
        </div>

        <fieldset>
          <legend className="mb-1 text-sm font-medium text-text-heading">Promo prices</legend>
          <p className="mb-3 text-sm text-text">
            How many minutes each coin buys while the promo runs. Coins not listed keep their normal rate. Speed stays as set in WiFi
            Rates.
          </p>
          <div className="flex flex-col gap-2">
            {d.rules.map((r, i) => {
              const normal = normalMinutes(r.amount)
              const minutes = Number(r.minutes)
              return (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-text">₱</span>
                  <input
                    aria-label={`Coin amount, row ${i + 1}`}
                    inputMode="numeric"
                    className={inputClass + ' w-[80px]'}
                    value={r.amount}
                    onChange={(e) => setRule(i, { amount: e.target.value.replace(/\D/g, '') })}
                  />
                  <span className="text-sm text-text">buys</span>
                  <input
                    aria-label={`Minutes, row ${i + 1}`}
                    inputMode="numeric"
                    className={inputClass + ' w-[96px]'}
                    value={r.minutes}
                    onChange={(e) => setRule(i, { minutes: e.target.value.replace(/\D/g, '') })}
                  />
                  <span className="text-sm text-text">min</span>
                  <span className="min-w-[120px] flex-1 text-sm text-text opacity-80">
                    {normal === undefined
                      ? r.amount
                        ? 'no normal rate for this coin'
                        : ''
                      : minutes > normal
                        ? `normally ${mins(normal)} · +${mins(minutes - normal)}`
                        : minutes
                          ? `normally ${mins(normal)} - not a discount`
                          : `normally ${mins(normal)}`}
                  </span>
                  <Button variant="ghost" size="sm" onPress={() => set({ rules: d.rules.filter((_, idx) => idx !== i) })}>
                    Remove
                  </Button>
                </div>
              )
            })}
          </div>
          {d.rules.length < 10 && (
            <div className="mt-2">
              <Button variant="secondary" size="sm" onPress={() => set({ rules: [...d.rules, { amount: '', minutes: '' }] })}>
                Add coin amount
              </Button>
            </div>
          )}
        </fieldset>

        <Toggle
          checked={d.enabled}
          onChange={(v) => set({ enabled: v })}
          label="Enabled"
          hint={d.enabled ? 'Runs on its schedule.' : 'Saved but paused - it won’t run until you turn it on.'}
        />
      </div>
    </Modal>
  )
}

// --- list -------------------------------------------------------------------

function CampaignCard({
  c,
  rates,
  busy,
  onEdit,
  onToggle,
  onDelete,
}: {
  c: Campaign
  rates: Rate[]
  busy: boolean
  onEdit: () => void
  onToggle: (on: boolean) => void
  onDelete: () => void
}) {
  const status = statusOf(c)
  const now = Date.now() / 1000
  return (
    <Card>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {c.image_v > 0 && (
            <img
              src={campaignImageUrl(c.id, c.image_v)}
              alt=""
              className="h-[60px] w-[144px] flex-none rounded-md border border-border object-cover"
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Text variant="title">{c.name}</Text>
              <Badge tone={status.tone}>{status.label}</Badge>
            </div>
            <div className="text-sm text-text">
              {daysLabel(c.days)} · {hoursLabel(c)} · {datesLabel(c)}
            </div>
          </div>
          <Toggle checked={c.enabled} onChange={onToggle} label={`${c.name} enabled`} hideLabel disabled={busy} />
        </div>

        <ul className="flex flex-wrap gap-2" aria-label="Promo prices">
          {c.rules.map((r) => {
            const normal = rates.find((x) => x.amount === r.amount)?.minutes
            return (
              <li key={r.amount} className="rounded-md border border-border bg-bg px-3 py-1 text-sm">
                <span className="font-medium text-text-heading">
                  {formatPeso(r.amount)} → {mins(r.minutes)}
                </span>
                {normal !== undefined && normal !== r.minutes && (
                  <span className="text-text opacity-80"> (normally {mins(normal)})</span>
                )}
              </li>
            )
          })}
        </ul>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Metric label="Payments" value={formatCount(c.payments)} />
          <Metric label="Revenue" value={formatPeso(c.revenue)} />
          <Metric label="Time given" value={c.seconds_given ? formatLength(c.seconds_given) : '0 min'} />
          <Metric label="Last used" value={c.last_used ? formatAgo(now - c.last_used) : 'Not yet'} />
        </div>

        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onPress={onEdit}>
            Edit
          </Button>
          <Button variant="ghost" size="sm" onPress={onDelete}>
            Delete
          </Button>
        </div>
      </div>
    </Card>
  )
}

export function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null)
  const [rates, setRates] = useState<Rate[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [deleting, setDeleting] = useState<Campaign | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [error, setError] = useState<string>()

  useEffect(() => {
    const load = () =>
      getCampaigns()
        .then((d) => {
          setCampaigns(d.campaigns)
          setLoadError(null)
        })
        .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'the router didn’t answer'))
    load()
    getRates()
      .then((d) => setRates(d.rates.slice().sort((a, b) => a.amount - b.amount)))
      .catch(() => {})
    // "Running now" changes as the clock passes a campaign's hours.
    const timer = setInterval(load, 60_000)
    return () => clearInterval(timer)
  }, [reload])

  async function act(id: number, run: () => Promise<{ campaigns: Campaign[] }>) {
    setBusyId(id)
    setError(undefined)
    try {
      setCampaigns((await run()).campaigns)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t go through - check the router is reachable.')
    } finally {
      setBusyId(null)
    }
  }

  if (!campaigns) {
    if (!loadError) return <Spinner fullPage />
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12 }}>
        <Text variant="body">Couldn’t load campaigns ({loadError}). Check the router is reachable.</Text>
        <Button
          variant="secondary"
          onPress={() => {
            setLoadError(null)
            setReload((n) => n + 1)
          }}
        >
          Try again
        </Button>
      </div>
    )
  }

  const running = campaigns.filter((c) => c.active)
  const totalRevenue = campaigns.reduce((a, c) => a + c.revenue, 0)
  const totalPayments = campaigns.reduce((a, c) => a + c.payments, 0)
  const newDraft = (input: CampaignInput) => setEditing(draftFrom(input))
  const sorted = [...campaigns].sort((a, b) => Number(b.active) - Number(a.active) || Number(b.enabled) - Number(a.enabled) || b.id - a.id)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex max-w-[760px] flex-col gap-1">
          <Text variant="display">Campaign Management</Text>
          <Text variant="caption" muted>
            Promos that give more time per coin on a schedule. When two promos run at once, the customer gets whichever gives more
            minutes. A coin keeps the promo price it dropped at, even if the promo ends before they tap Done Paying.
          </Text>
        </div>
        <Button
          onPress={() =>
            newDraft({ ...blank, name: '', days: '0123456', start_time: '00:00', end_time: '00:00', rules: boosted(rates, 1.5).slice(0, 3) })
          }
        >
          New campaign
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Metric
          label="Running now"
          value={running.length ? running.map((c) => c.name).join(', ') : 'None'}
        />
        <Metric label="Promo revenue (all time)" value={formatPeso(totalRevenue)} />
        <Metric label="Promo payments (all time)" value={formatCount(totalPayments)} />
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <section aria-labelledby="campaign-templates" className="flex flex-col gap-3">
        <Text variant="title">
          <span id="campaign-templates">Start from a template</span>
        </Text>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {TEMPLATES.map((t) => (
            <button
              key={t.key}
              type="button"
              disabled={rates.length === 0}
              onClick={() => newDraft(t.make(rates))}
              className="flex cursor-pointer flex-col gap-1 rounded-md border border-border bg-bg px-4 py-3 text-left transition-colors hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="font-medium text-text-heading">{t.title}</span>
              <span className="text-sm text-text">{t.blurb}</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Your campaigns" className="flex flex-col gap-4">
        {sorted.length === 0 ? (
          <Card>
            <Text variant="body">No campaigns yet. Start from a template above, or press New campaign.</Text>
          </Card>
        ) : (
          sorted.map((c) => (
            <CampaignCard
              key={c.id}
              c={c}
              rates={rates}
              busy={busyId === c.id}
              onEdit={() => setEditing(draftFrom(c))}
              onToggle={(on) => act(c.id, () => toggleCampaign(c.id, on))}
              onDelete={() => setDeleting(c)}
            />
          ))
        )}
      </section>

      {editing && (
        <Editor
          draft={editing}
          rates={rates}
          onClose={() => setEditing(null)}
          onSaved={(list) => {
            setCampaigns(list)
            setEditing(null)
          }}
        />
      )}

      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete campaign?"
        size="sm"
        footer={
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onPress={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deleting !== null && busyId === deleting.id}
              onPress={async () => {
                if (!deleting) return
                await act(deleting.id, () => deleteCampaign(deleting.id))
                setDeleting(null)
              }}
            >
              Delete
            </Button>
          </div>
        }
      >
        <Text variant="body">
          {deleting?.name} stops running now. Money it already brought in stays in your revenue and transactions. To stop it for a
          while instead, switch it off.
        </Text>
      </Modal>
    </div>
  )
}
