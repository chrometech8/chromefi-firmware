import { useEffect, useRef, useState } from 'react'
import { Alert, Badge, Button, Card, Text, TextField } from '@ds'
import { ApiError } from '../../api.ts'
import { HardResetCard } from './HardResetCard.tsx'
import { MachineAliasField } from './MachineAliasField.tsx'
import { SystemOptionsCard } from './SystemOptionsCard.tsx'
import {
  aliasError,
  activateLicense,
  applyFirmwareUpdate,
  applyManualFirmware,
  checkFirmwareUpdate,
  discardManualFirmware,
  getLicenseStatus,
  LICENSE_OFFLINE_DAYS,
  getSystemHealth,
  reboot,
  saveSettings,
  shutdown,
  uploadFirmware,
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

function formatMb(bytes: number): string {
  return `${(bytes / 1048576).toFixed(1)} MB`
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
  const [licenseAlias, setLicenseAlias] = useState('')
  const [licenseBusy, setLicenseBusy] = useState(false)
  const [licenseMessage, setLicenseMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)

  const [firmware, setFirmware] = useState<FirmwareUpdateCheck | null>(null)
  const [checkingFirmware, setCheckingFirmware] = useState(false)
  const [updatingFirmware, setUpdatingFirmware] = useState(false)
  const [firmwareMessage, setFirmwareMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)

  // Manual update: the owner picks a .bin, the router stages + validates it
  // (upload-firmware), and only an explicit second confirm flashes it.
  const manualFileInputRef = useRef<HTMLInputElement>(null)
  const [stagedFirmware, setStagedFirmware] = useState<{ name: string; size: number; sha256: string } | null>(null)
  const [manualBusy, setManualBusy] = useState<'upload' | 'apply' | 'discard' | null>(null)
  const [manualInstalling, setManualInstalling] = useState(false)
  const [manualMessage, setManualMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)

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
    const alias = licenseAlias.trim()
    const invalidAlias = aliasError(alias)
    if (invalidAlias) return setLicenseMessage({ text: `Alias: ${invalidAlias}`, isError: true })
    setLicenseBusy(true)
    setLicenseMessage(undefined)
    try {
      await activateLicense({ licenseKey, username: licenseUsername, password: licensePassword, alias })
      setLicensePassword('')
      setLicenseAlias('')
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

  async function handleManualFile(file: File) {
    setManualMessage(undefined)
    setStagedFirmware(null)
    if (!file.name.toLowerCase().endsWith('.bin')) {
      setManualMessage({ text: 'Pick the ChromeFi sysupgrade .bin file.', isError: true })
      return
    }
    setManualBusy('upload')
    try {
      const result = await uploadFirmware(file)
      setStagedFirmware({ name: file.name, size: result.size, sha256: result.sha256 })
      setManualMessage({ text: 'File checked - compatible with this router. Review it below, then install.', isError: false })
    } catch (err) {
      setManualMessage({ text: err instanceof ApiError ? err.message : 'Upload failed', isError: true })
    } finally {
      setManualBusy(null)
    }
  }

  async function handleApplyManualFirmware() {
    if (!stagedFirmware) return
    if (
      !window.confirm(
        `Install ${stagedFirmware.name} now? The router will be unreachable for 1-2 minutes while it flashes and reboots. Your settings (WiFi, rates, license, etc.) are kept. Do not unplug power during this time.`,
      )
    )
      return
    setManualBusy('apply')
    setManualMessage(undefined)
    try {
      const result = await applyManualFirmware()
      setManualInstalling(true)
      setManualMessage({
        text: `${result.message}. This page will stop responding shortly -- reload it in a couple of minutes.`,
        isError: false,
      })
    } catch (err) {
      setManualMessage({ text: err instanceof ApiError ? err.message : 'Failed to start the update', isError: true })
    } finally {
      setManualBusy(null)
    }
  }

  async function handleDiscardManualFirmware() {
    setManualBusy('discard')
    try {
      await discardManualFirmware()
    } catch {
      // Nothing useful to show - it lives in RAM and is gone on reboot anyway.
    }
    setStagedFirmware(null)
    setManualMessage(undefined)
    setManualBusy(null)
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
              <Button onPress={handleApplyFirmwareUpdate} loading={updatingFirmware} disabled={manualInstalling}>
                Update to v{firmware.latestVersion}
              </Button>
            )}
            {firmwareMessage && (
              <span className={['text-sm', firmwareMessage.isError ? 'text-danger' : 'text-success'].join(' ')}>
                {firmwareMessage.text}
              </span>
            )}
          </div>

          <div className="mt-2 flex flex-col gap-3 border-t border-border pt-4">
            <Text variant="title">Manual Update</Text>
            <Text variant="caption" muted>
              No internet on the router, or were you given a firmware file? Upload the ChromeFi sysupgrade .bin (from
              your ChromeFi Manager Downloads page). The router checks it first and only installs it after you confirm.
              Settings are kept, same as the online update.
            </Text>

            <input
              ref={manualFileInputRef}
              type="file"
              accept=".bin,application/octet-stream"
              disabled={manualBusy !== null || manualInstalling}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) handleManualFile(file)
              }}
              className="hidden"
            />

            {stagedFirmware && (
              <div className="flex flex-col gap-1 text-sm text-text">
                <span>
                  File: <span className="font-mono">{stagedFirmware.name}</span> ({formatMb(stagedFirmware.size)})
                </span>
                <span className="break-all">
                  SHA-256: <span className="font-mono">{stagedFirmware.sha256}</span>
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                onPress={() => manualFileInputRef.current?.click()}
                loading={manualBusy === 'upload'}
                disabled={manualBusy !== null || manualInstalling || updatingFirmware}
              >
                {stagedFirmware ? 'Choose Another File' : 'Upload Firmware File'}
              </Button>
              {stagedFirmware && (
                <Button
                  onPress={handleApplyManualFirmware}
                  loading={manualBusy === 'apply'}
                  disabled={manualBusy !== null || manualInstalling || updatingFirmware}
                >
                  Install Firmware
                </Button>
              )}
              {stagedFirmware && !manualInstalling && (
                <Button
                  variant="secondary"
                  onPress={handleDiscardManualFirmware}
                  loading={manualBusy === 'discard'}
                  disabled={manualBusy !== null}
                >
                  Discard
                </Button>
              )}
              {manualBusy === 'upload' && (
                <Text variant="caption" muted>
                  Uploading and checking - this can take up to a minute...
                </Text>
              )}
              {manualMessage && (
                <span className={['text-sm', manualMessage.isError ? 'text-danger' : 'text-success'].join(' ')}>
                  {manualMessage.text}
                </span>
              )}
            </div>
          </div>
        </div>
      </Card>

      <SystemOptionsCard />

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
            {license?.state === 'unverified' && <Badge tone="danger">Not confirmed</Badge>}
            {license?.license_key && <span className="text-sm text-text">Key: {license.license_key}</span>}
          </div>

          {license?.device_mac && (
            <Text variant="caption" muted>
              This router's device ID (enter this as "Device ID" when issuing a license in ChromeFi Manager):{' '}
              <span className="font-mono text-text">{license.device_mac}</span>
            </Text>
          )}

          {(license?.state === 'active' || license?.state === 'unverified') && (
            <MachineAliasField
              key={license.alias}
              alias={license.alias}
              pending={license.alias_pending}
              onSaved={() => {
                void refreshLicense()
                // The heartbeat it started takes a few seconds: show when it landed.
                setTimeout(() => void refreshLicense(), 8000)
              }}
            />
          )}

          {license?.state === 'expired' && (
            <Alert tone="warning">
              Your trial has ended. Settings, WiFi Rates, Vouchers, and the client coinslot/voucher redemption are
              blocked until a license is activated below.
            </Alert>
          )}

          {license?.state === 'unverified' && (
            <Alert tone="warning">
              This router hasn't been able to confirm its license with ChromeFi Manager for {LICENSE_OFFLINE_DAYS} days, so
              Settings, WiFi Rates, Vouchers, and the client coinslot/voucher redemption are blocked. Connect it to the
              internet: it unlocks within a few minutes, no new key needed.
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
            <TextField
              label="Alias (optional)"
              value={licenseAlias}
              onChange={setLicenseAlias}
              placeholder="Plaza branch"
              hint="This machine's name in ChromeFi Manager. Leave it blank to keep the name it already has there."
            />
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

      <HardResetCard />
    </div>
  )
}
