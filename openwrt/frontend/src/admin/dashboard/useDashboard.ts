import { useEffect, useState } from 'react'
import { getDashboard, type DashboardData, type Transaction } from '../api.ts'

// The router is a small MIPS board: refresh often enough to feel live,
// rarely enough that an open dashboard tab costs it nothing noticeable.
const REFRESH_MS = 15_000

export type DashboardState = {
  data: DashboardData | null
  transactions: Transaction[]
  /** WiFi-rate price by package length in seconds, for valuing vouchers. */
  priceForSecs: Map<number, number>
  error: boolean
  /** Browser time of the last successful refresh. */
  updatedAt: number | null
}

/** txLimit: how many recent transactions to fetch along (0 = none). One
 * request either way: each CGI request costs the router ~0.2 s on its own. */
export function useDashboard(txLimit = 0): DashboardState {
  const [state, setState] = useState<DashboardState>({
    data: null,
    transactions: [],
    priceForSecs: new Map(),
    error: false,
    updatedAt: null,
  })

  useEffect(() => {
    let alive = true
    function refresh() {
      getDashboard(txLimit)
        .then((data) => {
          if (!alive) return
          setState({
            data,
            transactions: data.recent ?? [],
            priceForSecs: new Map(data.price_for_secs ?? []),
            error: false,
            updatedAt: Date.now(),
          })
        })
        .catch(() => alive && setState((s) => ({ ...s, error: true })))
    }
    refresh()
    const id = setInterval(refresh, REFRESH_MS)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [txLimit])

  return state
}
