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
  /** Pesos paid into the session running now (0 if none, or a voucher-only session). */
  session_pesos: number
  /** 0 when the owner turned pausing off (System page); absent on older firmware = on. */
  pause_enabled?: number
}

export type PortalRate = { amount: number; minutes: number; mbps: number }

export const getStatus = () => apiJson<PortalStatus>(apiGet('status'))
/** Count of coin batches the router has accepted (since boot). Tiny and
 * cheap - polled fast on the Insert Coins screen to react to a coin at once. */
export const getCoinSeq = () => apiGet('coin-seq').then((r) => r.json() as Promise<{ seq: number }>)
/** A promo running now: minutes per coin instead of the rate; until is
 * "HH:MM" router time, '' when it runs all day. */
export type PortalPromo = {
  id: number
  name: string
  until: string
  rules: { amount: number; minutes: number }[]
  /** Banner version; 0 = no banner (the portal draws a promo card instead). */
  image_v?: number
}

/** popular: the coin amount bought most in the last 30 days (0 = none yet). */
export const getPortalRates = () =>
  apiJson<{ rates: PortalRate[]; promos?: PortalPromo[]; popular?: number }>(apiGet('portal-rates'))
export const promoImageUrl = (p: PortalPromo) => `/cgi-bin/campaign-image?id=${p.id}&v=${p.image_v}`
export const claim = () => apiJson<{}>(apiGet('claim'))
export const activateCoinslot = () => apiJson<{ active_secs: number }>(apiPost('activate-coinslot'))
export const donePaying = () => apiJson<{ remaining_secs: number }>(apiPost('done-paying'))
export const pauseSession = () => apiJson<{}>(apiPost('pause-session'))
export const resumeSession = () => apiJson<{}>(apiPost('resume-session'))
export const redeemVoucher = (code: string) => apiJson<{ added_secs: number }>(apiPost('redeem-voucher', { code }))
