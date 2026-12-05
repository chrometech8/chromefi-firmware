import { apiGet, apiJson, apiPost, apiPostBlob } from '../api.ts'

export type Settings = {
  minutes_per_peso: number
  esp32_mac: string
  esp32_ip: string
  portal_title: string
  shared_secret: string
  /** 1 if the saved secret is MAC-derived or too short (read-only, never sent back). */
  secret_weak?: number
  coinslot_enabled: number
  esp32_coin_pin: number
  esp32_relay_pin: number
  relay_active_window_secs: number
  guest_ssid: string
  theme: string
  portal_bg: number
  portal_bg_v: number
}

export type Stats = {
  active_users: number
  today_earnings: number
  total_earnings: number
  transactions: number
}

export type SystemHealth = {
  uptime_secs: number
  mem_used_pct: number
  mem_avail_mb: number
  zram_used_mb: number
  zram_total_mb: number
  zram_used_pct: number
  flash_used_mb: number
  flash_total_mb: number
  cpu_load: string
  wifi_clients: number
  wan_up: boolean
  chromefi_version: string
}

export type Session = {
  mac: string
  ip: string
  remaining_secs: number
  upload_bytes: number
  download_bytes: number
  mbps: number
  blocked: number
}

/** id: the transaction's line number in the router's log (stable until Reset Earnings). */
export type Transaction =
  | {
      id: number
      epoch: number
      source: 'coin'
      mac: string
      pesos: number
      added_secs: number
      /** Id of the campaign that priced this coin, null if the normal rate did. */
      campaign: number | null
    }
  | {
      id: number
      epoch: number
      source: 'voucher'
      mac: string
      code: string
      added_secs: number
      /** The voucher's own price in pesos; null for vouchers made before prices (valued at the rate price). */
      price: number | null
    }

/** Daily arrays are indexed by days ago: [0] is today, [365] a year back. */
export type DashboardData = {
  now: number
  active_now: number
  /** The router's UTC offset in seconds; days/hours below are its local time. */
  tz_offset: number
  today_start: number
  total_revenue: number
  /** Epoch of the oldest logged transaction (0 if none). */
  first_epoch: number
  /** Coin revenue yesterday up to the same time of day as now. */
  yesterday_same_time: number
  /** Most devices online at once today, rebuilt from the log (an estimate). */
  peak_today: number
  avg_session_secs: number
  vouchers_30d: number
  /** Vouchers redeemed in 30 days, priced at the matching WiFi rate. */
  voucher_value_30d: number
  daily: { revenue: number[]; coin_tx: number[]; voucher_tx: number[]; voucher_value: number[]; sessions: number[] }
  hourly_today: { revenue: number[]; tx: number[]; peak_users: number[] }
  hour_of_day_30d: { revenue: number[]; tx: number[] }
  coin_denominations_30d: { pesos: number; count: number; revenue: number }[]
  /** Unused vouchers grouped by length and speed; price 0 = no rate matches that length. */
  voucher_stock: { seconds: number; mbps: number; price: number; count: number }[]
  health: {
    uptime_secs: number
    mem_used_pct: number
    mem_total_kb: number
    mem_used_kb: number
    flash_used_pct: number
    flash_total_kb: number
    flash_used_kb: number
    /** 1-minute load average, as /proc/loadavg prints it. */
    cpu_load: string
    /** CPU busy % (all cores) since the last refresh; null right after a reboot. */
    cpu_pct: number | null
    wan_up: boolean
    portal_up: boolean
    wifi_up: boolean
    coinslot_online: boolean
    coinslot_enabled: boolean
    license: LicenseState
    license_checked_at: number
    version: string
  }
  /** [epoch, cpu %, memory %] once a minute for the last hour (RAM, cleared by a reboot). */
  perf_history: [number, number, number][]
  /** WAN interface byte counters since the router last started. */
  data: { wan_rx_bytes: number; wan_tx_bytes: number }
  /** [package seconds, price] per WiFi rate, for valuing vouchers. */
  price_for_secs: [number, number][]
  /** The newest transactions (as getTransactions), when asked for with tx. */
  recent: Transaction[]
}

