import { useEffect, useState } from 'react'
import { getDashboard, getRates, getTransactions, type DashboardData, type Transaction } from '../api.ts'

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

export function useDashboard(txLimit = 12): DashboardState {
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
      Promise.all([getDashboard(), getTransactions(txLimit), getRates()])
        .then(([data, tx, rates]) => {
          if (!alive) return
          setState({
            data,
            transactions: tx.transactions,
            priceForSecs: new Map(rates.rates.map((r) => [r.minutes * 60, r.amount])),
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
