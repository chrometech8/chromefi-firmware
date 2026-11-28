import { useEffect, useState } from 'react'
import { Alert, Badge, Button, Card, Text, TextField } from '@ds'
import { ApiError } from '../../api.ts'
import {
  activateLicense,
  getLicenseStatus,
  getSystemHealth,
  reboot,
  saveSettings,
  shutdown,
  type LicenseStatus,
  type SystemHealth,
} from '../api.ts'

export function SystemPage() {
  const [health, setHealth] = useState<SystemHealth | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [message, setMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [rebooting, setRebooting] = useState(false)
  const [shuttingDown, setShuttingDown] = useState(false)

  const [license, setLicense] = useState<LicenseStatus | null>(null)
  const [licenseKey, setLicenseKey] = useState('')
  const [licenseUsername, setLicenseUsername] = useState('')
  const [licensePassword, setLicensePassword] = useState('')
  const [licenseBusy, setLicenseBusy] = useState(false)
  const [licenseMessage, setLicenseMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)

  function refreshLicense() {
    return getLicenseStatus().then(setLicense).catch(() => {})
  }

  useEffect(() => {
    getSystemHealth().then(setHealth).catch(() => {})
    refreshLicense()
  }, [])

  async function handleActivateLicense() {
    if (!licenseKey || !licenseUsername || !licensePassword) return
    setLicenseBusy(true)
    setLicenseMessage(undefined)
    try {
      await activateLicense({ licenseKey, username: licenseUsername, password: licensePassword })
      setLicensePassword('')
      setLicenseMessage({ text: 'License activated.', isError: false })
      await refreshLicense()
    } catch (err) {
      setLicenseMessage({ text: err instanceof ApiError ? err.message : 'Failed to activate license', isError: true })
    } finally {
      setLicenseBusy(false)
    }
  }

  async function handlePasswordChange() {
    if (!newPassword) return
    setBusy(true)
    setMessage(undefined)
    try {
      await saveSettings({ new_password: newPassword })
      setNewPassword('')
      setMessage({ text: 'Password updated.', isError: false })
    } catch (err) {
      setMessage({ text: err instanceof ApiError ? err.message : 'Failed to update password', isError: true })
    } finally {
      setBusy(false)
    }
  }

  async function handleReboot() {
    if (!window.confirm('Reboot the router now? Connected clients will briefly lose WiFi.')) return
    setRebooting(true)
    await reboot().catch(() => {})
  }

  async function handleShutdown() {
    if (
      !window.confirm(
        'Shut down the router now? Unlike reboot, it will NOT come back online by itself - someone has to physically unplug and reconnect its power to turn it back on.',
      )
    )
      return
    setShuttingDown(true)
    await shutdown().catch(() => {})
  }

  return (
    <div className="flex flex-col gap-6">
      <Text variant="display">System</Text>

      <Card>
        <Text variant="title">Board Info</Text>
        <div className="mt-3 grid grid-cols-2 gap-2 text-sm text-text lg:grid-cols-3">
          <div>CPU Load: {health?.cpu_load ?? '-'}</div>
          <div>RAM used: {health?.mem_used_pct ?? '-'}%</div>
          <div>
            Flash: {health?.flash_used_mb ?? '-'}/{health?.flash_total_mb ?? '-'} MB
          </div>
          <div>WiFi clients: {health?.wifi_clients ?? '-'}</div>
          <div>WAN: {health?.wan_up ? 'Online' : 'Offline'}</div>
        </div>
      </Card>

      <Card>
        <Text variant="title">Admin Password</Text>
        <div className="mt-3 flex max-w-sm flex-col gap-4">
          <TextField label="New password" kind="password" value={newPassword} onChange={setNewPassword} />
          <div className="flex items-center gap-3">
            <Button onPress={handlePasswordChange} loading={busy}>
              Update Password
            </Button>
            {message && (
              <span className={['text-sm', message.isError ? 'text-danger' : 'text-success'].join(' ')}>
                {message.text}
              </span>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <Text variant="title">License Activation</Text>
        <div className="mt-3 flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            {license?.state === 'active' && <Badge tone="success">Active</Badge>}
            {license?.state === 'trial' && (
              <Badge tone="accent">
                Trial — {license.days_left} day{license.days_left === 1 ? '' : 's'} left
              </Badge>
            )}
            {license?.state === 'expired' && <Badge tone="danger">Trial expired</Badge>}
            {license?.license_key && <span className="text-sm text-text">Key: {license.license_key}</span>}
          </div>

          {license?.device_mac && (
            <Text variant="caption" muted>
              This router's device ID (enter this as "Device ID" when issuing a license in ChromeFi Manager):{' '}
              <span className="font-mono text-text">{license.device_mac}</span>
            </Text>
          )}

          {license?.state === 'expired' && (
            <Alert tone="warning">
              Your trial has ended. Settings, WiFi Rates, Vouchers, and the client coinslot/voucher redemption are
              blocked until a license is activated below.
            </Alert>
          )}

          <div className="flex max-w-sm flex-col gap-4">
            <TextField label="License Key" value={licenseKey} onChange={setLicenseKey} placeholder="CF7K9QZXM2B8WL" />
            <TextField
              label="Username"
              kind="email"
              value={licenseUsername}
              onChange={setLicenseUsername}
              placeholder="you@example.com"
            />
            <TextField label="Password" kind="password" value={licensePassword} onChange={setLicensePassword} />
            <div className="flex items-center gap-3">
              <Button onPress={handleActivateLicense} loading={licenseBusy}>
                Activate
              </Button>
              {licenseMessage && (
                <span className={['text-sm', licenseMessage.isError ? 'text-danger' : 'text-success'].join(' ')}>
                  {licenseMessage.text}
                </span>
              )}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <Text variant="title">Power</Text>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="danger" onPress={handleReboot} loading={rebooting} disabled={shuttingDown}>
            Reboot Router
          </Button>
          <Button variant="danger" onPress={handleShutdown} loading={shuttingDown} disabled={rebooting}>
            Shutdown Router
          </Button>
        </div>
      </Card>
    </div>
  )
}
