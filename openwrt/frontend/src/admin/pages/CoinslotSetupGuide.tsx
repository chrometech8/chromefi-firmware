import { useEffect, useState, type ReactNode } from 'react'
import { Button, Card, Text } from '@ds'
import type { ViewKey } from '../navItems.tsx'

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-[1.75rem] w-[1.75rem] shrink-0 items-center justify-center rounded-full bg-accent-bg text-sm font-semibold text-accent">
        {n}
      </span>
      <div className="flex min-w-0 flex-col gap-1 text-sm text-text">
        <strong className="text-text-heading">{title}</strong>
        {children}
      </div>
    </li>
  )
}

/** Coinslot page: how to pair an ESP32 with this router - the steps for a
 * freshly flashed antenna. Open by itself while the coinslot is offline
 * (a new setup, or something to check); folded away once it's online. */
export function CoinslotSetupGuide({
  online,
  coinPin,
  relayPin,
  onNavigate,
}: {
  online: boolean | null
  coinPin: string
  relayPin: string
  onNavigate?: (v: ViewKey) => void
}) {
  const [open, setOpen] = useState(false)
  // Follow the status until the owner opens or closes it themselves.
  const [touched, setTouched] = useState(false)
  useEffect(() => {
    if (!touched && online !== null) setOpen(!online)
  }, [online, touched])

  function toggle() {
    setTouched(true)
    setOpen((o) => !o)
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Text variant="title">Pair the ESP32 coinslot</Text>
          <Text variant="caption" muted>
            {online
              ? 'Paired and online. The steps are here for a new or replaced ESP32.'
              : 'New antenna, or a newly flashed ESP32? Follow these steps once to connect the coinslot.'}
          </Text>
        </div>
        <Button variant="secondary" size="sm" onPress={toggle}>
          {open ? 'Hide steps' : 'Show steps'}
        </Button>
      </div>

      {open && (
        <ol className="mt-4 flex flex-col gap-4">
          <Step n={1} title="Wire the board">
            <span>
              Coin acceptor pulse wire to GPIO {coinPin || '15'}, relay signal to GPIO {relayPin || '2'} (the pins under
              Hardware Pins below). The coin acceptor's 12V supply is separate.
            </span>
          </Step>
          <Step n={2} title="Flash the ESP32 with the ChromeFi Flasher">
            <span>Connect the ESP32 to a Windows PC by USB and open the ChromeFi Flasher:</span>
            <ul className="flex list-disc flex-col gap-1 pl-[1.25rem]">
              <li>Pick the ESP32's COM port.</li>
              <li>
                Router IP: <span className="font-mono">10.0.0.1</span>. Leave <strong>Shared Secret</strong> blank, so a
                new random one is made for this unit.
              </li>
              <li>Keep "Provision device after flashing" ticked, and set the same pins as step 1.</li>
              <li>Click Flash and don't unplug the cable until it says it's done.</li>
            </ul>
          </Step>
          <Step n={3} title="Copy the shared secret">
            <span>
              When it finishes, the Flasher shows the shared secret it gave this ESP32. Copy it. Every flash makes a new
              one, so after re-flashing always copy the new secret.
            </span>
          </Step>
          <Step n={4} title="Paste it on this router">
            <span>
              Go to Settings, paste it into "Shared secret (ESP32 &lt;-&gt; router)" and click Save. The ESP32's address
              doesn't need entering: the router learns it by itself.
            </span>
            {onNavigate && (
              <div>
                <Button size="sm" onPress={() => onNavigate('settings')}>
                  Open Settings
                </Button>
              </div>
            )}
          </Step>
          <Step n={5} title="Power it on near the antenna">
            <span>
              Unplug the USB cable and power the ESP32 from the machine. It joins the router's hidden
              ChromeFi-ESP32-Link WiFi by itself (nothing to set up), and within a few seconds the badge at the top of
              this page turns <strong>Coinslot Online</strong>. Then tap "Insert Coins" on the portal and drop a coin to
              test.
            </span>
          </Step>
        </ol>
      )}

      {open && !online && (
        <div className="mt-4 flex flex-col gap-1 border-t border-border pt-3 text-sm text-text">
          <strong className="text-text-heading">Still offline after a minute?</strong>
          <ul className="flex list-disc flex-col gap-1 pl-[1.25rem]">
            <li>
              The secret on Settings must be the one from the <em>latest</em> flash: re-copy it from the Flasher.
            </li>
            <li>Check the ESP32 has power (its LED is on).</li>
            <li>Move it closer to the antenna: a weak WiFi signal stops it from joining.</li>
            <li>Power-cycle the ESP32 once.</li>
          </ul>
        </div>
      )}
    </Card>
  )
}
