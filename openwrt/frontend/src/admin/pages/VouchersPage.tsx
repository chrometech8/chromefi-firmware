import { useEffect, useState } from 'react'
import { Badge, Button, Card, CopyButton, Modal, Table, Text, TextField, type TableColumn } from '@ds'
import { ApiError } from '../../api.ts'
import { generateVouchers, getVouchers, revokeVoucher, type Voucher } from '../api.ts'
import { QrCode } from '../QrCode.tsx'

// What a voucher's QR opens. Customers scan it once they're on the vendo's
// WiFi; the portal reads ?voucher= and redeems it for them. A fixed address,
// because clients always reach the portal at 10.0.0.1 (see gen-nft.sh), even
// when the admin page itself was opened some other way.
function voucherUrl(code: string) {
  return `http://10.0.0.1/?voucher=${encodeURIComponent(code)}`
}

function describe(v: Voucher) {
  const mins = `${Math.round(v.seconds / 60)} min`
  return v.mbps > 0 ? `${mins} · ${v.mbps} Mbps` : mins
}

export function VouchersPage() {
  const [vouchers, setVouchers] = useState<Voucher[]>([])
  const [minutes, setMinutes] = useState('60')
  const [count, setCount] = useState('1')
  const [mbps, setMbps] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [qrVoucher, setQrVoucher] = useState<Voucher | null>(null)

  function refresh() {
    getVouchers()
      .then((d) => setVouchers(d.vouchers.slice().reverse()))
      .catch(() => {})
  }

  useEffect(refresh, [])

  async function handleGenerate() {
    setError(undefined)
    const mins = parseInt(minutes, 10)
    const cnt = parseInt(count, 10)
    if (!mins || mins <= 0) return setError('Minutes must be positive')
    if (!cnt || cnt <= 0) return setError('Count must be positive')
    let speed = 0
    if (mbps.trim() !== '') {
      speed = Number(mbps)
      if (!Number.isInteger(speed) || speed < 1 || speed > 1000) {
        return setError('Speed must be a whole number from 1 to 1000 Mbps, or blank')
      }
    }

    setBusy(true)
    try {
      await generateVouchers(mins * 60, cnt, speed)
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
          <div className="w-[160px]">
            <TextField label="Speed (Mbps)" value={mbps} onChange={setMbps} placeholder="Rate speed" />
          </div>
          <Button onPress={handleGenerate} loading={busy}>
            Generate
          </Button>
        </div>
        <div className="mt-2">
          <Text variant="caption">
            Speed caps each customer who redeems the voucher. Leave it blank to use the speed of their coin rate.
          </Text>
        </div>
        {error && <span className="text-sm text-danger">{error}</span>}
      </Card>

      <Card>
        <Table columns={columns} rows={vouchers} getRowKey={(v) => v.code} emptyMessage="No vouchers yet." />
      </Card>

      <Modal open={qrVoucher !== null} onClose={() => setQrVoucher(null)} title="Voucher QR Code" size="sm">
        {qrVoucher && (
          <div className="flex flex-col items-center gap-3 text-center">
            <QrCode value={voucherUrl(qrVoucher.code)} size={240} label={`QR code for voucher ${qrVoucher.code}`} />
            <span className="font-mono text-2xl font-semibold tracking-wider">{qrVoucher.code}</span>
            <Text variant="body">{describe(qrVoucher)}</Text>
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
