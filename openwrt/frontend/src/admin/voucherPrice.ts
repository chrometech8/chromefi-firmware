import type { Rate } from './api.ts'

/** Highest voucher price the router accepts (cgi-bin/vouchers). */
export const MAX_VOUCHER_PRICE = 99999

/** Price of the WiFi rate with this length, if there is one. */
export function ratePriceFor(minutes: number, rates: Rate[]): number | undefined {
  return rates.find((r) => r.minutes === minutes)?.amount
}

/** The Price field as pesos. Blank takes the price of the rate with the same
 * length; with no such rate a price has to be entered (0 = free). */
export function resolveVoucherPrice(
  input: string,
  minutes: number,
  rates: Rate[],
): { price: number; error?: undefined } | { price?: undefined; error: string } {
  const text = input.trim()
  if (text === '') {
    const rate = ratePriceFor(minutes, rates)
    if (rate !== undefined) return { price: rate }
    return { error: 'Enter a price for these vouchers (0 for free).' }
  }
  const price = Number(text)
  if (!Number.isInteger(price) || price < 0 || price > MAX_VOUCHER_PRICE) {
    return { error: `Price must be a whole number of pesos from 0 to ${MAX_VOUCHER_PRICE}.` }
  }
  return { price }
}
