import { useEffect, useState } from 'react'
import { Alert, Badge, Button, Card, CopyButton, Modal, Table, Text, TextField, type TableColumn } from '@ds'
import { ApiError } from '../../api.ts'
import { generateVouchers, getRates, getVouchers, revokeVoucher, type Rate, type Voucher } from '../api.ts'
import { formatPeso } from '../dashboard/model.ts'
import { QrCode, voucherUrl } from '../QrCode.tsx'
import { ratePriceFor, resolveVoucherPrice } from '../voucherPrice.ts'

function describe(v: Voucher) {
  const mins = `${Math.round(v.seconds / 60)} min`
  return v.mbps > 0 ? `${mins} · ${v.mbps} Mbps` : mins
}

/** A voucher's own price; for vouchers made before prices, the matching
 * rate's price marked as such ("-" if there's none). */
function priceLabel(v: Voucher, rates: Rate[]) {
  if (v.price !== null) return v.price === 0 ? 'Free' : formatPeso(v.price)
  const rate = ratePriceFor(Math.round(v.seconds / 60), rates)
  return rate !== undefined ? `${formatPeso(rate)} (rate)` : '-'
}

/** What the last Generate made, for the confirmation under the form. */
type Generated = { codes: string[]; requested: number; minutes: number; price: number; mbps: number }