/** tx: also return that many newest transactions (0-50). */
export const getDashboard = (tx = 0) => apiJson<DashboardData>(apiGet(`dashboard?tx=${tx}`))

/** mbps 0: the voucher gives no speed of its own (the coin-rate speed applies).
 * price: what it sells for in pesos (0 = free); null for vouchers made before prices. */
export type Voucher = {
  code: string
  seconds: number
  created: number
  used: number
  used_mac: string
  mbps: number
  price: number | null
}

/** unverified: activated, but not confirmed with ChromeFi Manager for
 * LICENSE_OFFLINE_DAYS - restricted like expired until it is again. */
export type LicenseState = 'trial' | 'active' | 'expired' | 'unverified'
export const LICENSE_OFFLINE_DAYS = 7

export type LicenseStatus = {
  state: LicenseState
  seconds_left: number
  license_key: string
  device_mac: string
  last_checked_at: number | null
  /** This machine's name in ChromeFi Manager, synced both ways by the heartbeat. */
  alias: string
  /** Renamed here, not yet confirmed by ChromeFi Manager. */
  alias_pending: boolean
}

/** Same limits as ChromeFi Manager: the router builds its JSON by hand. */
export const ALIAS_MAX_LENGTH = 60
export function aliasError(alias: string): string | undefined {
  const chars = [...alias]
  if (chars.length > ALIAS_MAX_LENGTH) return `Up to ${ALIAS_MAX_LENGTH} characters.`
  const forbidden = (ch: string) => {
    const code = ch.charCodeAt(0)
    return ch === '"' || ch === '\\' || code < 0x20 || code === 0x7f
  }
  if (chars.some(forbidden)) return 'No quotes or backslashes.'
  return undefined
}

export const login = (password: string) => apiJson<{}>(apiPost('login', { password }))
export const logout = () => apiJson<{}>(apiPost('logout'))
export const getSettings = () => apiJson<Settings>(apiGet('get-settings'))
export const saveSettings = (
  fields: Partial<Omit<Settings, 'coinslot_enabled'> & { new_password: string; coinslot_enabled: boolean }>,
) => apiJson<{}>(apiPost('save-settings', fields))

export const uploadPortalBg = (image: Blob) =>
  apiJson<{ portal_bg_v: number }>(apiPostBlob('upload-portal-bg', image))
export const removePortalBg = () => apiJson<{}>(apiPost('remove-portal-bg'))

export const getStats = () => apiJson<Stats>(apiGet('stats'))
export const getSystemHealth = () => apiJson<SystemHealth>(apiGet('system-health'))
export const getSessions = () => apiJson<{ sessions: Session[] }>(apiGet('sessions'))
export const endSession = (mac: string) => apiJson<{}>(apiPost('session-action', { action: 'end', mac }))

export type TimeRecord = {
  mac: string
  /** IP Binding name, else the device's DHCP hostname; may be empty. */
  name: string
  ip: string
  remaining_secs: number
  /** Total paid for this session (coin-rate speed tier). */
  pesos: number
}
export type TimeRecords = {
  now: number
  /** Paused time is forfeited this long after pausing. */
  pause_max_secs: number
  /** When active time was last saved to flash (survives reboot, update, power cut); 0 = never. */
  saved_at: number
  active: TimeRecord[]
  paused: (TimeRecord & { paused_at: number })[]
}
/** System page switches (cgi-bin/system-options). */
export type SystemOptions = { pause_enabled: 0 | 1; ssh_enabled: 0 | 1; ssh_wifi_enabled: 0 | 1; ssh_running: 0 | 1 }
export const getSystemOptions = () => apiJson<SystemOptions>(apiGet('system-options'))
export const saveSystemOptions = (o: { pause_enabled?: 0 | 1; ssh_enabled?: 0 | 1; ssh_wifi_enabled?: 0 | 1 }) =>
  apiJson<SystemOptions>(apiPost('system-options', o))

