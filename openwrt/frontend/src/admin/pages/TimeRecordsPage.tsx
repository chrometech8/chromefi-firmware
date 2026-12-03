import { useEffect, useState } from 'react'
import { Button, Card, Spinner, Table, Text, type TableColumn } from '@ds'
import { ApiError } from '../../api.ts'
import { deleteTime, getTimeRecords, type TimeRecord, type TimeRecords } from '../api.ts'
import { formatAgo, formatPeso } from '../dashboard/model.ts'
import { Metric } from '../dashboard/parts.tsx'

type Kind = 'active' | 'paused'
type PausedRecord = TimeRecords['paused'][number]

/** "1h 05m 09s" / "4m 09s": exact, since this page is the record of it. */
function clock(secs: number) {
  const s = Math.max(0, Math.floor(secs))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m ${r}s` : `${m}m ${r}s`
}

function Device({ r }: { r: TimeRecord }) {
  return (
    <div className="flex flex-col">
      <span className="font-medium text-text-heading">{r.name || r.mac}</span>
      {r.name && <span className="text-sm opacity-70">{r.mac}</span>}
    </div>
  )
}

export function TimeRecordsPage() {
  const [data, setData] = useState<TimeRecords | null>(null)
  const [fetchedAt, setFetchedAt] = useState(Date.now())
  const [tick, setTick] = useState(Date.now())
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string>()

  function show(d: TimeRecords) {
    setData(d)
    setFetchedAt(Date.now())
    setLoadError(null)
  }

  function refresh() {
    getTimeRecords()
      .then(show)
      .catch((err) => setLoadError(err instanceof ApiError ? err.message : 'the router didn’t answer'))
  }

  useEffect(() => {
    refresh()
    const poll = setInterval(refresh, 5000)
    const t = setInterval(() => setTick(Date.now()), 1000)
    return () => {
      clearInterval(poll)
      clearInterval(t)
    }
  }, [])

  async function remove(r: TimeRecord, kind: Kind, left: number) {
    const who = r.name ? `${r.name} (${r.mac})` : r.mac
    const what = kind === 'active' ? 'Their internet stops right away.' : 'They can no longer resume it.'
    if (!window.confirm(`Delete ${clock(left)} of ${kind} time from ${who}? ${what} This can’t be undone.`)) return
    setBusy(`${kind}:${r.mac}`)
    setError(undefined)
    try {
      show(await deleteTime(r.mac, kind))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t go through - check the router is reachable.')
    } finally {
      setBusy(null)
    }
  }

  if (!data) {
    if (!loadError) return <Spinner fullPage />
    return (
      <div className="flex flex-col items-start gap-3">
        <Text variant="body">Couldn’t load time records ({loadError}).</Text>
        <Button variant="secondary" onPress={refresh}>
          Try again
        </Button>
      </div>
    )
  }

  // Active time counts down between polls; paused time doesn't run.
  const elapsed = Math.max(0, (tick - fetchedAt) / 1000)
  const active = data.active
    .map((r) => ({ ...r, remaining_secs: Math.max(0, r.remaining_secs - elapsed) }))
    .sort((a, b) => b.remaining_secs - a.remaining_secs)
  const paused = data.paused.slice().sort((a, b) => b.paused_at - a.paused_at)
  const now = data.now + elapsed
  const activeTotal = active.reduce((a, r) => a + r.remaining_secs, 0)
  const pausedTotal = paused.reduce((a, r) => a + r.remaining_secs, 0)

  const deleteButton = (r: TimeRecord, kind: Kind) => (
    <div className="flex justify-end">
      <Button variant="danger" size="sm" loading={busy === `${kind}:${r.mac}`} onPress={() => remove(r, kind, r.remaining_secs)}>
        Delete time
      </Button>
    </div>
  )

  const activeColumns: TableColumn<TimeRecord>[] = [
    { key: 'device', header: 'Device', render: (r) => <Device r={r} /> },
    { key: 'ip', header: 'IP Address', render: (r) => r.ip || '-' },
    { key: 'remaining', header: 'Time Left', render: (r) => <span className="tabular-nums">{clock(r.remaining_secs)}</span> },
    { key: 'pesos', header: 'Paid', render: (r) => (r.pesos > 0 ? formatPeso(r.pesos) : 'Voucher') },
    { key: 'actions', header: '', srOnly: true, render: (r) => deleteButton(r, 'active') },
  ]
  const pausedColumns: TableColumn<PausedRecord>[] = [
    { key: 'device', header: 'Device', render: (r) => <Device r={r} /> },
    { key: 'remaining', header: 'Time Saved', render: (r) => <span className="tabular-nums">{clock(r.remaining_secs)}</span> },
    { key: 'paused_at', header: 'Paused', render: (r) => formatAgo(now - r.paused_at) },
    {
      key: 'expires',
      header: 'Forfeited In',
      render: (r) => {
        const left = r.paused_at + data.pause_max_secs - now
        return left > 86400 ? `${Math.floor(left / 86400)} days` : clock(left)
      },
    },
    { key: 'pesos', header: 'Paid', render: (r) => (r.pesos > 0 ? formatPeso(r.pesos) : 'Voucher') },
    { key: 'actions', header: '', srOnly: true, render: (r) => deleteButton(r, 'paused') },
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Text variant="display">Time Records</Text>
        <Text variant="body">
          Every device with time on this router. Time left is saved to the router’s storage every few minutes and before
          a reboot or firmware update, so a power cut or update doesn’t wipe it. Paused time is kept for{' '}
          {Math.round(data.pause_max_secs / 86400)} days.
        </Text>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="Active devices" value={active.length} />
        <Metric label="Active time left" value={clock(activeTotal)} />
        <Metric label="Paused devices" value={`${paused.length} · ${clock(pausedTotal)}`} />
        <Metric
          label="Last saved"
          value={data.saved_at ? formatAgo(now - data.saved_at) : 'Not yet'}
          hint="When active time was last copied to storage (survives a power cut)"
        />
      </div>

      {error && <Text variant="body">{error}</Text>}

      <Card>
        <div className="flex flex-col gap-3">
          <Text variant="title">Active time</Text>
          <Table columns={activeColumns} rows={active} getRowKey={(r) => r.mac} emptyMessage="No device has time running." />
        </div>
      </Card>

      <Card>
        <div className="flex flex-col gap-3">
          <Text variant="title">Paused time</Text>
          <Table columns={pausedColumns} rows={paused} getRowKey={(r) => r.mac} emptyMessage="No paused time." />
        </div>
      </Card>
    </div>
  )
}
