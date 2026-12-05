import { useEffect, useState, type ReactNode } from 'react'
import { Alert, Badge, Button, Card, CopyButton, Select, Spinner, Table, Text, TextField, type TableColumn } from '@ds'
import { ApiError } from '../../api.ts'
import {
  getNetwork,
  netAction,
  netCheck,
  netDns,
  netPing,
  type CheckStep,
  type DhcpLease,
  type NetInterface,
  type NetworkInfo,
} from '../api.ts'
import { formatBytes, formatDuration } from '../dashboard/model.ts'
import { Metric, ToneIcon } from '../dashboard/parts.tsx'

// Any OpenWrt WAN protocol; unknown ones show as their own name.
const PROTO: Record<string, string> = {
  dhcp: 'Automatic (DHCP)',
  static: 'Static IP',
  pppoe: 'PPPoE (ISP login)',
  pppoa: 'PPPoA (ISP login)',
  dhcpv6: 'IPv6 (DHCPv6)',
  qmi: 'Mobile data (QMI)',
  mbim: 'Mobile data (MBIM)',
  ncm: 'Mobile data (NCM)',
  '3g': 'Mobile data (3G)',
  modemmanager: 'Mobile data',
  wireguard: 'WireGuard tunnel',
  relay: 'Relay',
}
const protoLabel = (p: string) => PROTO[p] ?? (p ? p.toUpperCase() : 'Not set up')

const LINK: Record<NetworkInfo['wan']['link'], { label: string; on: string; off: string }> = {
  ethernet: { label: 'Cable', on: 'Plugged in', off: 'Not plugged in' },
  wifi: { label: 'Upstream WiFi', on: 'Connected', off: 'Not connected' },
  usb: { label: 'USB modem / phone', on: 'Connected', off: 'Not connected' },
  unknown: { label: 'Link', on: 'Up', off: 'Unknown' },
}

const ADDR_CLASS: Record<NetworkInfo['wan']['class'], string> = {
  private: 'Private (behind the modem’s router)',
  cgnat: 'Shared by the ISP (CGNAT)',
  public: 'Public',
  none: '',
}

const KIND: Record<NetInterface['kind'], string> = {
  wan: 'WAN port (upstream)',
  wanlink: 'Internet link',
  lan: 'LAN port',
  bridge: 'Customer network',
  wifi: 'WiFi',
  other: 'Other',
}

const LEASE_STATUS: Record<DhcpLease['status'], { label: string; tone: 'success' | 'warning' | 'accent' | 'neutral' }> = {
  active: { label: 'Has time', tone: 'success' },
  paused: { label: 'Paused', tone: 'warning' },
  coinslot: { label: 'Coinslot', tone: 'accent' },
  none: { label: 'No time', tone: 'neutral' },
}

function errText(err: unknown, fallback = 'the router didn’t answer') {
  return err instanceof ApiError ? err.message : fallback
}

