import { useEffect, useState } from 'react'
import { Badge, Button, Card, StatusDot, Text, TextField, Toast, Toggle } from '@ds'
import { apiGet, apiJson, ApiError } from '../../api.ts'
import { getSettings, saveSettings } from '../api.ts'

type PollStatus = { coinslot_online: number }

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isValidPin(value: string) {
  if (!/^\d+$/.test(value)) return false
  const n = parseInt(value, 10)
  return n >= 0 && n <= 39
}

export function CoinslotPage() {
  const [mac, setMac] = useState('')
  const [ip, setIp] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [coinPin, setCoinPin] = useState('')
  const [relayPin, setRelayPin] = useState('')
  const [activeWindow, setActiveWindow] = useState('')
  const [online, setOnline] = useState<boolean | null>(null)
  const [message, setMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [toggleBusy, setToggleBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; tone: 'success' | 'warning' } | null>(null)
  const [verifying, setVerifying] = useState(false)

  useEffect(() => {
    getSettings().then((s) => {
      setMac(s.esp32_mac)
      setIp(s.esp32_ip)
      setEnabled(!!s.coinslot_enabled)
      setCoinPin(String(s.esp32_coin_pin))
      setRelayPin(String(s.esp32_relay_pin))
      setActiveWindow(String(s.relay_active_window_secs))
    })

    function pollStatus() {
      apiJson<PollStatus>(apiGet('status'))
        .then((d) => setOnline(!!d.coinslot_online))
        .catch(() => setOnline(null))
    }
    pollStatus()
    const id = setInterval(pollStatus, 5000)
    return () => clearInterval(id)
  }, [])

  async function handleToggle(next: boolean) {
    setEnabled(next)
    setToggleBusy(true)
    try {
      await saveSettings({ coinslot_enabled: next })
    } catch {
      setEnabled(!next) // revert on failure
    } finally {
      setToggleBusy(false)
    }
  }

  async function verifyPairing() {
    setVerifying(true)
    // coinslot_online now reflects the ESP32's own authenticated poll
    // (shared secret), not a ping to the Reserved IP -- it's never gated
    // on a DHCP reservation actually taking effect, so this should see it
    // within a poll cycle or two (~2s apart) rather than needing a
    // power-cycle. A few short tries rather than judging on one immediate
    // check just covers the ESP32's own poll interval.
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) await wait(1500)
      const result = await apiJson<PollStatus>(apiGet('status')).catch(() => null)
      if (result?.coinslot_online) {
        setOnline(true)
        setToast({ text: 'Paired - the router and ESP32 are talking.', tone: 'success' })
        setVerifying(false)
        return
      }
    }
    setToast({
      text: "Saved, but the ESP32 hasn't polled in yet - check it's powered on and connected to the ChromeFi-ESP32-Link WiFi network.",
      tone: 'warning',
    })
    setVerifying(false)
  }

  async function handleSave() {
    setMessage(undefined)

    if (!isValidPin(coinPin)) return setMessage({ text: 'Coin pulse pin must be a GPIO number (0-39).', isError: true })
    if (!isValidPin(relayPin)) return setMessage({ text: 'Relay pin must be a GPIO number (0-39).', isError: true })
    const windowSecs = parseInt(activeWindow, 10)
    if (!/^\d+$/.test(activeWindow) || windowSecs <= 0) {
      return setMessage({ text: 'Relay active window must be a positive number of seconds.', isError: true })
    }

    setBusy(true)
    try {
      await saveSettings({
        // esp32_mac is deliberately not sent from here any more - it's
        // auto-derived on the router from the Shared Secret set on the
        // Settings page (see save-settings), so this page only owns the
        // Reserved IP half of pairing.
        esp32_ip: ip,
        esp32_coin_pin: parseInt(coinPin, 10),
        esp32_relay_pin: parseInt(relayPin, 10),
        relay_active_window_secs: windowSecs,
      })
      setMessage({ text: 'Saved.', isError: false })
      verifyPairing()
    } catch (err) {
      setMessage({ text: err instanceof ApiError ? err.message : 'Save failed', isError: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Text variant="display">Coinslot</Text>

      <Card>
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <StatusDot tone={online ? 'success' : 'danger'} label={online ? 'Online' : 'Offline'} />
            <Badge tone={online ? 'success' : 'danger'}>{online ? 'Coinslot Online' : 'Coinslot Offline'}</Badge>
          </div>
          <Toggle
            checked={enabled}
            onChange={handleToggle}
            label="Accept coins"
            hint={toggleBusy ? 'Saving...' : enabled ? 'Customers can pay with coins' : 'Coin payments are disabled'}
            disabled={toggleBusy}
          />
        </div>
      </Card>

      <Card>
        <Text variant="title">ESP32 Coin Controller</Text>
        <div className="mt-3 flex max-w-sm flex-col gap-4">
          <TextField
            label="MAC address"
            value={mac || 'Not paired yet'}
            onChange={() => {}}
            disabled
            hint="Paired automatically once a Shared Secret is set on the Settings page - nothing to enter here"
          />
          <TextField label="Reserved IP" value={ip} onChange={setIp} />
        </div>
      </Card>

      <Card>
        <Text variant="title">Hardware Pins</Text>
        <Text variant="caption" muted>
          This board has just two signal wires to the ESP32 - coin pulse and relay control (12V power
          is separate). Changes here apply within about 2 seconds, no cable needed.
        </Text>
        <div className="mt-3 grid max-w-md grid-cols-2 gap-4">
          <TextField label="Coin Pulse Pin" value={coinPin} onChange={setCoinPin} />
          <TextField label="Relay Pin" value={relayPin} onChange={setRelayPin} />
        </div>
      </Card>

      <Card>
        <Text variant="title">Relay Timing</Text>
        <Text variant="caption" muted>
          The coin acceptor has no power by default. Tapping "Insert Coins" on the portal energizes the
          relay for this long; each accepted coin pushes the window back out so a multi-coin payment
          doesn't get cut off mid-way.
        </Text>
        <div className="mt-3 max-w-[180px]">
          <TextField label="Active window (seconds)" value={activeWindow} onChange={setActiveWindow} />
        </div>
      </Card>

      <div className="flex items-center gap-3">
        <Button onPress={handleSave} loading={busy}>
          Save
        </Button>
        {message && (
          <span className={['text-sm', message.isError ? 'text-danger' : 'text-success'].join(' ')}>
            {message.text}
          </span>
        )}
        {verifying && <span className="text-sm text-text opacity-70">Verifying pairing...</span>}
      </div>

      {toast && <Toast message={toast.text} tone={toast.tone} onDismiss={() => setToast(null)} durationMs={6000} />}
    </div>
  )
}
