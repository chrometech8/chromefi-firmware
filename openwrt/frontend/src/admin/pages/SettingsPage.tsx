import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, CopyButton, Text, TextField } from '@ds'
import { applyAdminTheme, THEMES, type ThemeId } from '../../themes.ts'
import { ApiError } from '../../api.ts'
import defaultBgImage from '../../assets/chromefi-bg.jpg'
import { getSettings, removePortalBg, saveSettings, uploadPortalBg } from '../api.ts'

// Downscales/recompresses client-side before upload so a vendo owner's
// phone photo (easily 4000px, several MB) stays well under
// upload-portal-bg's MAX_BODY_BYTES - sent as a raw Blob (not base64),
// since the router has no base64 decoder available.
function resizeImageFile(file: File, maxDim = 1200, quality = 0.82): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read file'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('Could not decode image'))
      img.onload = () => {
        let { width, height } = img
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height)
          width = Math.round(width * scale)
          height = Math.round(height * scale)
        }
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          reject(new Error('Canvas unsupported'))
          return
        }
        ctx.drawImage(img, 0, 0, width, height)
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode image'))), 'image/jpeg', quality)
      }
      img.src = reader.result as string
    }
    reader.readAsDataURL(file)
  })
}

export function SettingsPage() {
  const [minutesPerPeso, setMinutesPerPeso] = useState('')
  const [portalTitle, setPortalTitle] = useState('')
  const [sharedSecret, setSharedSecret] = useState('')
  const [secretWeak, setSecretWeak] = useState(false)
  const [guestSsid, setGuestSsid] = useState('')
  const [theme, setTheme] = useState<ThemeId>('cyan')
  const [themeBusy, setThemeBusy] = useState(false)
  const [portalBg, setPortalBg] = useState(false)
  const [portalBgV, setPortalBgV] = useState(0)
  const [bgBusy, setBgBusy] = useState(false)
  const [bgError, setBgError] = useState<string | undefined>(undefined)
  const bgFileInputRef = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<{ text: string; isError: boolean } | undefined>(undefined)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getSettings().then((s) => {
      setMinutesPerPeso(String(s.minutes_per_peso))
      setPortalTitle(s.portal_title)
      setSharedSecret(s.shared_secret)
      setSecretWeak(!!s.secret_weak)
      setGuestSsid(s.guest_ssid)
      setTheme((s.theme as ThemeId) || 'cyan')
      setPortalBg(!!s.portal_bg)
      setPortalBgV(s.portal_bg_v)
    })
  }, [])

  async function handleBgFile(file: File) {
    setBgError(undefined)
    setBgBusy(true)
    try {
      const blob = await resizeImageFile(file)
      const res = await uploadPortalBg(blob)
      setPortalBg(true)
      setPortalBgV(res.portal_bg_v)
    } catch (err) {
      setBgError(err instanceof ApiError || err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setBgBusy(false)
    }
  }

  async function handleRemoveBg() {
    setBgBusy(true)
    setBgError(undefined)
    try {
      await removePortalBg()
      setPortalBg(false)
    } catch (err) {
      setBgError(err instanceof ApiError ? err.message : 'Remove failed')
    } finally {
      setBgBusy(false)
    }
  }

  async function handleThemeSelect(id: ThemeId) {
    const previous = theme
    setTheme(id)
    applyAdminTheme(THEMES.find((t) => t.id === id) ?? THEMES[0])
    setThemeBusy(true)
    try {
      await saveSettings({ theme: id })
    } catch {
      // Revert the preview if the save itself failed - otherwise the
      // dashboard would show a theme the portal/backend never agreed to.
      setTheme(previous)
      applyAdminTheme(THEMES.find((t) => t.id === previous) ?? THEMES[0])
    } finally {
      setThemeBusy(false)
    }
  }

  async function handleSave() {
    const ssid = guestSsid.trim()
    const ssidProblem = !ssid
      ? 'Enter a WiFi network name.'
      : new TextEncoder().encode(ssid).length > 32
        ? 'WiFi name is too long - 32 characters at most (emoji count as 2-4).'
        : /["\\\u0000-\u001f\u007f]/.test(ssid)
          ? 'WiFi name can’t contain quotes or backslashes.'
          : ''
    if (ssidProblem) {
      setMessage({ text: ssidProblem, isError: true })
      return
    }
    setBusy(true)
    setMessage(undefined)
    try {
      await saveSettings({
        minutes_per_peso: parseInt(minutesPerPeso, 10),
        portal_title: portalTitle,
        shared_secret: sharedSecret,
        guest_ssid: ssid,
      })
      setGuestSsid(ssid)
      setMessage({ text: 'Saved.', isError: false })
    } catch (err) {
      setMessage({ text: err instanceof ApiError ? err.message : 'Save failed', isError: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Text variant="display">Settings</Text>

      <Card>
        <Text variant="title">Billing</Text>
        <div className="mt-3 flex max-w-sm flex-col gap-4">
          <TextField
            label="Fallback rate (minutes per peso)"
            value={minutesPerPeso}
            onChange={setMinutesPerPeso}
            hint="Only used when a coin's amount doesn't exactly match one of the tiers configured under WiFi Rates -- e.g. an odd denomination your coin acceptor takes that isn't its own tier there."
          />
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <TextField
                label="Shared secret (ESP32 <-> router)"
                value={sharedSecret}
                onChange={setSharedSecret}
                hint="Pairs the ESP32 with this router: paste the random secret the ChromeFi Flasher showed after provisioning."
              />
            </div>
            <CopyButton getValue={() => sharedSecret} label="Copy shared secret" />
          </div>
          {secretWeak && (
            <Alert tone="warning">
              This shared secret is weak (it's the ESP32's MAC address, or too short), so someone on your WiFi could
              fake coin payments. Reflash the ESP32 with the latest ChromeFi Flasher and paste the new random secret
              here.
            </Alert>
          )}
        </div>
      </Card>

      <Card>
        <Text variant="title">Portal</Text>
        <div className="mt-3 flex max-w-sm flex-col gap-4">
          <TextField label="Portal title" value={portalTitle} onChange={setPortalTitle} />
          <TextField
            label="WiFi Network Name"
            value={guestSsid}
            onChange={setGuestSsid}
            hint={`What customers see in their WiFi list (${new TextEncoder().encode(guestSsid.trim()).length}/32). Renaming restarts the WiFi for a few seconds and customers must pick the new name. The coinslot has its own network and isn't affected.`}
          />
        </div>
      </Card>

      <Card>
        <Text variant="title">Theme</Text>
        <Text variant="caption" muted>
          Applies instantly to this dashboard and to every customer's portal page.
        </Text>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleThemeSelect(t.id)}
              disabled={themeBusy}
              className={[
                'flex flex-col items-center gap-2 rounded-lg border p-3 text-center transition disabled:cursor-not-allowed disabled:opacity-60',
                theme === t.id ? 'border-accent ring-2 ring-accent-border' : 'border-border hover:border-accent-border',
              ].join(' ')}
            >
              <span
                className="h-8 w-full rounded-md"
                style={{ background: `linear-gradient(to right, ${t.accent}, ${t.accentTo}, ${t.accent2})` }}
              />
              <Text variant="caption">{t.label}</Text>
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <Text variant="title">Client Portal Background</Text>
        <Text variant="caption" muted>
          The banner at the top of the client landing page. Without an upload, customers see the ChromeFi default
          below. A wide image (about 3:1, e.g. 1600 × 530 px) works best; it is shown whole, never cropped.
        </Text>
        <div className="mt-3 flex max-w-lg flex-col gap-3">
          <div className="relative">
            <img
              src={portalBg ? `/cgi-bin/portal-bg?v=${portalBgV}` : defaultBgImage}
              alt="Portal background preview"
              className="h-auto w-full rounded-lg border border-border"
            />
            {!portalBg && (
              <span className="absolute top-2 left-2 rounded-full bg-black/60 px-2 py-1 text-sm font-semibold text-white">
                Default
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <input
              ref={bgFileInputRef}
              type="file"
              accept="image/*"
              disabled={bgBusy}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) handleBgFile(file)
              }}
              className="hidden"
            />
            <Button variant="secondary" size="sm" onPress={() => bgFileInputRef.current?.click()} loading={bgBusy}>
              {portalBg ? 'Change Image' : 'Upload Image'}
            </Button>
            {portalBg && (
              <Button variant="danger" size="sm" onPress={handleRemoveBg} disabled={bgBusy}>
                Use Default
              </Button>
            )}
          </div>
          {bgError && <span className="text-sm text-danger">{bgError}</span>}
        </div>
      </Card>

      <div className="flex items-center gap-3">
        <Button onPress={handleSave} loading={busy}>
          Save Settings
        </Button>
        {message && (
          <span className={['text-sm', message.isError ? 'text-danger' : 'text-success'].join(' ')}>
            {message.text}
          </span>
        )}
      </div>
    </div>
  )
}
