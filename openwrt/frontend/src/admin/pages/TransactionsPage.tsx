import { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card, Select, Table, Text, TextField, type TableColumn } from '@ds'
import { getCampaigns, getRates, getTransactions, resetEarnings, type Transaction } from '../api.ts'
import { formatLength, formatPeso } from '../dashboard/model.ts'

// How far back the page loads. The router lists them in one request;
// more than this and a busy year would make it slow to open.
const LOAD_LIMIT = 1000

type TypeFilter = 'all' | 'coin' | 'voucher'

export function TransactionsPage() {
  const [rows, setRows] = useState<Transaction[]>([])
  const [priceForSecs, setPriceForSecs] = useState(new Map<number, number>())
  const [campaignNames, setCampaignNames] = useState(new Map<number, string>())
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [type, setType] = useState<TypeFilter>('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  function refresh() {
    setLoading(true)
    Promise.all([getTransactions(LOAD_LIMIT), getRates(), getCampaigns().catch(() => ({ campaigns: [] }))])
      .then(([tx, rates, camps]) => {
        setRows(tx.transactions)
        setPriceForSecs(new Map(rates.rates.map((r) => [r.minutes * 60, r.amount])))
        setCampaignNames(new Map(camps.campaigns.map((c) => [c.id, c.name])))
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }

  useEffect(refresh, [])

  async function handleReset() {
    if (!window.confirm('Reset earnings and clear the whole transaction log? This can’t be undone.')) return
    await resetEarnings().catch(() => {})
    refresh()
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^#0*/, '')
    // Date inputs are the browser's local midnight; "to" includes the whole day.
    const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : -Infinity
    const toMs = toDate ? new Date(`${toDate}T00:00:00`).getTime() + 86400_000 : Infinity
    return rows.filter((t) => {
      if (type !== 'all' && t.source !== type) return false
      const ms = t.epoch * 1000
      if (ms < fromMs || ms >= toMs) return false
      if (!q) return true
      const tag = t.source === 'voucher' ? t.code : t.campaign ? (campaignNames.get(t.campaign) ?? '') : ''
      const hay = [String(t.id), t.mac, tag.toLowerCase()].join(' ')
      return hay.includes(q)
    })
  }, [rows, search, type, fromDate, toDate, campaignNames])

  /** A promo payment's campaign name ("Promo" if it has since been deleted). */
  const promoName = (t: Transaction) =>
    t.source === 'coin' && t.campaign ? (campaignNames.get(t.campaign) ?? 'Promo') : null

  const total = filtered.reduce((s, t) => s + (t.source === 'coin' ? t.pesos : 0), 0)

  const columns: TableColumn<Transaction>[] = [
    { key: 'id', header: 'ID', render: (t) => <span className="font-mono">#{String(t.id).padStart(6, '0')}</span> },
    { key: 'epoch', header: 'Date & time', render: (t) => new Date(t.epoch * 1000).toLocaleString() },
    {
      key: 'amount',
      header: 'Amount',
      render: (t) => {
        if (t.source === 'coin') return formatPeso(t.pesos)
        if (t.price !== null) return formatPeso(t.price)
        const p = priceForSecs.get(t.added_secs)
        return p ? `≈ ${formatPeso(p)}` : '-'
      },
    },
    {
      key: 'source',
      header: 'Payment',
      render: (t) => {
        if (t.source === 'voucher')
          return (
            <span>
              Voucher <span className="font-mono">{t.code}</span>
            </span>
          )
        const promo = promoName(t)
        return promo ? (
          <span className="flex flex-wrap items-center gap-2">
            Coin <Badge tone="accent">{promo}</Badge>
          </span>
        ) : (
          'Coin'
        )
      },
    },
    { key: 'added_secs', header: 'Time given', render: (t) => formatLength(t.added_secs) },
    { key: 'mac', header: 'Device', render: (t) => <span className="font-mono">{t.mac}</span> },
    {
      key: 'status',
      header: 'Status',
      render: (t) => <Badge tone="success">{t.source === 'coin' ? 'Paid' : 'Redeemed'}</Badge>,
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="display">Transactions</Text>
        <Button variant="danger" size="sm" onPress={handleReset}>
          Reset Earnings
        </Button>
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="w-[260px]">
            <TextField label="Search" value={search} onChange={setSearch} placeholder="ID, device MAC or voucher code" />
          </div>
          <div className="w-[160px]">
            <Select
              label="Payment"
              value={type}
              onChange={(v) => setType(v as TypeFilter)}
              options={[
                { value: 'all', label: 'All' },
                { value: 'coin', label: 'Coins' },
                { value: 'voucher', label: 'Vouchers' },
              ]}
            />
          </div>
          <div className="w-[160px]">
            <TextField label="From" kind="date" value={fromDate} onChange={setFromDate} />
          </div>
          <div className="w-[160px]">
            <TextField label="To" kind="date" value={toDate} onChange={setToDate} />
          </div>
          {(search || type !== 'all' || fromDate || toDate) && (
            <Button
              variant="secondary"
              size="sm"
              onPress={() => {
                setSearch('')
                setType('all')
                setFromDate('')
                setToDate('')
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
        <div className="mb-3 text-sm text-text">
          {loading
            ? 'Loading...'
            : `${filtered.length} of the last ${rows.length} transactions · ${formatPeso(total)} in coins`}
        </div>
        <Table
          columns={columns}
          rows={filtered}
          getRowKey={(t) => String(t.id)}
          emptyMessage={rows.length === 0 ? 'No transactions yet.' : 'Nothing matches these filters.'}
          stickyHeader
        />
      </Card>
    </div>
  )
}
