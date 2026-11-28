import { useEffect, useState } from 'react'
import { Badge, Button, Card, CopyButton, Table, Text, TextField, type TableColumn } from '@ds'
import { ApiError } from '../../api.ts'
import { generateVouchers, getVouchers, revokeVoucher, type Voucher } from '../api.ts'

export function VouchersPage() {
  const [vouchers, setVouchers] = useState<Voucher[]>([])
  const [minutes, setMinutes] = useState('60')
  const [count, setCount] = useState('1')
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)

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

    setBusy(true)
    try {
      await generateVouchers(mins * 60, cnt)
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
    { key: 'minutes', header: 'Value', render: (v) => `${Math.round(v.seconds / 60)} min` },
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
          <Button onPress={handleGenerate} loading={busy}>
            Generate
          </Button>
        </div>
        {error && <span className="text-sm text-danger">{error}</span>}
      </Card>

      <Card>
        <Table columns={columns} rows={vouchers} getRowKey={(v) => v.code} emptyMessage="No vouchers yet." />
      </Card>
    </div>
  )
}