/** Label/value rows for the WAN and LAN cards. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-text opacity-80">{k}</dt>
          <dd className="break-all font-medium text-text-heading">{v || '-'}</dd>
        </div>
      ))}
    </dl>
  )
}

function Mono({ children }: { children: string }) {
  return <span className="font-mono">{children}</span>
}

function PortalRow({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <li className="flex items-start gap-3 py-2">
      <ToneIcon tone={ok ? 'good' : 'critical'} className="mt-[2px] size-[20px]" />
      <div className="flex flex-col">
        <span className="font-medium text-text-heading">{label}</span>
        <span className="text-sm text-text opacity-80">{detail}</span>
      </div>
    </li>
  )
}

function StepRow({ s }: { s: CheckStep }) {
  return (
    <li className="flex items-start gap-3 py-2">
      <ToneIcon tone={s.ok === null ? 'info' : s.ok ? 'good' : 'critical'} className="mt-[2px] size-[20px]" />
      <div className="flex flex-col">
        <span className="font-medium text-text-heading">{s.label}</span>
        <span className="text-sm text-text opacity-80">{s.detail}</span>
      </div>
    </li>
  )
}

type Tool = 'ping' | 'dns'

/** Full check, plus ping / DNS lookup on any host. */
function Diagnostics({ gateway }: { gateway: string }) {
  const [steps, setSteps] = useState<CheckStep[] | null>(null)
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState<string>()

  const [tool, setTool] = useState<Tool>('ping')
  const [target, setTarget] = useState('8.8.8.8')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; summary: string; output: string } | null>(null)
  const [toolError, setToolError] = useState<string>()

  async function runCheck() {
    setChecking(true)
    setCheckError(undefined)
    setSteps(null)
    try {
      setSteps((await netCheck()).steps)
    } catch (err) {
      setCheckError(errText(err))
    } finally {
      setChecking(false)
    }
  }

  async function runTool() {
    const t = target.trim()
    setRunning(true)
    setToolError(undefined)
    setResult(null)
    try {
      if (tool === 'ping') {
        const r = await netPing(t)
        setResult({
          ok: r.ok,
          summary: r.ok ? `${t} answered: ${r.loss_pct}% loss, ${r.avg_ms} ms average` : `${t} didn’t answer`,
          output: r.output,
        })
      } else {
        const r = await netDns(t)
        setResult({
          ok: r.ok,
          summary: r.ok ? `${t} is ${[...r.addresses].sort((a, b) => Number(a.includes(':')) - Number(b.includes(':'))).join(', ')}` : `${t} didn’t resolve`,
          output: r.output,
        })
      }
    } catch (err) {
      setToolError(errText(err))
    } finally {
      setRunning(false)
    }
  }

  const failed = steps?.find((s) => s.ok === false)

  return (
    <Card>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col">
            <Text variant="title">Diagnostics</Text>
            <span className="text-sm text-text opacity-80">
              Checks each link from the router to the internet, in order. Works with any ISP or upstream: cable modem, PPPoE, mobile data or upstream WiFi. Usually a few seconds; up to a minute when something is down.
            </span>
          </div>
          <Button onPress={runCheck} loading={checking}>
            Run network check
          </Button>
        </div>
        {checkError && <Alert tone="danger">Couldn’t run the check ({checkError}).</Alert>}
        {steps && (
          <>
            <Alert tone={failed ? 'danger' : 'success'}>
              {failed ? `Problem found at “${failed.label}”: ${failed.detail}.` : 'Everything checks out: the router is online.'}
            </Alert>
            <ul className="divide-y divide-border">
              {steps.map((s) => (
                <StepRow key={s.key} s={s} />
              ))}
            </ul>
          </>
        )}

        <div className="border-t border-border pt-4">
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
            <Select
              label="Test"
              value={tool}
              onChange={(v) => setTool(v)}
              options={[
                { value: 'ping', label: 'Ping' },
                { value: 'dns', label: 'DNS lookup' },
              ]}
            />
            <TextField
              label={tool === 'ping' ? 'Host or IP address' : 'Host name'}
              value={target}
              onChange={setTarget}
              placeholder={tool === 'ping' ? '8.8.8.8' : 'google.com'}
            />
            <Button variant="secondary" onPress={runTool} loading={running} disabled={!target.trim()}>
              Run
            </Button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-sm">
            {[
              ...(gateway ? [{ t: gateway, label: 'Gateway' }] : []),
              { t: '8.8.8.8', label: 'Google DNS' },
              { t: 'google.com', label: 'google.com' },
            ].map((q) => (
              <button
                key={q.t}
                type="button"
                className="cursor-pointer rounded-full border border-border px-3 py-[2px] text-text hover:border-accent hover:text-accent"
                onClick={() => setTarget(q.t)}
              >
                {q.label}
              </button>
            ))}
          </div>
          {toolError && (
            <div className="mt-3">
              <Alert tone="danger">{toolError}</Alert>
            </div>
          )}
          {result && (
            <div className="mt-3 flex flex-col gap-2">
              <Alert tone={result.ok ? 'success' : 'danger'}>{result.summary}</Alert>
              <pre className="max-h-[256px] overflow-auto rounded-md border border-border bg-bg p-3 font-mono text-xs text-text">
                {result.output}
              </pre>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}

export function NasPage() {
  const [data, setData] = useState<NetworkInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string }>()

  function refresh() {
    getNetwork()
      .then((d) => {
        setData(d)
        setLoadError(null)
      })
      .catch((err) => setLoadError(errText(err)))
  }

  useEffect(() => {
    refresh()
    const poll = setInterval(refresh, 10000)
    return () => clearInterval(poll)
  }, [])

  async function act(action: 'renew-wan' | 'restart-dns' | 'reload-portal', confirmText: string, done: string) {
    if (!window.confirm(confirmText)) return
    setBusy(action)
    setNotice(undefined)
    try {
      await netAction(action)
      setNotice({ tone: 'success', text: done })
      setTimeout(refresh, action === 'renew-wan' ? 4000 : 1000)
    } catch (err) {
      setNotice({ tone: 'danger', text: errText(err, 'That didn’t go through - check the router is reachable.') })
    } finally {
      setBusy(null)
    }
  }

  if (!data) {
    if (!loadError) return <Spinner fullPage />
    return (
      <div className="flex flex-col items-start gap-3">
        <Text variant="body">Couldn’t load the network status ({loadError}).</Text>
        <Button variant="secondary" onPress={refresh}>
          Try again
        </Button>
      </div>
    )
  }

  const { wan, lan, portal } = data
  const portalOk = portal.firewall && portal.guard && portal.dns
  const leases = data.leases.slice().sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }))

  const ifaceColumns: TableColumn<NetInterface>[] = [
    {
      key: 'name',
      header: 'Interface',
      render: (r) => (
        <div className="flex flex-col">
          <span className="font-medium text-text-heading">{r.kind === 'wifi' && r.ssid ? r.ssid : KIND[r.kind]}</span>
          <span className="text-sm opacity-70">
            {r.name}
            {r.kind === 'wifi' ? ' · WiFi' : ''}
          </span>
        </div>
      ),
    },
    {
      key: 'state',
      header: 'Status',
      render: (r) => <Badge tone={r.state === 'up' ? 'success' : 'danger'}>{r.state === 'up' ? 'Up' : r.state === 'down' ? 'Down' : r.state}</Badge>,
    },
    { key: 'speed', header: 'Link', render: (r) => (r.speed_mbps > 0 ? `${r.speed_mbps} Mbps` : '-') },
    { key: 'rx', header: 'Received', render: (r) => <span className="tabular-nums">{formatBytes(r.rx_bytes)}</span> },
    { key: 'tx', header: 'Sent', render: (r) => <span className="tabular-nums">{formatBytes(r.tx_bytes)}</span> },
    { key: 'mac', header: 'MAC', render: (r) => <Mono>{r.mac}</Mono> },
  ]

  const leaseColumns: TableColumn<DhcpLease>[] = [
    {
      key: 'device',
      header: 'Device',
      render: (r) => (
        <div className="flex flex-col">
          <span className="font-medium text-text-heading">{r.name || r.hostname || 'Unnamed device'}</span>
          <span className="font-mono text-sm opacity-70">{r.mac}</span>
        </div>
      ),
    },
    { key: 'ip', header: 'IP Address', render: (r) => <Mono>{r.ip}</Mono> },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <div className="flex flex-wrap gap-1">
          <Badge tone={LEASE_STATUS[r.status].tone}>{LEASE_STATUS[r.status].label}</Badge>
          {r.bound && <Badge tone="neutral">IP Binding</Badge>}
        </div>
      ),
    },
    {
      key: 'expires',
      header: 'Lease Ends In',
      render: (r) => (r.expires > data.now ? formatDuration(r.expires - data.now) : 'Expired'),
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Text variant="display">NAS Management</Text>
        <Text variant="body">
          The router’s network in one place: the internet connection (from any ISP modem, PPPoE, mobile data or
          upstream WiFi), the customer network, and the portal. Use the network check when customers say there’s no
          internet.
        </Text>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric
          label="Internet line"
          value={
            <span className="flex items-center gap-2">
              <ToneIcon tone={wan.up ? 'good' : 'critical'} />
              {wan.up ? 'Connected' : 'Down'}
            </span>
          }
        />
        <Metric label="WAN address" value={wan.ip || '-'} />
        <Metric label="Devices on the network" value={data.leases.length} hint="DHCP leases handed out by the router" />
        <Metric
          label="Portal"
          value={
            <span className="flex items-center gap-2">
              <ToneIcon tone={portalOk ? 'good' : 'critical'} />
              {portalOk ? 'Working' : 'Needs attention'}
            </span>
          }
        />
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Text variant="title">Internet (WAN)</Text>
              <Badge tone={wan.up ? 'success' : 'danger'}>{wan.up ? 'Connected' : 'Down'}</Badge>
            </div>
            <Facts
              rows={[
                ['Connection type', protoLabel(wan.proto)],
                [
                  LINK[wan.link].label,
                  wan.carrier
                    ? `${LINK[wan.link].on}${wan.speed_mbps > 0 ? ` · ${wan.speed_mbps} Mbps` : ''}`
                    : LINK[wan.link].off,
                ],
                ['IP address', wan.ip && <Mono>{`${wan.ip}/${wan.mask}`}</Mono>],
                ['Address type', ADDR_CLASS[wan.class]],
                ...(wan.ip6 ? ([['IPv6 address', <Mono key="6">{wan.ip6}</Mono>]] as [string, ReactNode][]) : []),
                [
                  'Gateway',
                  wan.gateway ? <Mono>{wan.gateway}</Mono> : wan.up && wan.ip ? 'Point-to-point link (none needed)' : '',
                ],
                ['DNS servers', wan.dns.length > 0 && <Mono>{wan.dns.join(', ')}</Mono>],
                ['Connected for', wan.up ? formatDuration(wan.uptime_secs) : ''],
                ...(wan.dhcp_server && wan.lease_secs > 0
                  ? ([['Address lease', `${formatDuration(wan.lease_secs)} from ${wan.dhcp_server}`]] as [string, ReactNode][])
                  : []),
                [
                  'Interface',
                  <Mono key="p">
                    {[
                      wan.iface,
                      wan.phys,
                      wan.device !== wan.phys ? wan.device : '',
                      wan.mac,
                      wan.mtu ? `MTU ${wan.mtu}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Mono>,
                ],
              ]}
            />
            <div>
              <Button
                variant="secondary"
                size="sm"
                loading={busy === 'renew-wan'}
                onPress={() =>
                  act(
                    'renew-wan',
                    wan.proto === 'pppoe'
                      ? 'Reconnect? The router logs in to the ISP again (PPPoE). The internet drops for a few seconds for everyone.'
                      : 'Reconnect? The internet drops for a few seconds for everyone while the router gets a new address.',
                    'Reconnecting. The status updates in a few seconds.',
                  )
                }
              >
                Reconnect
              </Button>
            </div>
          </div>
        </Card>

        <Card>
          <div className="flex flex-col gap-4">
            <Text variant="title">Customer network (LAN)</Text>
            <Facts
              rows={[
                [
                  'Router address',
                  lan.ip && (
                    <span className="flex items-center gap-2">
                      <Mono>{lan.ip}</Mono>
                      <CopyButton getValue={() => `http://${lan.ip}/admin/`} label="Copy admin link" />
                    </span>
                  ),
                ],
                ['Network', lan.net && <Mono>{lan.net}</Mono>],
                ['Portal address', <Mono key="pa">{portal.address}</Mono>],
                [
                  'DHCP range',
                  lan.pool_first ? <Mono>{`${lan.pool_first} – ${lan.pool_last}`}</Mono> : `${lan.pool_size} addresses`,
                ],
                ['Lease time', lan.lease_time],
                ['DNS for customers', <Mono key="d">{lan.ip}</Mono>],
                ['Bridge', <Mono key="b">{`${lan.device} · ${lan.mac}`}</Mono>],
              ]}
            />
            {lan.moved && (
              <Alert tone="info">
                The upstream network uses the usual customer range, so the router moved the customer network to{' '}
                {lan.net} by itself. Nothing to do: customers and the admin page still work at {portal.address}.
              </Alert>
            )}
            {lan.overlap && (
              <Alert tone="warning">
                The upstream ({wan.net}) and the customer network ({lan.net}) use the same addresses. The router normally
                moves the customer network by itself; restart the router if this message stays.
              </Alert>
            )}
            <span className="text-sm text-text opacity-80">
              Customers get an address from this range automatically. Fixed addresses for your own devices are set on IP
              Binding.
            </span>
          </div>
        </Card>
      </div>

      <Card>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Text variant="title">Portal health</Text>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={busy === 'reload-portal'}
                onPress={() =>
                  act(
                    'reload-portal',
                    'Reload the portal firewall? Devices with time stay online.',
                    'Portal firewall reloaded.',
                  )
                }
              >
                Reload portal firewall
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={busy === 'restart-dns'}
                onPress={() =>
                  act(
                    'restart-dns',
                    'Restart DNS & DHCP? Customers’ pages may stall for a second or two.',
                    'DNS & DHCP restarted.',
                  )
                }
              >
                Restart DNS &amp; DHCP
              </Button>
            </div>
          </div>
          <ul className="divide-y divide-border">
            <PortalRow
              ok={portal.firewall}
              label="Portal firewall"
              detail={
                portal.firewall
                  ? `Customers without time are sent to the portal. ${portal.sessions} device${portal.sessions === 1 ? '' : 's'} let through now.`
                  : 'Not loaded: customers may get free internet or no portal. Reload it.'
              }
            />
            <PortalRow
              ok={portal.dns}
              label="DNS & DHCP"
              detail={portal.dns ? 'Giving customers addresses and answering name lookups.' : 'Not running: new customers can’t connect. Restart it.'}
            />
            <PortalRow
              ok={portal.guard}
              label="Device guard"
              detail={portal.guard ? 'Blocks customers from faking another device’s address.' : 'Not loaded. Reload the portal firewall.'}
            />
            <PortalRow
              ok={portal.coinslot}
              label="Coinslot link"
              detail={portal.coinslot ? 'The coinslot checked in within the last 10 seconds.' : 'The coinslot hasn’t checked in. See the Coinslot page.'}
            />
          </ul>
        </div>
      </Card>

      <Diagnostics gateway={wan.gateway} />

      <Card>
        <div className="flex flex-col gap-3">
          <Text variant="title">Network interfaces</Text>
          <Table columns={ifaceColumns} rows={data.interfaces} getRowKey={(r) => r.name} emptyMessage="No interfaces found." />
        </div>
      </Card>

      <Card>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col">
            <Text variant="title">DHCP leases</Text>
            <span className="text-sm text-text opacity-80">
              Every device the router gave an address to, connected now or recently.
            </span>
          </div>
          <Table columns={leaseColumns} rows={leases} getRowKey={(r) => r.mac} emptyMessage="No devices yet." />
        </div>
      </Card>
    </div>
  )
}