/** NAS Management (cgi-bin/network). */
export type NetInterface = {
  name: string
  /** wan = the upstream port; wanlink = the logical link on it when different (pppoe-wan, a VLAN). */
  kind: 'wan' | 'wanlink' | 'lan' | 'bridge' | 'wifi' | 'other'
  ssid: string
  state: string
  mac: string
  /** 0 when the port doesn't report one (WiFi, bridge, no cable). */
  speed_mbps: number
  rx_bytes: number
  tx_bytes: number
}
export type DhcpLease = {
  mac: string
  ip: string
  hostname: string
  /** Name given on the IP Binding page, if any. */
  name: string
  expires: number
  bound: boolean
  status: 'active' | 'paused' | 'coinslot' | 'none'
}
export type NetworkInfo = {
  now: number
  /** The upstream: whichever interface holds the default route (any ISP setup). */
  wan: {
    /** netifd interface name (wan, wwan, ...). */
    iface: string
    up: boolean
    /** dhcp, static, pppoe, qmi, ... */
    proto: string
    link: 'ethernet' | 'wifi' | 'usb' | 'unknown'
    /** Physical device (eth1, phy0-sta0, usb0). */
    phys: string
    /** Device carrying IP (pppoe-wan for PPPoE; else same as phys). */
    device: string
    mac: string
    carrier: boolean
    speed_mbps: number
    mtu: number
    ip: string
    mask: number
    net: string
    /** private = behind another router's NAT; cgnat = shared by the ISP. */
    class: 'private' | 'cgnat' | 'public' | 'none'
    ip6: string
    /** Empty on point-to-point links (PPPoE, mobile) or when down. */
    gateway: string
    dns: string[]
    uptime_secs: number
    dhcp_server: string
    lease_secs: number
  }
  lan: {
    ip: string
    net: string
    netmask: string
    device: string
    mac: string
    pool_first: string
    pool_last: string
    pool_size: number
    lease_time: string
    /** Moved to the fallback range by lan-guard because the upstream used this one. */
    moved: boolean
    overlap: boolean
  }
  /** address: where customers reach the portal, whatever the LAN range. */
  portal: { firewall: boolean; guard: boolean; dns: boolean; coinslot: boolean; sessions: number; address: string }
  interfaces: NetInterface[]
  leases: DhcpLease[]
}
export type PingResult = { ok: boolean; loss_pct: number; avg_ms: number; output: string }
export type DnsResult = { ok: boolean; addresses: string[]; output: string }
export type CheckStep = { key: string; label: string; ok: boolean | null; detail: string }
export const getNetwork = () => apiJson<NetworkInfo>(apiGet('network'))
export const netPing = (target: string) => apiJson<PingResult>(apiPost('network', { action: 'ping', target }))
export const netDns = (target: string) => apiJson<DnsResult>(apiPost('network', { action: 'dns', target }))
export const netCheck = () => apiJson<{ steps: CheckStep[] }>(apiPost('network', { action: 'check' }))
export const netAction = (action: 'renew-wan' | 'restart-dns' | 'reload-portal') =>
  apiJson<{}>(apiPost('network', { action }))

export const getTimeRecords =() => apiJson<TimeRecords>(apiGet('time-records'))
export const deleteTime = (mac: string, kind: 'active' | 'paused') =>
  apiJson<TimeRecords>(apiPost('time-records', { action: 'delete', mac, kind }))
export const blockMac = (mac: string) => apiJson<{}>(apiPost('session-action', { action: 'block', mac }))
export const unblockMac = (mac: string) => apiJson<{}>(apiPost('session-action', { action: 'unblock', mac }))

/** A device set up on the IP Binding page. */
export type DeviceRule = {
  mac: string
  name: string
  notes: string
  /** Fixed IP (a DHCP reservation), '' = none. */
  ip: string
  /** 1 = skips the portal and uses the internet free. */
  allow: number
  /** Epoch the free access ends, 0 = no end. */
  allow_until: number
  /** Its address right now, from DHCP ('' = not connected). */
  current_ip: string
  hostname: string
}
export type DeviceRuleInput = Pick<DeviceRule, 'mac' | 'name' | 'notes' | 'ip' | 'allow' | 'allow_until'>
export type DeviceList = {
  router_ip: string
  /** Router clock (epoch), to judge "expired" without trusting this browser's clock. */
  now: number
  devices: DeviceRule[]
  blocked: { mac: string; name: string; hostname: string; current_ip: string }[]
  /** Devices that have an address from the router now. */
  leases: { mac: string; ip: string; hostname: string }[]
}
export const getDevices = () => apiJson<DeviceList>(apiGet('devices'))
export const saveDevice = (d: DeviceRuleInput) => apiJson<DeviceList>(apiPost('devices', { action: 'save', ...d }))
export const removeDevice = (mac: string) => apiJson<DeviceList>(apiPost('devices', { action: 'remove', mac }))

