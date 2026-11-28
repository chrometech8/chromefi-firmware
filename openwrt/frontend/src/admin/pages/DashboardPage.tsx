import { useEffect, useMemo, useState } from 'react'
import { Button, Card, Table, Text, TextField, type TableColumn } from '@ds'
import { getStats, getSystemHealth, getTransactions, resetEarnings, type Stats, type SystemHealth, type Transaction } from '../api.ts'

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <Text variant="caption" muted>
        {label.toUpperCase()}
      </Text>
      <div className="mt-1 font-heading text-xl font-medium text-accent">{value}</div>
    </Card>
  )
}

function HealthTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md border border-border bg-bg px-4 py-3 text-center">
      <Text variant="caption" muted>
        {label.toUpperCase()}
      </Text>
      <div className="mt-1 font-heading text-lg font-medium text-success">{value}</div>
      {sub && (
        <Text variant="caption" muted>
          {sub}
        </Text>
      )}
    </div>
  )
}

function formatUptime(secs: number): string {
  const d = Math.floor(secs / 86400)
  const h = Math.floor((secs % 86400) / 3600)
  const m = Math.floor((secs % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function formatTxRow(t: Transaction) {
  return t.source === 'coin' ? `₱${t.pesos} coin` : `voucher ${t.code}`
}

const txColumns: TableColumn<Transaction & { key: string }>[] = [
  { key: 'key', header: 'Time', render: (t) => new Date(t.epoch * 1000).toLocaleString() },
  { key: 'mac', header: 'Device' },
  { key: 'amount', header: 'Amount', render: formatTxRow },
  { key: 'added_secs', header: 'Credited', render: (t) => `${Math.round(t.added_secs / 60)} min` },
]

export function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [health, setHealth] = useState<SystemHealth | null>(null)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  function refresh() {
    getStats().then(setStats).catch(() => {})
    getSystemHealth().then(setHealth).catch(() => {})
    getTransactions()
      .then((d) => setTransactions(d.transactions))
      .catch(() => {})
  }

  useEffect(() => {
    refresh()
    const id = setInterval(refresh, 5000)
    return () => clearInterval(id)
  }, [])

  async function handleReset() {
    if (!window.confirm('Reset earnings and clear the transaction log?')) return
    await resetEarnings().catch(() => {})
    refresh()
  }

  const filteredTransactions = useMemo(() => {
    if (!fromDate && !toDate) return transactions
    // Date inputs are local-midnight boundaries; "to" is made inclusive of
    // the whole selected day by pushing it to the start of the next one.
    const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : -Infinity
    const toMs = toDate ? new Date(`${toDate}T00:00:00`).getTime() + 86400_000 : Infinity
    return transactions.filter((t) => {
      const ms = t.epoch * 1000
      return ms >= fromMs && ms < toMs
    })
  }, [transactions, fromDate, toDate])

  return (
    <div className="flex flex-col gap-6">
      <Text variant="display">Dashboard</Text>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Active Users" value={String(stats?.active_users ?? 0)} />
        <StatCard label="Today's Earnings" value={`₱${stats?.today_earnings ?? 0}`} />
        <StatCard label="Total Earnings" value={`₱${stats?.total_earnings ?? 0}`} />
        <StatCard label="Transactions" value={String(stats?.transactions ?? 0)} />
      </div>

      <Card>
        <Text variant="title">Board Health</Text>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-3">
          <HealthTile label="Uptime" value={health ? formatUptime(health.uptime_secs) : '-'} />
          <HealthTile
            label="RAM"
            value={health ? `${health.mem_used_pct}%` : '-'}
            sub={health ? `${health.mem_avail_mb} MB available` : undefined}
          />
          <HealthTile
            label="ZRAM"
            value={health ? `${health.zram_used_mb}/${health.zram_total_mb} MB` : '-'}
            sub={health ? `${health.zram_used_pct}% used` : undefined}
          />
          <HealthTile label="Flash" value={health ? `${health.flash_used_mb}/${health.flash_total_mb} MB` : '-'} />
          <HealthTile label="CPU Load" value={health?.cpu_load ?? '-'} />
          <HealthTile label="WiFi Clients" value={String(health?.wifi_clients ?? 0)} />
          <HealthTile label="WAN" value={health?.wan_up ? 'Online' : 'Offline'} />
        </div>
      </Card>

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <Text variant="title">Recent Transactions</Text>
          <Button variant="danger" size="sm" onPress={handleReset}>
            Reset Earnings
          </Button>
        </div>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="w-[160px]">
            <TextField label="From" kind="date" value={fromDate} onChange={setFromDate} />
          </div>
          <div className="w-[160px]">
            <TextField label="To" kind="date" value={toDate} onChange={setToDate} />
          </div>
          {(fromDate || toDate) && (
            <Button
              variant="secondary"
              size="sm"
              onPress={() => {
                setFromDate('')
                setToDate('')
              }}
            >
              Clear filter
            </Button>
          )}
        </div>
        <Table
          columns={txColumns}
          rows={filteredTransactions.map((t, i) => ({ ...t, key: String(i) }))}
          getRowKey={(r) => r.key}
          emptyMessage={fromDate || toDate ? 'No transactions in this date range.' : 'No transactions yet.'}
        />
      </Card>
    </div>
  )
}
