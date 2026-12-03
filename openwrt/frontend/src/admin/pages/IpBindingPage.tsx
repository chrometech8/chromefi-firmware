import { useEffect, useState } from 'react'
import { Badge, Button, Card, Modal, Select, Spinner, Table, Text, Textarea, TextField, Toggle, type BadgeTone, type TableColumn } from '@ds'
import { ApiError } from '../../api.ts'
import { blockMac, getDevices, removeDevice, saveDevice, unblockMac, type DeviceList, type DeviceRule } from '../api.ts'

// --- helpers ------------------------------------------------------------------

/** "AA-BB-CC-DD-EE-FF", "aabbccddeeff", "aa:bb:..." -> "aa:bb:cc:dd:ee:ff", or '' if it isn't a MAC. */
function normalizeMac(raw: string) {
  const hex = raw.toLowerCase().replace(/[^0-9a-f]/g, '')
  if (hex.length !== 12 || /[^0-9a-f:\-.\s]/i.test(raw.trim())) return ''
  return hex.match(/../g)!.join(':')
}

/** Name and notes can't carry quotes, | or backslashes (the router's file format). */
const cleanText = (s: string) => s.replace(/["|\\]/g, '').trim()

function when(epoch: number) {
  return new Date(epoch * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/** Epoch -> value for <input type="datetime-local"> in this browser's time zone. */
function toLocalInput(epoch: number) {
  const d = new Date(epoch * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

function deviceLabel(d: { name?: string; hostname: string; mac: string }) {
  return d.name || d.hostname || 'Unnamed device'
}

type AccessState = { label: string; tone: BadgeTone }

function accessOf(d: DeviceRule, routerNow: number): AccessState {
  if (!d.allow) return { label: 'Pays as usual', tone: 'neutral' }
  if (!d.allow_until) return { label: 'Always free', tone: 'success' }
  if (d.allow_until <= routerNow) return { label: 'Free access ended', tone: 'warning' }
  return { label: `Free until ${when(d.allow_until)}`, tone: 'success' }
}

// --- device picker (connected devices or a typed MAC) --------------------------

const MANUAL = '__manual'

function DevicePicker({
  list,
  exclude,
  value,
  onChange,
  label,
}: {
  list: DeviceList
  exclude: Set<string>
  value: { pick: string; typed: string }
  onChange: (v: { pick: string; typed: string }) => void
  label: string
}) {
  const options = [
    ...list.leases
      .filter((l) => !exclude.has(l.mac))
      .map((l) => ({ value: l.mac, label: `${l.hostname || 'Unknown device'} · ${l.ip} · ${l.mac}` })),
    { value: MANUAL, label: 'Type a MAC address…', divider: list.leases.length > 0 },
  ]
  return (
    <div className="flex flex-col gap-3">
      <Select label={label} options={options} value={value.pick || undefined} onChange={(v) => onChange({ ...value, pick: v })} placeholder="Choose a connected device" />
      {value.pick === MANUAL && (
        <TextField
          label="MAC address"
          value={value.typed}
          onChange={(v) => onChange({ ...value, typed: v })}
          placeholder="aa:bb:cc:dd:ee:ff"
          hint="Printed on the device's label, or in its WiFi settings. Turn off its “private / random address” for this WiFi, or the MAC changes."
        />
      )}
    </div>
  )
}

const pickedMac = (v: { pick: string; typed: string }) => (v.pick === MANUAL ? normalizeMac(v.typed) : v.pick)

// --- editor -------------------------------------------------------------------

type Ends = 'never' | '1d' | '7d' | '30d' | 'date'
const ENDS_OPTIONS: { value: Ends; label: string }[] = [
  { value: 'never', label: 'No end date' },
  { value: '1d', label: 'For 1 day' },
  { value: '7d', label: 'For 7 days' },
  { value: '30d', label: 'For 30 days' },
  { value: 'date', label: 'Until a date and time…' },
]

function Editor({
  list,
  device,
  onClose,
  onSaved,
}: {
  list: DeviceList
  /** null = adding a new device. */
  device: DeviceRule | null
  onClose: () => void
  onSaved: (l: DeviceList) => void
}) {
  const prefix = list.router_ip.replace(/\d+$/, '')
  const [who, setWho] = useState({ pick: '', typed: '' })
  const [name, setName] = useState(device?.name ?? '')
  const [notes, setNotes] = useState(device?.notes ?? '')
  const [fixed, setFixed] = useState(!!device?.ip)
  const [host, setHost] = useState(device?.ip ? device.ip.slice(device.ip.lastIndexOf('.') + 1) : '')
  const [allow, setAllow] = useState(!!device?.allow)
  const [ends, setEnds] = useState<Ends>(device?.allow && device.allow_until ? 'date' : 'never')
  const [endsAt, setEndsAt] = useState(device?.allow_until ? toLocalInput(device.allow_until) : toLocalInput(Date.now() / 1000 + 86400))
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const mac = device ? device.mac : pickedMac(who)
  const lease = list.leases.find((l) => l.mac === mac)

  // Picking a connected device fills in its name and suggests its current address.
  function pick(v: { pick: string; typed: string }) {
    setWho(v)
    const l = list.leases.find((x) => x.mac === v.pick)
    if (l) {
      if (!name) setName(l.hostname)
      if (!host) setHost(l.ip.slice(l.ip.lastIndexOf('.') + 1))
    }
  }

  async function save() {
    if (!mac) return setError(who.pick === MANUAL ? 'That isn’t a valid MAC address (like aa:bb:cc:dd:ee:ff).' : 'Choose a device first.')
    let ip = ''
    if (fixed) {
      const n = Number(host)
      if (!/^\d{1,3}$/.test(host) || n < 2 || n > 254) return setError('The last number of the fixed IP must be 2 to 254.')
      ip = prefix + n
      if (ip === list.router_ip) return setError(`${ip} is the router itself - pick another.`)
    }
    let allow_until = 0
    if (allow && ends !== 'never') {
      const days = { '1d': 1, '7d': 7, '30d': 30 }[ends as '1d' | '7d' | '30d']
      allow_until = days ? Math.floor(Date.now() / 1000) + days * 86400 : Math.floor(new Date(endsAt).getTime() / 1000)
      if (!Number.isFinite(allow_until) || allow_until <= Date.now() / 1000) return setError('Pick an end time in the future.')
    }
    if (!fixed && !allow && !cleanText(name) && !cleanText(notes))
      return setError('Give it a fixed IP or free access (or at least a name) - otherwise there is nothing to save.')
    setError(undefined)
    setBusy(true)
    try {
      onSaved(await saveDevice({ mac, name: cleanText(name), notes: cleanText(notes), ip, allow: allow ? 1 : 0, allow_until }))
    } catch (err) {
      setError(err instanceof ApiError ? err.message.replace(/^./, (c) => c.toUpperCase()) : 'Save failed - check the router is reachable.')
    } finally {
      setBusy(false)
    }
  }

  const taken = new Set(list.devices.map((d) => d.mac))
  return (
    <Modal
      open
      onClose={onClose}
      title={device ? `Edit ${deviceLabel(device)}` : 'Add a device'}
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
            {device ? 'Save changes' : 'Add device'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        {device ? (
          <div className="rounded-md border border-border bg-bg px-3 py-2 text-sm text-text">
            <span className="font-medium text-text-heading">{device.mac}</span>
            {device.current_ip ? ` · connected now at ${device.current_ip}` : ' · not connected now'}
          </div>
        ) : (
          <DevicePicker list={list} exclude={taken} value={who} onChange={pick} label="Device" />
        )}

        <TextField label="Name" value={name} onChange={setName} placeholder="e.g. CCTV, Staff phone, Printer" />
        <Textarea label="Notes (optional)" value={notes} onChange={setNotes} rows={2} placeholder="Who it belongs to, why it has special rules…" />

        <div className="flex flex-col gap-3 rounded-md border border-border p-4">
          <Toggle
            checked={fixed}
            onChange={setFixed}
            label="Fixed IP address"
            hint="The device always gets the same address - for CCTV, printers, or anything you reach by IP."
          />
          {fixed && (
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-text-heading" htmlFor="ipb-host">
                IP address
              </label>
              <div className="flex items-center gap-1">
                <span className="text-md text-text">{prefix}</span>
                <input
                  id="ipb-host"
                  inputMode="numeric"
                  value={host}
                  onChange={(e) => setHost(e.target.value.replace(/\D/g, '').slice(0, 3))}
                  placeholder="50"
                  className="w-[80px] rounded-md border border-border bg-bg px-3 py-2 text-md text-text-heading outline-none focus:border-accent"
                />
              </div>
              <span className="text-sm text-text">
                {lease && lease.ip !== prefix + Number(host)
                  ? `It's at ${lease.ip} now and moves to the fixed IP the next time it reconnects.`
                  : 'Takes effect the next time the device connects.'}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 rounded-md border border-border p-4">
          <Toggle
            checked={allow}
            onChange={setAllow}
            label="Always allowed (free internet)"
            hint="Skips the portal - no coins or voucher needed, and no speed limit. For staff, CCTV, or your own devices."
          />
          {allow && (
            <div className="flex flex-col gap-3">
              <Select label="How long" options={ENDS_OPTIONS} value={ends} onChange={setEnds} />
              {ends === 'date' && (
                <div className="flex flex-col gap-1">
                  <label className="text-sm font-medium text-text-heading" htmlFor="ipb-ends">
                    Free access ends
                  </label>
                  <input
                    id="ipb-ends"
                    type="datetime-local"
                    value={endsAt}
                    onChange={(e) => setEndsAt(e.target.value)}
                    className="w-fit rounded-md border border-border bg-bg px-3 py-2 text-md text-text-heading outline-none focus:border-accent"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

// --- block a device -----------------------------------------------------------

function BlockForm({ list, onDone }: { list: DeviceList; onDone: () => void }) {
  const [who, setWho] = useState({ pick: '', typed: '' })
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const blocked = new Set(list.blocked.map((b) => b.mac))

  async function block() {
    const mac = pickedMac(who)
    if (!mac) return setError(who.pick === MANUAL ? 'That isn’t a valid MAC address.' : 'Choose a device first.')
    if (!window.confirm(`Block ${mac}? It's disconnected now and can't use the WiFi or coinslot until you unblock it.`)) return
    setError(undefined)
    setBusy(true)
    try {
      await blockMac(mac)
      setWho({ pick: '', typed: '' })
      onDone()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Couldn’t reach the router.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="flex-1">
        <DevicePicker list={list} exclude={blocked} value={who} onChange={setWho} label="Block a device" />
      </div>
      <Button variant="danger" onPress={block} loading={busy}>
        Block
      </Button>
      {error && (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      )}
    </div>
  )
}

// --- page ---------------------------------------------------------------------

export function IpBindingPage() {
  const [list, setList] = useState<DeviceList | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [editing, setEditing] = useState<DeviceRule | 'new' | null>(null)
  const [busyMac, setBusyMac] = useState<string | null>(null)

  function refresh() {
    getDevices()
      .then((l) => {
        setList(l)
        setLoadError(false)
      })
      .catch(() => setLoadError(true))
  }
  useEffect(refresh, [])

  async function remove(d: DeviceRule) {
    if (!window.confirm(`Remove ${deviceLabel(d)}? Its fixed IP and free access end; it pays like everyone else.`)) return
    setBusyMac(d.mac)
    try {
      setList(await removeDevice(d.mac))
    } catch (err) {
      window.alert(err instanceof ApiError ? err.message : 'Couldn’t reach the router.')
    } finally {
      setBusyMac(null)
    }
  }

  async function unblock(mac: string) {
    setBusyMac(mac)
    try {
      await unblockMac(mac)
      refresh()
    } finally {
      setBusyMac(null)
    }
  }

  if (!list) {
    return (
      <div className="flex flex-col gap-6">
        <Text variant="display">IP Binding</Text>
        <Card>{loadError ? <Text variant="body">Couldn’t load devices - check the router is reachable.</Text> : <Spinner />}</Card>
      </div>
    )
  }

  const deviceColumns: TableColumn<DeviceRule>[] = [
    {
      key: 'device',
      header: 'Device',
      render: (d) => (
        <div className="flex flex-col">
          <span className="font-medium text-text-heading">{deviceLabel(d)}</span>
          <span className="text-sm text-text">{d.mac}</span>
        </div>
      ),
    },
    {
      key: 'ip',
      header: 'Fixed IP',
      render: (d) => (
        <div className="flex flex-col">
          <span>{d.ip || '-'}</span>
          {d.ip && d.current_ip && d.current_ip !== d.ip && <span className="text-sm text-text">at {d.current_ip} until it reconnects</span>}
          {!d.ip && d.current_ip && <span className="text-sm text-text">now {d.current_ip}</span>}
        </div>
      ),
    },
    {
      key: 'access',
      header: 'Access',
      render: (d) => {
        const a = accessOf(d, list.now)
        return <Badge tone={a.tone}>{a.label}</Badge>
      },
    },
    { key: 'notes', header: 'Notes', wrap: true, render: (d) => <span className="block min-w-[160px] max-w-[280px]">{d.notes || '-'}</span> },
    {
      key: 'actions',
      header: '',
      srOnly: true,
      render: (d) => (
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onPress={() => setEditing(d)}>
            Edit
          </Button>
          <Button variant="ghost" size="sm" onPress={() => remove(d)} loading={busyMac === d.mac}>
            Remove
          </Button>
        </div>
      ),
    },
  ]

  type Blocked = DeviceList['blocked'][number]
  const blockedColumns: TableColumn<Blocked>[] = [
    {
      key: 'device',
      header: 'Device',
      render: (b) => (
        <div className="flex flex-col">
          <span className="font-medium text-text-heading">{deviceLabel(b)}</span>
          <span className="text-sm text-text">{b.mac}</span>
        </div>
      ),
    },
    { key: 'ip', header: 'Address now', render: (b) => b.current_ip || 'Not connected' },
    {
      key: 'actions',
      header: '',
      srOnly: true,
      render: (b) => (
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onPress={() => unblock(b.mac)} loading={busyMac === b.mac}>
            Unblock
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Text variant="display">IP Binding</Text>
        <Text variant="body">Special rules for particular devices: a fixed IP, free access, or a block.</Text>
      </div>

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col">
            <span className="font-heading text-lg font-semibold text-text-heading">Devices</span>
            <span className="text-sm text-text">Fixed IPs and always-allowed devices (staff, CCTV, your own).</span>
          </div>
          <Button onPress={() => setEditing('new')}>Add device</Button>
        </div>
        <Table columns={deviceColumns} rows={list.devices} getRowKey={(d) => d.mac} emptyMessage="No devices yet - add one to give it a fixed IP or free access." />
      </Card>

      <Card>
        <div className="mb-4 flex flex-col">
          <span className="font-heading text-lg font-semibold text-text-heading">Blocked devices</span>
          <span className="text-sm text-text">Can’t use the WiFi or the coinslot at all. Also blockable from Connected Users.</span>
        </div>
        <div className="flex flex-col gap-4">
          <Table columns={blockedColumns} rows={list.blocked} getRowKey={(b) => b.mac} emptyMessage="No blocked devices." />
          <BlockForm list={list} onDone={refresh} />
        </div>
      </Card>

      {editing && (
        <Editor
          list={list}
          device={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(l) => {
            setList(l)
            setEditing(null)
          }}
        />
      )}
    </div>
  )
}
