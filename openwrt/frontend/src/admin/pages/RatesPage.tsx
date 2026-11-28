import { useEffect, useState } from 'react'
import { Button, Card, Table, Text, TextField, type TableColumn } from '@ds'
import { ApiError } from '../../api.ts'
import { getRates, saveRates, type Rate } from '../api.ts'

type EditableRate = { amount: string; minutes: string; mbps: string }

function toEditable(r: Rate): EditableRate {
  return { amount: String(r.amount), minutes: String(r.minutes), mbps: String(r.mbps) }
}

export function RatesPage() {
  const [rows, setRows] = useState<EditableRate[]>([])
  const [error, setError] = useState<string | undefined>(undefined)
  const [message, setMessage] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)

  function refresh() {
    getRates()
      .then((d) => setRows(d.rates.slice().sort((a, b) => a.amount - b.amount).map(toEditable)))
      .catch(() => {})
  }

  useEffect(refresh, [])

  function updateRow(i: number, field: keyof EditableRate, value: string) {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)))
  }

  function addRow() {
    setRows((prev) => [...prev, { amount: '', minutes: '', mbps: '' }])
  }

  function removeRow(i: number) {
    setRows((prev) => prev.filter((_, idx) => idx !== i))
  }

  async function handleSave() {
    setError(undefined)
    setMessage(undefined)

    const parsed: Rate[] = []
    for (const r of rows) {
      const amount = parseInt(r.amount, 10)
      const minutes = parseInt(r.minutes, 10)
      const mbps = parseInt(r.mbps, 10)
      if (!amount || amount <= 0 || !minutes || minutes <= 0 || !mbps || mbps <= 0) {
        return setError('Every tier needs a positive whole-number price, minutes and speed.')
      }
      parsed.push({ amount, minutes, mbps })
    }
    if (parsed.length === 0) return setError('At least one rate tier is required.')
    const amounts = new Set(parsed.map((r) => r.amount))
    if (amounts.size !== parsed.length) return setError('Each coin amount can only have one tier.')

    setBusy(true)
    try {
      const result = await saveRates(parsed)
      setRows(result.rates.slice().sort((a, b) => a.amount - b.amount).map(toEditable))
      setMessage('Saved - new sessions pick up these rates immediately.')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Save failed')
    } finally {
      setBusy(false)
    }
  }

  const columns: TableColumn<EditableRate & { index: number }>[] = [
    {
      key: 'amount',
      header: 'Coin Amount (pesos)',
      render: (r) => <TextField label="" value={r.amount} onChange={(v) => updateRow(r.index, 'amount', v)} />,
    },
    {
      key: 'minutes',
      header: 'Minutes Granted',
      render: (r) => <TextField label="" value={r.minutes} onChange={(v) => updateRow(r.index, 'minutes', v)} />,
    },
    {
      key: 'mbps',
      header: 'Speed (Mbps)',
      render: (r) => <TextField label="" value={r.mbps} onChange={(v) => updateRow(r.index, 'mbps', v)} />,
    },
    {
      key: 'actions',
      header: '',
      srOnly: true,
      render: (r) => (
        <Button variant="danger" size="sm" onPress={() => removeRow(r.index)}>
          Remove
        </Button>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <Text variant="display">WiFi Rates</Text>
      <Text variant="caption" muted>
        Each coin denomination grants its own time and speed. A customer's speed cap tracks the richest tier their
        cumulative coins this session have reached - e.g. inserting 5 then another 5 pesos gets the 10-peso tier's
        speed, not two separate 5-peso periods.
      </Text>

      <Card>
        <Table
          columns={columns}
          rows={rows.map((r, index) => ({ ...r, index }))}
          getRowKey={(r) => String(r.index)}
          emptyMessage="No rate tiers configured."
        />
        <div className="mt-4 flex items-center gap-3">
          <Button variant="secondary" onPress={addRow}>
            Add Tier
          </Button>
          <Button onPress={handleSave} loading={busy}>
            Save
          </Button>
          {message && <span className="text-sm text-success">{message}</span>}
          {error && <span className="text-sm text-danger">{error}</span>}
        </div>
      </Card>
    </div>
  )
}
