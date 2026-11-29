import { useEffect, useState } from 'react'
import { Alert, Badge, Button, Card, Text, TextField } from '@ds'
import { ApiError } from '../../api.ts'
import {
  activateLicense,
  applyFirmwareUpdate,
  checkFirmwareUpdate,
  getLicenseStatus,
  getSystemHealth,
  reboot,
  saveSettings,
  shutdown,
  type FirmwareUpdateCheck,
  type LicenseStatus,
  type SystemHealth,
} from '../api.ts'

/** "2 days 14 hours left" above one day; "3 hours 12 minutes left" once
 * it's down to the final day -- finer-grained the closer it gets, since
 * "X days" alone stops being useful information once X is 0. */
function formatTrialRemaining(totalSeconds: number): string {
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)

  if (days > 0) return `${days} day${days === 1 ? '' : 's'} ${hours} hour${hours === 1 ? '' : 's'} left`
  if (hours > 0) return `${hours} hour${hours === 1 ? '' : 's'} ${minutes} minute${minutes === 1 ? '' : 's'} left`
  return `${minutes} minute${minutes === 1 ? '' : 's'} left`
}

export function SystemPage() {
  const [health, setHealth] = useState<SystemHealth | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [message, setMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [rebooting, setRebooting] = useState(false)
  const [shuttingDown, setShuttingDown] = useState(false)

  const [license, setLicense] = useState<LicenseStatus | null>(null)
  // Ticks down locally between refreshLicense() calls so the badge updates
  // every second without hitting the router's own (shell-script-backed,
  // not cheap to spam) license-status endpoint that often.
  const [liveSecondsLeft, setLiveSecondsLeft] = useState(0)
  const [licenseKey, setLicenseKey] = useState('')
  const [licenseUsername, setLicenseUsername] = useState('')
  const [licensePassword, setLicensePassword] = useState('')
  const [licenseBusy, setLicenseBusy] = useState(false)
  const [licenseMessage, setLicenseMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)

  const [firmware, setFirmware] = useState<FirmwareUpdateCheck | null>(null)
  const [checkingFirmware, setCheckingFirmware] = useState(false)
  const [updatingFirmware, setUpdatingFirmware] = useState(false)
  const [firmwareMessage, setFirmwareMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)

  function refreshLicense() {
    return getLicenseStatus()
      .then((status) => {
        setLicense(status)
        setLiveSecondsLeft(status.seconds_left)
      })
      .catch(() => {})
  }

  useEffect(() => {
    getSystemHealth().then(setHealth).catch(() => {})
    refreshLicense()
  }, [])

  useEffect(() => {
    if (license?.state !== 'trial') return
    const timer = setInterval(() => {
      setLiveSecondsLeft((seconds) => {
        if (seconds <= 1) {
          // Hit zero -- re-check with the router for the authoritative
          // expired transition instead of just freezing the badge at 0,
          // which would keep saying "trial" after it's actually over.
          refreshLicense()
          return 0
        }
        return seconds - 1
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [license?.state])

  useEffect(() => {
    if (license?.state !== 'trial') return
    // Browsers throttle/suspend timers in a backgrounded tab, so the
    // 1-second tick above can fall behind while this page isn't visible --
    // re-sync with the router the moment the admin switches back to it.
    function onVisible() {
      if (document.visibilityState === 'visible') refreshLicense()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [license?.state])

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

  async function handleCheckFirmwareUpdate() {
    setCheckingFirmware(true)
    setFirmwareMessage(undefined)
    try {
      const result = await checkFirmwareUpdate()
      setFirmware(result)
      if (!result.updateAvailable) {
        setFirmwareMessage({ text: "You're already running the latest version.", isError: false })
      }
    } catch (err) {
      setFirmwareMessage({ text: err instanceof ApiError ? err.message : 'Failed to check for updates', isError: true })
    } finally {
      setCheckingFirmware(false)
    }
  }

  async function handleApplyFirmwareUpdate() {
    if (!firmware?.updateAvailable) return
    if (
      !window.confirm(
        `Update to v${firmware.latestVersion} now? The router will be unreachable for 1-2 minutes while it flashes and reboots. Your settings (WiFi, rates, license, etc.) are kept -- this is an in-place update, not a reset. Do not unplug power during this time.`,
      )
    )
      return

    setUpdatingFirmware(true)
    setFirmwareMessage(undefined)
    try {
      const result = await applyFirmwareUpdate()
      setFirmwareMessage({
        text: `${result.message}. This page will stop responding shortly -- reload it in a couple of minutes.`,
        isError: false,
      })
    } catch (err) {
      setFirmwareMessage({ text: err instanceof ApiError ? err.message : 'Failed to start the update', isError: true })
      setUpdatingFirmware(false)
    }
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
          <div>Firmware: v{health?.chromefi_version ?? '-'}</div>
        </div>
      </Card>

      <Card>
        <Text variant="title">Firmware Update</Text>
        <div className="mt-3 flex flex-col gap-4">
          <Text variant="caption" muted>
            Updates in place over the network -- WiFi, rates, license, and all other settings are kept, same as any
            normal OpenWrt sysupgrade. The router is unreachable for 1-2 minutes while it flashes and reboots.
          </Text>

          {firmware && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-text">Installed: v{firmware.currentVersion}</span>
              <span className="text-sm text-text">Latest: v{firmware.latestVersion}</span>
              {firmware.updateAvailable ? (
                <Badge tone="accent">Update available</Badge>
              ) : (
                <Badge tone="success">Up to date</Badge>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onPress={handleCheckFirmwareUpdate} loading={checkingFirmware}>
              Check for Updates
            </Button>
            {firmware?.updateAvailable && (
              <Button onPress={handleApplyFirmwareUpdate} loading={updatingFirmware}>
                Update to v{firmware.latestVersion}
              </Button>
            )}
            {firmwareMessage && (
              <span className={['text-sm', firmwareMessage.isError ? 'text-danger' : 'text-success'].join(' ')}>
                {firmwareMessage.text}
              </span>
            )}
          </div>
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
            {license?.state === 'trial' && <Badge tone="accent">Trial — {formatTrialRemaining(liveSecondsLeft)}</Badge>}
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
