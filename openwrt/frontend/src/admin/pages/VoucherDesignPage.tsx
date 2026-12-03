import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, Card, Checkbox, Select, Spinner, Text, TextField } from '@ds'
import { ApiError } from '../../api.ts'
import {
  generateVouchers,
  getRates,
  getVoucherDesign,
  getVouchers,
  removeVoucherLogo,
  saveVoucherDesign,
  uploadVoucherLogo,
  voucherLogoUrl,
  type Rate,
  type Voucher,
  type VoucherDesign,
} from '../api.ts'
import { formatLength, formatPeso } from '../dashboard/model.ts'
import { ratePriceFor, resolveVoucherPrice } from '../voucherPrice.ts'
import { SIZES, VoucherCard, type VoucherFace } from '../VoucherCard.tsx'

const ACCENTS = ['#0ea5e9', '#2563eb', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#16a34a', '#111827']

const STYLE_OPTIONS = [
  { value: 'classic', label: 'Classic: colour header' },
  { value: 'bold', label: 'Bold: full colour' },
  { value: 'minimal', label: 'Minimal: saves ink' },
] as const
const SIZE_OPTIONS = [
  { value: 'large', label: 'Large: 2 per row' },
  { value: 'medium', label: 'Medium: 3 per row' },
  { value: 'small', label: 'Small: 4 per row' },
] as const
const PAPER_OPTIONS = [
  { value: 'A4', label: 'A4' },
  { value: 'letter', label: 'Letter' },
] as const
type Paper = (typeof PAPER_OPTIONS)[number]['value']

const MAX_PRINT = 200
const PREVIEW_WIDTH = 380

/** Resizes an image file to a PNG at most 320px on its longer side,
 * keeping transparency (logos often have it). */
function logoPng(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That file isn’t an image the browser can read.'))
    }
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, 320 / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return reject(new Error('This browser can’t resize images.'))
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not convert the image.'))), 'image/png')
    }
    img.src = url
  })
}

/** The voucher's own price and speed; failing those, the WiFi rate with the same length. */
function faceOf(v: Pick<Voucher, 'code' | 'seconds' | 'mbps' | 'price'>, rates: Rate[]): VoucherFace {
  const rate = rates.find((r) => r.minutes * 60 === v.seconds)
  const mbps = v.mbps || rate?.mbps || 0
  return {
    code: v.code,
    length: formatLength(v.seconds),
    price: v.price !== null ? formatPeso(v.price) : rate ? formatPeso(rate.amount) : null,
    speed: mbps ? `${mbps} Mbps` : null,
  }
}

