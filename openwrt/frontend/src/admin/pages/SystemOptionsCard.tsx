import { useEffect, useState } from 'react'
import { Alert, Badge, Button, Card, Checkbox, Modal, Text, Toggle } from '@ds'
import { ApiError } from '../../api.ts'
import { getSystemOptions, saveSystemOptions, type SystemOptions } from '../api.ts'

type Key = 'pause_enabled' | 'ssh_enabled' | 'ssh_wifi_enabled'

/** System page: feature switches (cgi-bin/system-options). */
export function SystemOptionsCard() {
  const [opts, setOpts] = useState<SystemOptions | null>(null)
  const [busy, setBusy] = useState<Key | null>(null)
  const [error, setError] = useState<string>()
  // Turning SSH off goes through a warning first; the switch stays on until confirmed.
  const [sshWarning, setSshWarning] = useState(false)
  const [understood, setUnderstood] = useState(false)
  // Turning SSH over the WiFi on goes through a warning too; off is immediate.
  const [wifiWarning, setWifiWarning] = useState(false)

  useEffect(() => {
    getSystemOptions()
      .then(setOpts)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Couldn’t load these settings.'))
  }, [])

  async function save(key: Key, on: boolean) {
    setBusy(key)
    setError(undefined)
    try {
      setOpts(await saveSystemOptions({ [key]: on ? 1 : 0 }))
      return true
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t go through - check the router is reachable.')
      return false
    } finally {
      setBusy(null)
    }
  }

  function onSshToggle(on: boolean) {
    if (on) {
      save('ssh_enabled', true)
      return
    }
    setUnderstood(false)
    setSshWarning(true)
  }

  function onSshWifiToggle(on: boolean) {
    if (!on) {
      save('ssh_wifi_enabled', false)
      return
    }
    setWifiWarning(true)
  }

  return (
    <Card>
      <div className="flex flex-col gap-4">
        <Text variant="title">Features & Access</Text>
        {error && <Alert tone="danger">{error}</Alert>}
        {opts && (
          <>
            <Toggle
              checked={opts.pause_enabled === 1}
              onChange={(v) => save('pause_enabled', v)}
              disabled={busy !== null}
              label="Let customers pause their time"
              hint={
                opts.pause_enabled
                  ? 'The portal shows a Pause button; paused time is kept for 30 days.'
                  : 'No Pause button on the portal. Time already paused can still be resumed.'
              }
            />
            <div className="flex flex-col gap-2">
              <Toggle
                checked={opts.ssh_enabled === 1}
                onChange={onSshToggle}
                disabled={busy !== null}
                label="SSH access"
                hint={
                  !opts.ssh_enabled
                    ? 'Off everywhere, wired port included. Turn it back on here when support needs it.'
                    : opts.ssh_wifi_enabled
                      ? 'Remote login for support, over the wired port and the WiFi.'
                      : 'Remote login for support, over the wired port only.'
                }
              />
              <Toggle
                checked={opts.ssh_wifi_enabled === 1}
                onChange={onSshWifiToggle}
                disabled={busy !== null || !opts.ssh_enabled}
                label="SSH over WiFi"
                hint={
                  opts.ssh_wifi_enabled
                    ? 'Anyone on the WiFi can reach the SSH login. Turn this off once the technician is done.'
                    : 'Off: only a PC on the wired port can reach SSH. Turn on for a technician without a cable (e.g. the ChromeFi Flasher’s return-to-stock tool).'
                }
              />
              <div>
                <Badge tone={opts.ssh_running ? 'success' : 'neutral'}>
                  {opts.ssh_running ? 'SSH server running' : 'SSH server stopped'}
                </Badge>
              </div>
            </div>
          </>
        )}
      </div>

      <Modal
        open={sshWarning}
        onClose={() => setSshWarning(false)}
        title="Turn off SSH access?"
        size="sm"
        footer={
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onPress={() => setSshWarning(false)}>
              Keep SSH on
            </Button>
            <Button
              variant="danger"
              disabled={!understood}
              loading={busy === 'ssh_enabled'}
              onPress={async () => {
                if (await save('ssh_enabled', false)) setSshWarning(false)
              }}
            >
              Turn off SSH
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <Alert tone="warning">
            Nobody can log in to the router over SSH while this is off - not over the WiFi, not over the wired port.
          </Alert>
          <ul className="flex list-disc flex-col gap-2 pl-[20px] text-sm text-text">
            <li>
              <strong className="text-text-heading">ChromeTech support is locked out too.</strong> They can’t fix or
              check this router remotely until SSH is turned back on.
            </li>
            <li>
              <strong className="text-text-heading">This page is the only way back.</strong> SSH can only be turned on
              again from System → Features &amp; Access on this admin page.
            </li>
            <li>
              <strong className="text-text-heading">Keep your admin password safe.</strong> If it is lost while SSH is
              off, the router can only be recovered with OpenWrt failsafe mode (a reset done at the router itself).
            </li>
            <li>
              <strong className="text-text-heading">It stays off</strong> after reboots and firmware updates, until you
              turn it back on.
            </li>
          </ul>
          <Checkbox
            label="I understand, and I can still log in to this admin page"
            checked={understood}
            onChange={setUnderstood}
          />
        </div>
      </Modal>

      <Modal
        open={wifiWarning}
        onClose={() => setWifiWarning(false)}
        title="Allow SSH over the WiFi?"
        size="sm"
        footer={
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onPress={() => setWifiWarning(false)}>
              Keep it wired only
            </Button>
            <Button
              variant="danger"
              loading={busy === 'ssh_wifi_enabled'}
              onPress={async () => {
                if (await save('ssh_wifi_enabled', true)) setWifiWarning(false)
              }}
            >
              Allow over WiFi
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <Alert tone="warning">
            Your WiFi is open, so every customer’s phone could reach the router’s SSH login while this is on.
          </Alert>
          <ul className="flex list-disc flex-col gap-2 pl-[20px] text-sm text-text">
            <li>
              <strong className="text-text-heading">The root password still protects it.</strong> Nobody gets in
              without it, but customers can try.
            </li>
            <li>
              <strong className="text-text-heading">Turn it off when the technician is done.</strong> It stays on
              after reboots and firmware updates until you turn it off here; a factory reset turns it off.
            </li>
          </ul>
        </div>
      </Modal>
    </Card>
  )
}
