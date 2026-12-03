// On-demand internet speed test for the portal's "Test Speed Now" dropdown.
//
// Measures the way Ookla does: the phone itself pushes as much data as it
// can to an internet speed-test server for a few seconds, over several
// connections at once, and reports the steady rate after the first second
// of ramp-up. The server is Cloudflare's public speed endpoint (the one
// speed.cloudflare.com uses; it allows use from any site). Because the data
// takes the same path as the customer's browsing, the result includes the
// WiFi and the package's speed limit - what they actually bought.
//
// The router stores nothing and runs no script for this: it only forwards
// the traffic. It runs only when the customer asks, since a test briefly
// fills the shared internet line.

const SERVER = 'https://speed.cloudflare.com'
const PING_COUNT = 8
const DOWNLOAD_SECS = 8
const UPLOAD_SECS = 6
const RAMP_UP_SECS = 1 // TCP slow start: ignored, as Ookla does
const STREAMS = 4

export type SpeedPhase = 'ping' | 'download' | 'upload'
export type SpeedProgress = { phase: SpeedPhase; downMbps?: number; upMbps?: number; pingMs?: number }
export type SpeedResult = { downMbps: number; upMbps: number; pingMs: number; jitterMs: number; at: number }

const mbps = (bytes: number, secs: number) => (secs > 0 ? (bytes * 8) / secs / 1e6 : 0)

/** Cloudflare reports its own processing time; subtracting it leaves the network round trip. */
function serverMs(res: Response) {
  const m = /dur=([\d.]+)/.exec(res.headers.get('server-timing') ?? '')
  return m ? Number(m[1]) : 0
}

async function measurePing(signal: AbortSignal, onPing: (ms: number) => void) {
  const rtts: number[] = []
  for (let i = 0; i < PING_COUNT + 1; i++) {
    const t0 = performance.now()
    const res = await fetch(`${SERVER}/__down?bytes=0&r=${Math.random()}`, { cache: 'no-store', signal })
    await res.arrayBuffer()
    const rtt = Math.max(1, performance.now() - t0 - serverMs(res))
    if (i > 0) rtts.push(rtt) // the first one also pays for DNS + TLS setup
    if (rtts.length) onPing(Math.min(...rtts))
  }
  const sorted = [...rtts].sort((a, b) => a - b)
  const ping = sorted[Math.floor(sorted.length / 2)]
  let jitter = 0
  for (let i = 1; i < rtts.length; i++) jitter += Math.abs(rtts[i] - rtts[i - 1])
  return { ping, jitter: rtts.length > 1 ? jitter / (rtts.length - 1) : 0 }
}

/** Shared byte counter for one phase: live rate over the last second, and
 * the steady rate after ramp-up for the final result. */
function meter() {
  const start = performance.now()
  let total = 0
  let atRampEnd = -1
  const samples: { t: number; bytes: number }[] = [{ t: start, bytes: 0 }]
  return {
    add(n: number) {
      total += n
      const t = performance.now()
      if (atRampEnd < 0 && t - start >= RAMP_UP_SECS * 1000) atRampEnd = total
      samples.push({ t, bytes: total })
      while (samples.length > 2 && t - samples[1].t > 1000) samples.shift()
    },
    live() {
      const last = samples[samples.length - 1]
      return mbps(last.bytes - samples[0].bytes, (last.t - samples[0].t) / 1000)
    },
    final() {
      const secs = (performance.now() - start) / 1000
      if (atRampEnd < 0 || secs <= RAMP_UP_SECS) return mbps(total, secs)
      return mbps(total - atRampEnd, secs - RAMP_UP_SECS)
    },
  }
}

async function measureDownload(signal: AbortSignal, onLive: (m: number) => void) {
  const m = meter()
  const stop = new AbortController()
  const onAbort = () => stop.abort()
  signal.addEventListener('abort', onAbort)
  const timer = setTimeout(() => stop.abort(), DOWNLOAD_SECS * 1000)
  const tick = setInterval(() => onLive(m.live()), 250)
  const stream = async () => {
    while (!stop.signal.aborted) {
      const res = await fetch(`${SERVER}/__down?bytes=25000000&r=${Math.random()}`, { cache: 'no-store', signal: stop.signal })
      const reader = res.body?.getReader()
      if (!reader) {
        // Old webview without streaming reads: count whole responses.
        m.add((await res.arrayBuffer()).byteLength)
        continue
      }
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        m.add(value.byteLength) // counted and dropped: no memory kept
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: STREAMS }, () => stream().catch(() => {})))
  } finally {
    clearTimeout(timer)
    clearInterval(tick)
    signal.removeEventListener('abort', onAbort)
  }
  if (signal.aborted) throw new DOMException('aborted', 'AbortError')
  return m.final()
}

async function measureUpload(signal: AbortSignal, onLive: (m: number) => void) {
  const m = meter()
  const deadline = performance.now() + UPLOAD_SECS * 1000
  const tick = setInterval(() => onLive(m.live()), 250)
  const xhrs = new Set<XMLHttpRequest>()
  const onAbort = () => xhrs.forEach((x) => x.abort())
  signal.addEventListener('abort', onAbort)
  const timer = setTimeout(onAbort, UPLOAD_SECS * 1000)
  // Each stream starts with small posts and doubles them while they finish
  // quickly, so slow plans still get several readings and fast ones aren't
  // held back by per-request overhead. Progress events give live bytes.
  const stream = async () => {
    let size = 256 * 1024
    while (!signal.aborted && performance.now() < deadline) {
      const body = new Uint8Array(size)
      const t0 = performance.now()
      const ok = await new Promise<boolean>((resolve) => {
        const xhr = new XMLHttpRequest()
        xhrs.add(xhr)
        let sent = 0
        xhr.upload.onprogress = (e) => {
          m.add(e.loaded - sent)
          sent = e.loaded
        }
        xhr.onloadend = () => {
          xhrs.delete(xhr)
          resolve(xhr.status >= 200 && xhr.status < 300)
        }
        xhr.open('POST', `${SERVER}/__up?r=${Math.random()}`)
        xhr.send(body)
      })
      if (!ok) break // network error or cut off at the deadline: this stream is done
      if (performance.now() - t0 < 1000 && size < 8 * 1024 * 1024) size *= 2
    }
  }
  try {
    await Promise.all(Array.from({ length: STREAMS - 1 }, stream))
  } finally {
    clearTimeout(timer)
    clearInterval(tick)
    signal.removeEventListener('abort', onAbort)
  }
  if (signal.aborted) throw new DOMException('aborted', 'AbortError')
  return m.final()
}

/** Runs ping, download, then upload. Rejects with AbortError if cancelled,
 * or another error if the server can't be reached (e.g. no internet yet). */
export async function runSpeedTest(onProgress: (p: SpeedProgress) => void, signal: AbortSignal): Promise<SpeedResult> {
  const { ping, jitter } = await measurePing(signal, (pingMs) => onProgress({ phase: 'ping', pingMs }))
  onProgress({ phase: 'download', pingMs: ping })
  const downMbps = await measureDownload(signal, (d) => onProgress({ phase: 'download', pingMs: ping, downMbps: d }))
  onProgress({ phase: 'upload', pingMs: ping, downMbps })
  const upMbps = await measureUpload(signal, (u) => onProgress({ phase: 'upload', pingMs: ping, downMbps, upMbps: u }))
  return { downMbps, upMbps, pingMs: ping, jitterMs: jitter, at: Date.now() }
}