export type Rate = { amount: number; minutes: number; mbps: number }

export const getRates = () => apiJson<{ rates: Rate[] }>(apiGet('rates'))
export const saveRates = (rates: Rate[]) =>
  apiJson<{ rates: Rate[] }>(
    apiPost('rates', { action: 'save', rates: rates.map((r) => `${r.amount}:${r.minutes}:${r.mbps}`).join(',') }),
  )
export type CampaignRule = { amount: number; minutes: number }

/** A scheduled promo. Dates are '' when open-ended; days holds weekday digits
 * (0 = Sunday); start_time === end_time means all day, and an end before the
 * start runs past midnight. Times and dates are the router's local time. */
export type Campaign = {
  id: number
  name: string
  enabled: boolean
  start_date: string
  end_date: string
  days: string
  start_time: string
  end_time: string
  rules: CampaignRule[]
  /** Running right now (enabled, in its dates, day and hours). */
  active: boolean
  /** Coin payments this campaign priced, their pesos and the time they bought. */
  payments: number
  revenue: number
  seconds_given: number
  last_used: number
  /** Portal banner version; 0 = no banner. */
  image_v: number
}

export type CampaignInput = Omit<Campaign, 'active' | 'payments' | 'revenue' | 'seconds_given' | 'last_used' | 'image_v'>

type CampaignList = { campaigns: Campaign[] }
export const getCampaigns = () => apiJson<CampaignList>(apiGet('campaigns'))
export const saveCampaign = (c: CampaignInput) =>
  apiJson<CampaignList>(
    apiPost('campaigns', {
      action: 'save',
      ...c,
      enabled: c.enabled ? 1 : 0,
      rules: c.rules.map((r) => `${r.amount}:${r.minutes}`).join(','),
    }),
  )
export const toggleCampaign = (id: number, enabled: boolean) =>
  apiJson<CampaignList>(apiPost('campaigns', { action: 'toggle', id, enabled: enabled ? 1 : 0 }))
export const deleteCampaign = (id: number) => apiJson<CampaignList>(apiPost('campaigns', { action: 'delete', id }))
/** jpeg: already resized by the caller. */
export const uploadCampaignImage = (id: number, jpeg: Blob) =>
  apiJson<CampaignList>(apiPostBlob(`campaigns?id=${id}`, jpeg))
export const removeCampaignImage = (id: number) =>
  apiJson<CampaignList>(apiPost('campaigns', { action: 'remove-image', id }))
export const campaignImageUrl = (id: number, v: number) => `/cgi-bin/campaigns?image=${id}&v=${v}`

export const getTransactions = (limit = 100) =>
  apiJson<{ transactions: Transaction[] }>(apiGet(`transactions?limit=${limit}`))
export const resetEarnings = () => apiJson<{}>(apiPost('reset-earnings'))
export const reboot = () => apiJson<{}>(apiPost('reboot'))
export const shutdown = () => apiJson<{}>(apiPost('shutdown'))
/** Hard reset (cgi-bin/factory-reset): wipes the router's data and settings
 * and reboots on the installed firmware. keepLicense carries the license and
 * the coinslot pairing over. */
export const factoryReset = (keepLicense: boolean) =>
  apiJson<{ kept_license: boolean }>(apiPost('factory-reset', { confirm: 'RESET', keep_license: keepLicense }))

/** One device's traffic over a period, and the coins it paid in that period. */
export type DeviceUsage = { mac: string; down: number; up: number; paid: number }

/** Recorded internet usage (Data Usage). rx = download, tx = upload, in
 * bytes; daily arrays are indexed by days ago ([0] = today, router time). */
