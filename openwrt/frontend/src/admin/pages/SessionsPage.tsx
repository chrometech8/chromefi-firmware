import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, Table, Text, type TableColumn } from '@ds'
import { blockMac, endSession, getSessions, unblockMac, type Session } from '../api.ts'

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

type DisplaySession = Session & { confirmed_active: boolean }

export function SessionsPage() {
  // Same approach as the client portal's own countdown: each device gets
  // an anchor {remaining, at} that a 1s tick counts down from locally, so
  // the display doesn't sit frozen for a whole poll interval. The anchor
  // is only replaced when the server's figure actually disagrees with
  // what's been predicted locally by more than a second - the server's
  // number is always a little stale by the time it arrives (network
  // latency), so resyncing on every single poll would visibly stall the
  // countdown for an instant each time instead of ticking smoothly, and
  // would also fall out of step with the portal's own identical logic.
  const [sessions, setSessions] = useState<Session[]>([])
  const [tick, setTick] = useState(Date.now())
  const [busyMac, setBusyMac] = useState<string | null>(null)
  const anchorsRef = useRef<Record<string, { remaining: number; at: number }>>({})

  function refresh() {
    getSessions()
      .then((d) => {
        const now = Date.now()
        const anchors = anchorsRef.current
        const seen = new Set<string>()
        for (const s of d.sessions) {
          seen.add(s.mac)
          const anchor = anchors[s.mac]
          const predicted = anchor ? Math.max(0, anchor.remaining - (now - anchor.at) / 1000) : -1
          if (!anchor || Math.abs(s.remaining_secs - predicted) > 1) {
            anchors[s.mac] = { remaining: s.remaining_secs, at: now }
          }
        }
        for (const mac of Object.keys(anchors)) {
          if (!seen.has(mac)) delete anchors[mac]
        }
        setSessions(d.sessions)
      })
      .catch(() => {})
  }

  useEffect(() => {
    refresh()
    const pollId = setInterval(refresh, 2000)
    const tickId = setInterval(() => setTick(Date.now()), 1000)
    return () => {
      clearInterval(pollId)
      clearInterval(tickId)
    }
  }, [])

  async function handleEnd(mac: string) {
    if (!window.confirm(`End this device's session now? They'll be disconnected immediately.`)) return
    setBusyMac(mac)
    try {
      await endSession(mac)
      refresh()
    } finally {
      setBusyMac(null)
    }
  }

  async function handleToggleBlock(s: Session) {
    if (!s.blocked && !window.confirm(`Block ${s.mac}? They won't be able to use the WiFi or coinslot at all until unblocked.`)) return
    setBusyMac(s.mac)
    try {
      await (s.blocked ? unblockMac(s.mac) : blockMac(s.mac))
      refresh()
    } finally {
      setBusyMac(null)
    }
  }

  const displaySessions: DisplaySession[] = sessions.map((s) => {
    const anchor = anchorsRef.current[s.mac]
    const confirmed_active = s.remaining_secs > 0
    if (!anchor) return { ...s, confirmed_active }
    const elapsed = Math.floor((tick - anchor.at) / 1000)
    return { ...s, remaining_secs: Math.max(0, anchor.remaining - elapsed), confirmed_active }
  })

  const columns: TableColumn<DisplaySession>[] = [
    { key: 'mac', header: 'MAC Address' },
    { key: 'ip', header: 'IP Address' },
    {
      key: 'status',
      header: 'Status',
      // Driven by the last server-confirmed value, never the locally-ticked
      // one - ticking can reach 0 a moment before the server actually does
      // (clock drift), which would otherwise flip this badge to "Free" for
      // an instant before the next poll flips it back.
      render: (s) =>
        s.blocked ? (
          <Badge tone="danger">Blocked</Badge>
        ) : (
          <Badge tone={s.confirmed_active ? 'success' : 'neutral'}>{s.confirmed_active ? 'Active' : 'Free'}</Badge>
        ),
    },
    {
      key: 'remaining_secs',
      header: 'Time Remaining',
      render: (s) => `${Math.floor(s.remaining_secs / 60)}m ${s.remaining_secs % 60}s`,
    },
    { key: 'speed', header: 'Speed', render: (s) => (s.mbps > 0 ? `${s.mbps} Mbps` : '-') },
    {
      key: 'data_usage',
      header: 'Data Usage',
      render: (s) => `↑ ${formatBytes(s.upload_bytes)}  ↓ ${formatBytes(s.download_bytes)}`,
    },
    {
      key: 'actions',
      header: '',
      srOnly: true,
      render: (s) => (
        <div className="flex justify-end gap-2">
          <Button variant="danger" size="sm" onPress={() => handleEnd(s.mac)} loading={busyMac === s.mac} disabled={!s.confirmed_active}>
            End Session
          </Button>
          <Button variant="secondary" size="sm" onPress={() => handleToggleBlock(s)} loading={busyMac === s.mac}>
            {s.blocked ? 'Unblock' : 'Block'}
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <Text variant="display">Sessions</Text>
      <Card>
        <Table columns={columns} rows={displaySessions} getRowKey={(s) => s.mac} emptyMessage="No connected devices." />
      </Card>
    </div>
  )
}