/** The printed sheet: rendered into <body> and shown only by @media print. */
function PrintSheet({ design, faces, logoUrl, paper }: { design: VoucherDesign; faces: VoucherFace[]; logoUrl: string | null; paper: Paper }) {
  const size = SIZES[design.size]
  return createPortal(
    <div className="voucher-print-root">
      <style>{`
        .voucher-print-root { display: none; }
        @media print {
          @page { size: ${paper}; margin: 8mm; }
          html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
          body > *:not(.voucher-print-root) { display: none !important; }
          .voucher-print-root { display: block; }
        }
      `}</style>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${size.perRow}, 1fr)`,
          fontSize: `${size.font}px`,
        }}
      >
        {faces.map((f) => (
          // Dashed cut lines around each voucher; never split across pages.
          <div key={f.code} style={{ breakInside: 'avoid', padding: '2.5mm', outline: '0.2mm dashed #9ca3af' }}>
            <VoucherCard design={design} face={f} logoUrl={logoUrl} />
          </div>
        ))}
      </div>
    </div>,
    document.body,
  )
}

export function VoucherDesignPage() {
  const [design, setDesign] = useState<VoucherDesign | null>(null)
  const [saved, setSaved] = useState<VoucherDesign | null>(null)
  const [logo, setLogo] = useState<{ has: boolean; v: number }>({ has: false, v: 0 })
  const [rates, setRates] = useState<Rate[]>([])
  const [vouchers, setVouchers] = useState<Voucher[]>([])
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState<'save' | 'logo' | 'print' | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string }>()

  // Print panel
  const [source, setSource] = useState<'unused' | 'new'>('unused')
  const [group, setGroup] = useState('all')
  const [howMany, setHowMany] = useState('')
  const [newMinutes, setNewMinutes] = useState('60')
  const [newCount, setNewCount] = useState('12')
  const [newMbps, setNewMbps] = useState('')
  const [newPrice, setNewPrice] = useState('')
  const [paper, setPaper] = useState<Paper>('A4')
  const [printError, setPrintError] = useState<string>()
  const [sheet, setSheet] = useState<VoucherFace[] | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    Promise.all([getVoucherDesign(), getRates(), getVouchers()])
      .then(([d, r, v]) => {
        setDesign(d.design)
        setSaved(d.design)
        setLogo({ has: d.has_logo, v: d.logo_v })
        setRates(r.rates)
        setVouchers(v.vouchers)
      })
      .catch(() => setLoadError(true))
  }, [])

  // Print once the sheet (and any logo in it) has rendered; clear it after.
  useEffect(() => {
    if (!sheet) return
    let cancelled = false
    const imgs = [...document.querySelectorAll<HTMLImageElement>('.voucher-print-root img')]
    Promise.all(imgs.map((i) => i.decode().catch(() => {}))).then(() => {
      if (cancelled) return
      window.print()
      setSheet(null)
    })
    return () => {
      cancelled = true
    }
  }, [sheet])

  // Unused vouchers grouped by length and speed, newest first within each.
  const groups = useMemo(() => {
    const unused = vouchers.filter((v) => !v.used).sort((a, b) => b.created - a.created)
    const map = new Map<string, Voucher[]>()
    for (const v of unused) {
      const key = `${v.seconds}:${v.mbps}:${v.price ?? ''}`
      map.set(key, [...(map.get(key) ?? []), v])
    }
    const list = [...map.entries()]
      .sort(([a], [b]) => Number(a.split(':')[0]) - Number(b.split(':')[0]))
      .map(([key, vs]) => {
        const f = faceOf(vs[0], rates)
        const label = [f.length, f.price, vs[0].mbps ? `${vs[0].mbps} Mbps` : null].filter(Boolean).join(' · ')
        return { key, vouchers: vs, label: `${label} (${vs.length} unused)` }
      })
    return [{ key: 'all', vouchers: unused, label: `All unused vouchers (${unused.length})` }, ...list]
  }, [vouchers, rates])

  if (!design || !saved)
    return loadError ? <Text variant="body">Couldn’t load the voucher design. Check the router is reachable.</Text> : <Spinner fullPage />

  const set = (patch: Partial<VoucherDesign>) => {
    setDesign((prev) => (prev ? { ...prev, ...patch } : prev))
    setMessage(undefined)
  }
  const dirty = JSON.stringify(design) !== JSON.stringify(saved)
  const logoUrl = logo.has ? voucherLogoUrl(logo.v) : null
  const sample = vouchers.find((v) => !v.used) ?? {
    code: 'AB12-CD34',
    seconds: (rates[1] ?? rates[0])?.minutes * 60 || 3600,
    mbps: 0,
    price: null,
  }
  const selected = groups.find((g) => g.key === group) ?? groups[0]
  const newRatePrice = ratePriceFor(Number(newMinutes), rates)
  // A printed card's width: the A4 width inside the 8mm margins (~733 CSS px)
  // split per row, less the 2.5mm cut-line padding on each side (~19 px).
  const printedWidth = 733 / SIZES[design.size].perRow - 19
  const previewScale = PREVIEW_WIDTH / printedWidth

  // Quotes and backslashes can't be stored; drop them as they're typed.
  const textField = (key: keyof VoucherDesign, label: string, max: number, hint?: string, placeholder?: string) => (
    <TextField
      label={label}
      value={design[key] as string}
      onChange={(v) => set({ [key]: v.replace(/["\\]/g, '').slice(0, max) })}
      hint={hint}
      placeholder={placeholder}
    />
  )

  async function save() {
    if (!design) return
    setBusy('save')
    try {
      const r = await saveVoucherDesign(design)
      setDesign(r.design)
      setSaved(r.design)
      setMessage({ tone: 'ok', text: 'Saved.' })
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Save failed.' })
    } finally {
      setBusy(null)
    }
  }

  async function changeLogo(file: File | undefined) {
    if (!file) return
    setBusy('logo')
    setMessage(undefined)
    try {
      const r = await uploadVoucherLogo(await logoPng(file))
      setLogo({ has: r.has_logo, v: r.logo_v })
      set({ show_logo: true })
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Upload failed.' })
    } finally {
      setBusy(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function dropLogo() {
    setBusy('logo')
    try {
      const r = await removeVoucherLogo()
      setLogo({ has: r.has_logo, v: r.logo_v })
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Couldn’t remove the logo.' })
    } finally {
      setBusy(null)
    }
  }

  async function print() {
    setPrintError(undefined)
    if (source === 'unused') {
      const n = howMany.trim() ? Number(howMany) : selected.vouchers.length
      if (!Number.isInteger(n) || n < 1) return setPrintError('Enter how many vouchers to print.')
      if (selected.vouchers.length === 0) return setPrintError('No unused vouchers here. Make new ones instead.')
      return setSheet(selected.vouchers.slice(0, Math.min(n, MAX_PRINT)).map((v) => faceOf(v, rates)))
    }
    const mins = Number(newMinutes)
    const count = Number(newCount)
    const mbps = newMbps.trim() ? Number(newMbps) : 0
    if (!Number.isInteger(mins) || mins < 1) return setPrintError('Minutes must be a whole number above 0.')
    if (!Number.isInteger(count) || count < 1 || count > 100) return setPrintError('Make 1 to 100 vouchers at a time.')
    if (!Number.isInteger(mbps) || mbps < 0 || mbps > 1000) return setPrintError('Speed must be 1 to 1000 Mbps, or blank.')
    const { price, error: priceError } = resolveVoucherPrice(newPrice, mins, rates)
    if (priceError !== undefined) return setPrintError(priceError)
    setBusy('print')
    try {
      const { codes } = await generateVouchers(mins * 60, count, mbps, price)
      const now = Math.floor(Date.now() / 1000)
      setVouchers((prev) => [
        ...prev,
        ...codes.map((code) => ({ code, seconds: mins * 60, created: now, used: 0, used_mac: '', mbps, price })),
      ])
      setSheet(codes.map((code) => faceOf({ code, seconds: mins * 60, mbps, price }, rates)))
    } catch (err) {
      setPrintError(err instanceof ApiError ? err.message : 'Couldn’t make the vouchers.')
    } finally {
      setBusy(null)
    }
  }

  const printCount =
    source === 'unused'
      ? Math.min(howMany.trim() ? Number(howMany) || 0 : selected.vouchers.length, selected.vouchers.length, MAX_PRINT)
      : Number(newCount) || 0

  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-[760px] flex-col gap-1">
        <Text variant="display">Voucher Design</Text>
        <Text variant="caption" muted>
          How your printed vouchers look. Set it once, then print a sheet whenever you need more: each voucher has its own code and a
          QR code customers scan once they’re on your WiFi.
        </Text>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[1fr_460px]">
        <Card>
          <div className="flex flex-col gap-6">
            <section className="flex flex-col gap-3" aria-labelledby="vd-brand">
              <Text variant="title">
                <span id="vd-brand">Branding</span>
              </Text>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex size-[64px] items-center justify-center overflow-hidden rounded-md border border-border bg-[#ffffff]">
                  {logoUrl ? (
                    <img src={logoUrl} alt="Your logo" className="max-h-[56px] max-w-[56px] object-contain" />
                  ) : (
                    <span className="text-sm text-[#6b7280]">No logo</span>
                  )}
                </div>
                <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => changeLogo(e.target.files?.[0])} />
                <Button variant="secondary" size="sm" loading={busy === 'logo'} onPress={() => fileRef.current?.click()}>
                  {logoUrl ? 'Change logo' : 'Upload logo'}
                </Button>
                {logoUrl && (
                  <Button variant="ghost" size="sm" onPress={dropLogo} disabled={busy === 'logo'}>
                    Remove
                  </Button>
                )}
                <span className="text-sm text-text">PNG with a transparent background looks best. Saved right away.</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {textField('vendo_name', 'Vendo name', 40)}
                {textField('tagline', 'Tagline (optional)', 60, undefined, 'e.g. Fast WiFi, fair price')}
                {textField('wifi_name', 'WiFi name to connect to', 32, 'Leave empty to hide.')}
                {textField('contact', 'Contact (optional)', 60, undefined, 'e.g. 0917 123 4567 · fb.com/yourvendo')}
              </div>
              {textField('instructions', 'Instructions', 160, 'Printed along the bottom of each voucher.')}
            </section>

            <section className="flex flex-col gap-3" aria-labelledby="vd-look">
              <Text variant="title">
                <span id="vd-look">Look</span>
              </Text>
              <fieldset>
                <legend className="mb-2 text-sm font-medium text-text-heading">Colour</legend>
                <div className="flex flex-wrap items-center gap-2">
                  {ACCENTS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={c}
                      aria-pressed={design.accent.toLowerCase() === c}
                      onClick={() => set({ accent: c })}
                      className={
                        'size-[32px] cursor-pointer rounded-full border-2 ' +
                        (design.accent.toLowerCase() === c ? 'border-text-heading' : 'border-transparent')
                      }
                      style={{ background: c }}
                    />
                  ))}
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
                    <input
                      type="color"
                      value={design.accent}
                      onChange={(e) => set({ accent: e.target.value })}
                      className="size-[32px] cursor-pointer rounded-md border border-border bg-bg"
                    />
                    Custom
                  </label>
                </div>
              </fieldset>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Select label="Style" options={STYLE_OPTIONS} value={design.style} onChange={(v) => set({ style: v })} />
                <Select label="Voucher size" options={SIZE_OPTIONS} value={design.size} onChange={(v) => set({ size: v })} />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Checkbox label="Show logo" checked={design.show_logo} onChange={(v) => set({ show_logo: v })} disabled={!logoUrl} />
                <Checkbox label="Show QR code" checked={design.show_qr} onChange={(v) => set({ show_qr: v })} />
                <Checkbox label="Show price" checked={design.show_price} onChange={(v) => set({ show_price: v })} hint="From your WiFi rates." />
                <Checkbox label="Show speed" checked={design.show_speed} onChange={(v) => set({ show_speed: v })} />
              </div>
            </section>

            <div className="flex flex-wrap items-center gap-3">
              <Button onPress={save} loading={busy === 'save'} disabled={!dirty}>
                Save design
              </Button>
              {dirty && (
                <Button variant="ghost" onPress={() => setDesign(saved)}>
                  Undo changes
                </Button>
              )}
              {message && (
                <span role="status" className={'text-sm ' + (message.tone === 'ok' ? 'text-success' : 'text-danger')}>
                  {message.text}
                </span>
              )}
            </div>
          </div>
        </Card>

        <div className="flex flex-col gap-6 xl:sticky xl:top-0">
          <Card>
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <Text variant="title">Preview</Text>
              <span className="text-sm text-text">{dirty ? 'Unsaved changes' : 'Saved design'}</span>
            </div>
            <div className="rounded-md bg-[#f3f4f6] p-4">
              {/* Same proportions as on paper, enlarged to fit. */}
              <div className="mx-auto" style={{ fontSize: SIZES[design.size].font * previewScale, width: PREVIEW_WIDTH, maxWidth: '100%' }}>
                <VoucherCard design={design} face={faceOf(sample, rates)} logoUrl={logoUrl} />
              </div>
            </div>
            <p className="mt-2 text-sm text-text">
              Printed {SIZES[design.size].perRow} per row. The QR opens your portal and applies the voucher.
            </p>
          </Card>

          <Card>
            <div className="flex flex-col gap-4">
              <Text variant="title">Print vouchers</Text>
              <div className="flex gap-2" role="radiogroup" aria-label="Which vouchers">
                {(
                  [
                    ['unused', 'Unused vouchers'],
                    ['new', 'Make new ones'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={source === key}
                    onClick={() => setSource(key)}
                    className={
                      'flex-1 cursor-pointer rounded-md border px-3 py-2 text-sm font-medium ' +
                      (source === key ? 'border-accent bg-accent text-bg' : 'border-border bg-bg text-text hover:border-accent')
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>

              {source === 'unused' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_120px]">
                  <Select
                    label="Vouchers"
                    options={groups.map((g) => ({ value: g.key, label: g.label }))}
                    value={selected.key}
                    onChange={setGroup}
                  />
                  <TextField label="How many" value={howMany} onChange={(v) => setHowMany(v.replace(/\D/g, ''))} placeholder="All" />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <TextField label="Minutes" value={newMinutes} onChange={(v) => setNewMinutes(v.replace(/\D/g, ''))} />
                  <TextField label="How many" value={newCount} onChange={(v) => setNewCount(v.replace(/\D/g, ''))} />
                  <TextField
                    label="Price (₱)"
                    value={newPrice}
                    onChange={(v) => setNewPrice(v.replace(/\D/g, ''))}
                    placeholder={newRatePrice !== undefined ? `${newRatePrice} (rate)` : ''}
                  />
                  <TextField label="Mbps" value={newMbps} onChange={(v) => setNewMbps(v.replace(/\D/g, ''))} placeholder="Rate" />
                </div>
              )}
              <p className="text-sm text-text">
                {source === 'unused'
                  ? 'Newest first. Printing doesn’t use them up: a voucher only counts as used once a customer redeems it.'
                  : 'Makes the vouchers now (they appear under Vouchers), then prints them.'}
              </p>

              <div className="flex flex-wrap items-end gap-3">
                <div className="w-[140px]">
                  <Select label="Paper" options={PAPER_OPTIONS} value={paper} onChange={setPaper} />
                </div>
                <Button onPress={print} loading={busy === 'print'} disabled={printCount < 1}>
                  {printCount > 0 ? `Print ${printCount} voucher${printCount === 1 ? '' : 's'}` : 'Print'}
                </Button>
              </div>
              {source === 'unused' && selected.vouchers.length > MAX_PRINT && !howMany && (
                <p className="text-sm text-text">Up to {MAX_PRINT} per sheet run; print again for the rest.</p>
              )}
              {printError && (
                <p role="alert" className="text-sm text-danger">
                  {printError}
                </p>
              )}
            </div>
          </Card>
        </div>
      </div>

      {sheet && <PrintSheet design={design} faces={sheet} logoUrl={logoUrl} paper={paper} />}
    </div>
  )
}