export type DataUsage = {
  now: number
  tz_offset: number
  today_start: number
  /** Start of the first recorded hour; 0 if nothing is recorded yet. */
  recording_since: number
  /** When the 5-minute recorder last ran; 0 if never (since boot). */
  sampled_at: number
  /** What the owner pays for; 0 = not entered. */
  plan: { mbps: number; cap_gb: number }
  daily: { rx: number[]; tx: number[] }
  hourly_today: { rx: number[]; tx: number[] }
  /** Summed over the last 30 days, per hour of the day. */
  hour_of_day_30d: { rx: number[]; tx: number[] }
  /** The single busiest clock hour in 30 days (rx + tx). */
  peak_hour_30d: { at: number; bytes: number }
  /** Top 50 devices each; count = every device with traffic. Device detail is kept 31 days. */
  devices: Record<'today' | '7d' | '30d', { count: number; /** bytes, all devices */ total: number; top: DeviceUsage[] }>
}
export const getDataUsage = () => apiJson<DataUsage>(apiGet('data-usage'))
export const saveDataPlan = (mbps: number, cap_gb: number) =>
  apiJson<DataUsage>(apiPost('data-usage', { action: 'plan', mbps, cap_gb }))

/** How printed vouchers look (Voucher Design). Text fields may be empty. */
export type VoucherDesign = {
  vendo_name: string
  tagline: string
  contact: string
  wifi_name: string
  instructions: string
  /** "#rrggbb" */
  accent: string
  style: 'classic' | 'bold' | 'minimal'
  /** Vouchers per row on the sheet: large 2, medium 3, small 4. */
  size: 'large' | 'medium' | 'small'
  show_logo: boolean
  show_qr: boolean
  show_price: boolean
  show_speed: boolean
}
type DesignResponse = { design: VoucherDesign; has_logo: boolean; logo_v: number }
export const getVoucherDesign = () => apiJson<DesignResponse>(apiGet('voucher-design'))
export const saveVoucherDesign = (d: VoucherDesign) =>
  apiJson<DesignResponse>(apiPost('voucher-design', { action: 'save', ...d }))
/** png: already resized by the caller. */
export const uploadVoucherLogo = (png: Blob) => apiJson<DesignResponse>(apiPostBlob('voucher-design', png))
export const removeVoucherLogo = () => apiJson<DesignResponse>(apiPost('voucher-design', { action: 'remove-logo' }))
export const voucherLogoUrl = (v: number) => `/cgi-bin/voucher-design?logo=1&v=${v}`

export const getVouchers = () => apiJson<{ vouchers: Voucher[] }>(apiGet('vouchers'))
export const generateVouchers = (seconds: number, count: number, mbps: number, price: number) =>
  apiJson<{ codes: string[] }>(apiPost('vouchers', { action: 'generate', seconds, count, mbps, price }))
export const revokeVoucher = (code: string) => apiJson<{}>(apiPost('vouchers', { action: 'revoke', code }))

export const getLicenseStatus = () => apiJson<LicenseStatus>(apiGet('license-status'))
export const activateLicense = (fields: { licenseKey: string; username: string; password: string; alias: string }) =>
  apiJson<{}>(
    apiPost('activate-license', {
      license_key: fields.licenseKey,
      username: fields.username,
      password: fields.password,
      alias: fields.alias,
    }),
  )
export const setMachineAlias = (alias: string) => apiJson<{ alias: string }>(apiPost('machine-alias', { alias }))

export type FirmwareUpdateCheck = {
  currentVersion: string
  latestVersion: string
  updateAvailable: boolean
}

export const checkFirmwareUpdate = () => apiJson<FirmwareUpdateCheck>(apiGet('check-firmware-update'))
export const applyFirmwareUpdate = () =>
  apiJson<{ message: string; version: string }>(apiPost('apply-firmware-update'))

/** Manual update, step 1: stages + validates a .bin on the router (sysupgrade -T) without flashing it. */
export const uploadFirmware = (image: File) =>
  apiJson<{ size: number; sha256: string }>(
    apiPostBlob('upload-firmware', new Blob([image], { type: 'application/octet-stream' })),
  )
/** Manual update, step 2: flash the staged image (settings kept), or throw it away. */
export const applyManualFirmware = () =>
  apiJson<{ message: string }>(apiPost('apply-manual-firmware', { action: 'apply' }))
export const discardManualFirmware = () => apiJson<{}>(apiPost('apply-manual-firmware', { action: 'discard' }))