function GeneratedSummary({ g }: { g: Generated }) {
  const n = g.codes.length
  const each = g.price === 0 ? 'Free' : `${formatPeso(g.price)} each`
  const total = g.price > 0 && n > 1 ? ` · ${formatPeso(g.price * n)} total` : ''
  return (
    <Alert tone="success">
      <div className="flex flex-col gap-2">
        <span className="font-medium">
          {n} {n === 1 ? 'voucher' : 'vouchers'} generated
        </span>
        <span>
          {g.minutes} min · {each}
          {total} · {g.mbps > 0 ? `${g.mbps} Mbps` : 'coin-rate speed'}
        </span>
        {n < g.requested && (
          <span>
            You asked for {g.requested}; the router makes at most {n} at a time. Generate again for more.
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono">{g.codes.join(', ')}</span>
          <CopyButton getValue={() => g.codes.join('\n')} label={n === 1 ? 'Copy code' : 'Copy codes'} />
        </div>
      </div>
    </Alert>
  )
}

export function VouchersPage() {
  const [vouchers, setVouchers] = useState<Voucher[]>([])
  const [rates, setRates] = useState<Rate[]>([])
  const [minutes, setMinutes] = useState('60')
  const [count, setCount] = useState('1')
  const [price, setPrice] = useState('')
  const [mbps, setMbps] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [generated, setGenerated] = useState<Generated | null>(null)
  const [qrVoucher, setQrVoucher] = useState<Voucher | null>(null)

  function refresh() {
    getVouchers()
      .then((d) => setVouchers(d.vouchers.slice().reverse()))
      .catch(() => {})
  }

  useEffect(refresh, [])
  useEffect(() => {
    getRates()
      .then((d) => setRates(d.rates))
      .catch(() => {})
  }, [])

  const mins = parseInt(minutes, 10)
  const ratePrice = mins > 0 ? ratePriceFor(mins, rates) : undefined

  async function handleGenerate() {
    setError(undefined)
    setGenerated(null)
    const cnt = parseInt(count, 10)
    if (!mins || mins <= 0) return setError('Minutes must be positive')
    if (!cnt || cnt <= 0) return setError('Count must be positive')
    const resolved = resolveVoucherPrice(price, mins, rates)
    if (resolved.error !== undefined) return setError(resolved.error)
    let speed = 0
    if (mbps.trim() !== '') {
      speed = Number(mbps)
      if (!Number.isInteger(speed) || speed < 1 || speed > 1000) {
        return setError('Speed must be a whole number from 1 to 1000 Mbps, or blank')
      }
    }

    setBusy(true)
    try {
      const { codes } = await generateVouchers(mins * 60, cnt, speed, resolved.price)
      setGenerated({ codes, requested: cnt, minutes: mins, price: resolved.price, mbps: speed })
      refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to generate vouchers')
    } finally {
      setBusy(false)
    }
  }

  async function handleRevoke(code: string) {
    await revokeVoucher(code).catch(() => {})
    refresh()
  }

  const columns: TableColumn<Voucher>[] = [
    {
      key: 'code',
      header: 'Code',
      render: (v) => (
        <div className="flex items-center gap-2">
          <span className="font-mono">{v.code}</span>
          <CopyButton getValue={() => v.code} label="Copy code" />
        </div>
      ),
    },
    { key: 'minutes', header: 'Value', render: (v) => describe(v) },
    { key: 'price', header: 'Price', render: (v) => priceLabel(v, rates) },
    {
      key: 'qr',
      header: 'QR Code',
      render: (v) =>
        v.used ? (
          <Text variant="caption">-</Text>
        ) : (
          <button
            type="button"
            onClick={() => setQrVoucher(v)}
            aria-label={`Show QR code for ${v.code}`}
            title="Show larger"
            className="cursor-pointer rounded-sm transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <QrCode value={voucherUrl(v.code)} size={44} />
          </button>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (v) => (v.used ? <Badge tone="neutral">Used - {v.used_mac}</Badge> : <Badge tone="success">Available</Badge>),
    },
    { key: 'created', header: 'Created', render: (v) => new Date(v.created * 1000).toLocaleString() },
    {
      key: 'actions',
      header: '',
      srOnly: true,
      render: (v) =>
        !v.used && (
          <Button variant="danger" size="sm" onPress={() => handleRevoke(v.code)}>
            Revoke
          </Button>
        ),
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <Text variant="display">Vouchers</Text>

      <Card>
        <Text variant="title">Generate Vouchers</Text>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="w-[140px]">
            <TextField label="Minutes" value={minutes} onChange={setMinutes} />
          </div>
          <div className="w-[100px]">
            <TextField label="Count" value={count} onChange={setCount} />
          </div>
          <div className="w-[140px]">
            <TextField
              label="Price (₱)"
              value={price}
              onChange={(v) => setPrice(v.replace(/\D/g, ''))}
              placeholder={ratePrice !== undefined ? `${ratePrice} (rate)` : 'e.g. 20'}
            />
          </div>
          <div className="w-[160px]">
            <TextField label="Speed (Mbps)" value={mbps} onChange={setMbps} placeholder="Rate speed" />
          </div>
          <Button onPress={handleGenerate} loading={busy}>
            Generate
          </Button>
        </div>
        <div className="mt-2 flex flex-col gap-1">
          <Text variant="caption">
            Price is what you sell each voucher for; it counts toward your revenue when a customer redeems it. Enter 0
            for free vouchers.
            {ratePrice !== undefined
              ? ` Leave it blank to use your ${mins}-minute rate (${formatPeso(ratePrice)}).`
              : ' No WiFi rate has this length, so enter a price.'}
          </Text>
          <Text variant="caption">
            Speed caps each customer who redeems the voucher. Leave it blank to use the speed of their coin rate.
          </Text>
        </div>
        {error && <span className="text-sm text-danger">{error}</span>}
        {generated && (
          <div className="mt-3">
            <GeneratedSummary g={generated} />
          </div>
        )}
      </Card>

      <Card>
        <Table columns={columns} rows={vouchers} getRowKey={(v) => v.code} emptyMessage="No vouchers yet." />
      </Card>

      <Modal open={qrVoucher !== null} onClose={() => setQrVoucher(null)} title="Voucher QR Code" size="sm">
        {qrVoucher && (
          <div className="flex flex-col items-center gap-3 text-center">
            <QrCode value={voucherUrl(qrVoucher.code)} size={240} label={`QR code for voucher ${qrVoucher.code}`} />
            <span className="font-mono text-2xl font-semibold tracking-wider">{qrVoucher.code}</span>
            <Text variant="body">
              {describe(qrVoucher)} · {priceLabel(qrVoucher, rates)}
            </Text>
            <Text variant="caption">
              The customer connects to the WiFi, then scans this with their phone camera to start the voucher. They can
              also type the code under "Use Voucher".
            </Text>
          </div>
        )}
      </Modal>
    </div>
  )
}
