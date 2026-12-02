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

export type Transaction =
  | { epoch: number; source: 'coin'; mac: string; pesos: number; added_secs: number }
  | { epoch: number; source: 'voucher'; mac: string; code: string; added_secs: number }

/** mbps 0: the voucher gives no speed of its own (the coin-rate speed applies). */
export type Voucher = { code: string; seconds: number; created: number; used: number; used_mac: string; mbps: number }

export type LicenseState = 'trial' | 'active' | 'expired'

export type LicenseStatus = {
  state: LicenseState
  seconds_left: number
  license_key: string
  device_mac: string
  last_checked_at: number | null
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
export const blockMac = (mac: string) => apiJson<{}>(apiPost('session-action', { action: 'block', mac }))
export const unblockMac = (mac: string) => apiJson<{}>(apiPost('session-action', { action: 'unblock', mac }))

export type Rate = { amount: number; minutes: number; mbps: number }

export const getRates = () => apiJson<{ rates: Rate[] }>(apiGet('rates'))
export const saveRates = (rates: Rate[]) =>
  apiJson<{ rates: Rate[] }>(
    apiPost('rates', { action: 'save', rates: rates.map((r) => `${r.amount}:${r.minutes}:${r.mbps}`).join(',') }),
  )
export const getTransactions = () => apiJson<{ transactions: Transaction[] }>(apiGet('transactions'))
export const resetEarnings = () => apiJson<{}>(apiPost('reset-earnings'))
export const reboot = () => apiJson<{}>(apiPost('reboot'))
export const shutdown = () => apiJson<{}>(apiPost('shutdown'))

export const getVouchers = () => apiJson<{ vouchers: Voucher[] }>(apiGet('vouchers'))
export const generateVouchers = (seconds: number, count: number, mbps: number) =>
  apiJson<{ codes: string[] }>(apiPost('vouchers', { action: 'generate', seconds, count, mbps }))
export const revokeVoucher = (code: string) => apiJson<{}>(apiPost('vouchers', { action: 'revoke', code }))

export const getLicenseStatus = () => apiJson<LicenseStatus>(apiGet('license-status'))
export const activateLicense = (fields: { licenseKey: string; username: string; password: string }) =>
  apiJson<{}>(
    apiPost('activate-license', {
      license_key: fields.licenseKey,
      username: fields.username,
      password: fields.password,
    }),
  )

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
