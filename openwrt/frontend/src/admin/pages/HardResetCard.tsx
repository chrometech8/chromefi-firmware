import { useState } from 'react'
import { Alert, Button, Card, Checkbox, Modal, Text, TextField } from '@ds'
import { ApiError } from '../../api.ts'
import { factoryReset } from '../api.ts'

/** System page: hard reset (cgi-bin/factory-reset). Wipes the router's
 * data and settings but keeps the firmware that is installed now. */
export function HardResetCard() {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [keepLicense, setKeepLicense] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [done, setDone] = useState<{ keptLicense: boolean } | null>(null)

  function openModal() {
    setTyped('')
    setKeepLicense(true)
    setError(undefined)
    setOpen(true)
  }

  async function handleReset() {
    setBusy(true)
    setError(undefined)
    try {
      const res = await factoryReset(keepLicense)
      setOpen(false)
      setDone({ keptLicense: res.kept_license })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t go through - check the router is reachable.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <div className="flex flex-col gap-3">
        <Text variant="title">Hard Reset</Text>
        <Text variant="body">
          Erases everything saved on this router and starts it fresh, on the firmware version it has now. Use it when
          handing the machine to a new owner or when its settings are beyond fixing.
        </Text>
        {done ? (
          <Alert tone="warning">
            Resetting. The router reboots in a few seconds and is back in about 2 minutes. Its WiFi name and admin
            password go back to the defaults, so connect to the default WiFi and log in again with the default admin
            password.
            {done.keptLicense
              ? ' The license and coinslot pairing were kept.'
              : ' Activate the license again under System, and pair the coinslot again.'}
          </Alert>
        ) : (
          <div>
            <Button variant="danger" onPress={openModal}>
              Hard Reset…
            </Button>
          </div>
        )}
      </div>

      <Modal
        open={open}
        onClose={() => !busy && setOpen(false)}
        title="Hard reset this router?"
        size="sm"
        footer={
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onPress={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" disabled={typed.trim() !== 'RESET'} loading={busy} onPress={handleReset}>
              Erase and reboot
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <Alert tone="danger">This can’t be undone. Note down your rates and anything else you want to set up again.</Alert>
          <div className="flex flex-col gap-2 text-sm text-text">
            <strong className="text-text-heading">Erased</strong>
            <ul className="flex list-disc flex-col gap-1 pl-[20px]">
              <li>Sales, transactions and earnings</li>
              <li>Vouchers, rates, campaigns and the portal design</li>
              <li>Customers’ remaining and paused time</li>
              <li>WiFi name and password, and the admin password (back to the defaults)</li>
            </ul>
            <strong className="text-text-heading">Kept</strong>
            <ul className="flex list-disc flex-col gap-1 pl-[20px]">
              <li>The installed firmware version</li>
              {keepLicense && <li>The license and the coinslot pairing</li>}
            </ul>
          </div>
          <Checkbox
            label="Keep the license and coinslot pairing"
            checked={keepLicense}
            onChange={setKeepLicense}
          />
          {!keepLicense && (
            <Alert tone="warning">
              The license key has to be entered again, and the coinslot has to be re-paired at the machine (USB).
            </Alert>
          )}
          <TextField label="Type RESET to confirm" value={typed} onChange={setTyped} />
          {error && <span className="text-sm text-danger">{error}</span>}
        </div>
      </Modal>
    </Card>
  )
}
