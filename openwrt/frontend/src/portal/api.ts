import { apiGet, apiJson, apiPost } from '../api.ts'

export type PortalStatus = {
  ip: string
  mac: string
  remaining_secs: number
  awaiting_payment: number
  coinslot_busy: number
  blocked: number
  paused: number
  paused_remaining_secs: number
  portal_title: string
  theme: string
  portal_bg: number
  portal_bg_v: number
  coinslot_online: number
  internet_online: number
  relay_active: number
  relay_remaining_secs: number
  relay_window_secs: number
  mbps: number
  coin_count: number
  coin_pesos: number
}

export type PortalRate = { amount: number; minutes: number; mbps: number }

export const getStatus = () => apiJson<PortalStatus>(apiGet('status'))
export const getPortalRates = () => apiJson<{ rates: PortalRate[] }>(apiGet('portal-rates'))
export const claim = () => apiJson<{}>(apiGet('claim'))
export const activateCoinslot = () => apiJson<{ active_secs: number }>(apiPost('activate-coinslot'))
export const donePaying = () => apiJson<{ remaining_secs: number }>(apiPost('done-paying'))
export const pauseSession = () => apiJson<{}>(apiPost('pause-session'))
export const resumeSession = () => apiJson<{}>(apiPost('resume-session'))
export const redeemVoucher = (code: string) => apiJson<{ added_secs: number }>(apiPost('redeem-voucher', { code }))
