import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Modal, ProgressBar, Spinner, Text, TextField, Toast } from '@ds'
import defaultBgImage from '../assets/chromefi-bg.jpg'
import coinslotLoadingGif from '../assets/coinslot-loading.gif'
import countdownAlarmMp3 from '../assets/countdown-alarm.mp3'
import countdownExpiredMp3 from '../assets/countdown-expired.mp3'
import landingMusicMp3 from '../assets/landing-music.mp3'
import machineOfflineMp3 from '../assets/machine-offline.mp3'
import { ApiError } from '../api.ts'
import { DEFAULT_THEME, getTheme, type Theme } from '../themes.ts'
import { decodeQrPhoto, inSignInWindow, voucherCodeFromQr } from './scanQr.ts'

// Fixed for the life of the page, so computed once rather than per render.
const signInWindow = inSignInWindow()
import {
  CameraIcon,
  ChevronIcon,
  ClockIcon,
  CoinIcon,
  MonitorIcon,
  PauseIcon,
  PlayIcon,
  PlugIcon,
  SpeakerIcon,
  TicketIcon,
  WifiIcon,
  WifiOffIcon,
} from './icons.tsx'
import { Panel, Pill, PortalHeader, PortalShell } from './theme.tsx'
import {
  activateCoinslot,
  claim,
  donePaying,
  getPortalRates,
  getStatus,
  pauseSession,
  redeemVoucher,
  resumeSession,
  type PortalRate,
  type PortalStatus,
} from './api.ts'

// Some restricted webviews (e.g. a captive-portal "mini browser") throw
// synchronously from HTMLMediaElement.play() instead of just rejecting its
// promise like the spec says - an uncaught throw inside a useEffect with no
// error boundary unmounts the ENTIRE page (blank screen), so every play call
// in this file funnels through tryPlayAudio below rather than relying on
// `.catch()` alone.
function createAudio(src: string, { loop = false, volume = 1 }: { loop?: boolean; volume?: number } = {}) {
  try {
    const audio = new Audio(src)
    audio.loop = loop
    audio.volume = volume
    // Starts fetching/buffering immediately rather than waiting for the
    // first play() call - lets a caller construct this well ahead of when
    // it actually needs to play (see the landing-music preload below).
    audio.preload = 'auto'
    return audio
  } catch {
    return undefined
  }
}

function tryPlayAudio(audio: HTMLAudioElement | undefined) {
  if (!audio) return
  try {
    const result = audio.play()
    if (result && typeof result.catch === 'function') result.catch(() => {})
  } catch {
    // ignore - see createAudio's comment above
  }
}

function playSound(src: string, opts?: { loop?: boolean; volume?: number }) {
  const audio = createAudio(src, opts)
  tryPlayAudio(audio)
  return audio
}

function stopSound(audio: HTMLAudioElement | undefined) {
  if (!audio) return
  try {
    audio.pause()
    audio.currentTime = 0
  } catch {
    // ignore
  }
}

// Ramps an element's volume smoothly rather than snapping it, so switching
// between the landing music and the Insert Coins countdown (both looping
// tracks, mounted/unmounted back to back) crossfades instead of one cutting
// off hard right as the other starts. Tracks its own interval per element
// so a fade started mid-fade (rapid back-and-forth navigation) replaces
// the previous one instead of fighting it.
const fadeTimers = new WeakMap<HTMLAudioElement, ReturnType<typeof setInterval>>()
const FADE_STEP_MS = 40

function fadeAudio(audio: HTMLAudioElement | undefined, to: number, durationMs: number, onComplete?: () => void) {
  if (!audio) return
  const existing = fadeTimers.get(audio)
  if (existing) clearInterval(existing)
  const from = audio.volume
  const steps = Math.max(1, Math.round(durationMs / FADE_STEP_MS))
  let step = 0
  const id = setInterval(() => {
    step++
    const t = Math.min(1, step / steps)
    try {
      audio.volume = from + (to - from) * t
    } catch {
      // ignore - element may have been detached mid-fade
    }
    if (t >= 1) {
      clearInterval(id)
      fadeTimers.delete(audio)
      onComplete?.()
    }
  }, FADE_STEP_MS)
  fadeTimers.set(audio, id)
}

function fadeInAndPlay(audio: HTMLAudioElement | undefined, targetVolume: number, durationMs = 450) {
  if (!audio) return
  audio.volume = 0
  tryPlayAudio(audio)
  fadeAudio(audio, targetVolume, durationMs)
}

function InfoTile({ label, value, icon, theme }: { label: string; value: string; icon: ReactNode; theme: Theme }) {
  return (
    <div className="rounded-xl border border-sky-900/50 bg-[#0c1830]/70 px-4 py-3 text-left">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-white/50">
        <span style={{ color: theme.accent }}>{icon}</span>
        {label}
      </div>
      <div className="mt-1 truncate font-mono text-[15px] font-bold text-white">{value}</div>
    </div>
  )
}

function BlockedView({ portalTitle, theme }: { portalTitle: string; theme: Theme }) {
  return (
    <PortalShell theme={theme}>
      <PortalHeader portalTitle={portalTitle} theme={theme} />
      <Panel className="max-w-sm border-rose-400/40 bg-rose-500/5 text-center">
        <Text variant="body">Access Blocked</Text>
        <Text variant="caption" muted>
          This device has been blocked from using this network. Please contact the vendo owner/admin if you believe
          this is a mistake.
        </Text>
      </Panel>
    </PortalShell>
  )
}

function InsertCoinsView({
  portalTitle,
  remainingSecs,
  windowSecs,
  coinCount,
  coinPesos,
  onDone,
  doneBusy,
  theme,
}: {
  portalTitle: string
  remainingSecs: number
  windowSecs: number
  coinCount: number
  coinPesos: number
  onDone: () => void
  doneBusy: boolean
  theme: Theme
}) {
  // The countdown alarm (and the "window expired" glitch, and crossfading
  // with the landing music) are NOT handled here - they're all owned by
  // PortalApp (see switchTrackTo there), since this component can mount
  // and unmount at the exact instant the landing view's own audio effect
  // also runs (both driven by the same status change), and the two need
  // to coordinate to avoid ever being audible at the same time.

  return (
    <PortalShell theme={theme}>
      <div className="mb-2 flex w-full max-w-sm">
        <button
          onClick={onDone}
          disabled={doneBusy}
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm font-semibold transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
          style={{ color: theme.accent }}
        >
          &#8592; Back
        </button>
      </div>
      <PortalHeader
        portalTitle={portalTitle}
        theme={theme}
        logo={
          <img
            src={coinslotLoadingGif}
            alt=""
            className="size-24 object-contain"
            style={{ filter: `drop-shadow(0 0 24px ${theme.accent}73)` }}
          />
        }
      />

      <div className="flex w-full max-w-sm flex-col items-center gap-4">
        <Panel className="text-center" style={{ borderColor: `${theme.accent}66` }}>
          <Text variant="body">Please Insert Coins</Text>
          <Text variant="caption" muted>
            The coin slot is active - drop a coin in now
          </Text>
          <div className="mt-4">
            <ProgressBar
              segments={[{ value: remainingSecs, tone: remainingSecs > windowSecs / 3 ? 'accent' : 'danger' }]}
              total={windowSecs}
              label={`${remainingSecs}s`}
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-sky-900/50 bg-[#070d1a]/60 px-3 py-2">
              <Text variant="caption" muted>
                Coins Read
              </Text>
              <div className="font-mono text-lg font-bold text-white">{coinCount}</div>
            </div>
            <div className="rounded-xl border border-sky-900/50 bg-[#070d1a]/60 px-3 py-2">
              <Text variant="caption" muted>
                Total
              </Text>
              <div className="font-mono text-lg font-bold text-white">&#8369;{coinPesos}</div>
            </div>
          </div>
          {coinCount === 0 && (
            <Text variant="caption" muted>
              Waiting for the first coin...
            </Text>
          )}
        </Panel>

        <div className="text-center text-sm text-white/50">
          Each accepted coin resets this countdown, so a multi-coin payment won't get cut off mid-way. Your internet
          access starts once you tap Done Paying below.
        </div>

        <button
          onClick={onDone}
          disabled={doneBusy || coinCount === 0}
          className="w-full rounded-xl px-4 py-3 font-bold text-white shadow-[0_4px_20px_rgba(0,0,0,0.35)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
          style={{ background: `linear-gradient(to right, ${theme.accent}, ${theme.accentTo})` }}
        >
          {doneBusy ? 'Please wait...' : 'Done Paying'}
        </button>
      </div>
    </PortalShell>
  )
}

export function PortalApp() {
  const [status, setStatus] = useState<PortalStatus | null>(null)
  const [displaySecs, setDisplaySecs] = useState(0)
  const [voucherOpen, setVoucherOpen] = useState(false)
  const [voucherCode, setVoucherCode] = useState('')
  const [voucherError, setVoucherError] = useState<string | undefined>(undefined)
  const [voucherBusy, setVoucherBusy] = useState(false)
  const [coinError, setCoinError] = useState<string | undefined>(undefined)
  const [coinBusy, setCoinBusy] = useState(false)
  const [offlineToast, setOfflineToast] = useState(false)
  const [doneBusy, setDoneBusy] = useState(false)
  const [pauseBusy, setPauseBusy] = useState(false)
  const [pauseError, setPauseError] = useState<string | undefined>(undefined)
  const [ratesOpen, setRatesOpen] = useState(false)
  const [rates, setRates] = useState<PortalRate[]>([])
  // Landing-page background music mute toggle - remembered across visits
  // (same device/browser) so a customer who muted it once doesn't have to
  // mute it again every time they reconnect.
  const [musicMuted, setMusicMuted] = useState(() => {
    try {
      return localStorage.getItem('chromefi_portal_muted') === '1'
    } catch {
      return false
    }
  })
  // Anchors the local 1s ticker against the server's last-known value, so
  // the display counts down every second between polls instead of jumping
  // by the poll interval, and flips to "Disconnected" the instant it hits
  // zero rather than waiting up to 2s for the next poll to confirm it.
  const anchorRef = useRef({ remaining: 0, at: Date.now() })
  // Same pattern for the relay-active ("insert coins") window - resets to
  // a fresh anchor whenever a new coin pushes the server's window back out.
  const relayAnchorRef = useRef({ remaining: 0, at: Date.now() })
  const [relayDisplaySecs, setRelayDisplaySecs] = useState(0)
  // Tracks the server-confirmed relay_active so the "window expired"
  // glitch fires off its 1->0 transition (the same signal that unmounts
  // InsertCoinsView), not off the locally-ticked countdown reaching 0 -
  // that local tick and the status poll are independent timers that land
  // on the same instant whenever the window is a multiple of the poll
  // interval (true for the 30s default with a 2s poll), so the view could
  // get unmounted before ever rendering remainingSecs===0.
  const prevRelayActiveRef = useRef(false)
  // True only for the one poll right after an explicit "Done Paying" tap,
  // so that transition isn't mistaken for a timeout and doesn't also play
  // the error glitch.
  const donePayingPressedRef = useRef(false)
  // Both looping tracks are created (and start preloading) the moment
  // this page mounts, not whichever moment each is first needed - which
  // view is showing only becomes certain after the first status poll
  // resolves, and waiting until then to even start fetching these ~700KB
  // files was the cause of an audible delay before either one started.
  const landingAudioRef = useRef<HTMLAudioElement | undefined>(undefined)
  const alarmAudioRef = useRef<HTMLAudioElement | undefined>(undefined)
  useEffect(() => {
    const landing = createAudio(landingMusicMp3, { loop: true, volume: 0.45 })
    if (landing) landing.muted = musicMuted
    landingAudioRef.current = landing
    alarmAudioRef.current = createAudio(countdownAlarmMp3, { loop: true })
    return () => {
      stopSound(landingAudioRef.current)
      stopSound(alarmAudioRef.current)
      landingAudioRef.current = undefined
      alarmAudioRef.current = undefined
    }
    // Deliberately mount-only (see musicMuted's own effect below for
    // applying later toggles) - recreating this element every time the
    // mute toggle changes would restart the download/buffer for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Applies every later mute/unmute without touching playback position,
  // and remembers the choice for the next visit. The countdown alarm is
  // deliberately not covered by this toggle - it's a "pay attention" cue,
  // not ambience, so it stays audible even if the landing music is muted.
  useEffect(() => {
    if (landingAudioRef.current) landingAudioRef.current.muted = musicMuted
    try {
      localStorage.setItem('chromefi_portal_muted', musicMuted ? '1' : '0')
    } catch {
      // Storage unavailable (private browsing etc.) - the toggle still
      // works for the rest of this page load, just won't be remembered.
    }
  }, [musicMuted])

  // Which of the two looping tracks (if either) should be audible right
  // now, and a switcher that always fades the outgoing one all the way to
  // silence BEFORE starting the incoming one's fade-in. Landing music and
  // the Insert Coins countdown mount/unmount in the very same React
  // commit (both driven by the same status change), so without this
  // sequencing their independent fade-in/fade-out would overlap
  // mid-transition and both be audible at once.
  type LoopingTrack = 'landing' | 'countdown' | 'none'
  const activeTrackRef = useRef<LoopingTrack>('none')
  function audioForTrack(track: LoopingTrack) {
    if (track === 'landing') return landingAudioRef.current
    if (track === 'countdown') return alarmAudioRef.current
    return undefined
  }
  function volumeForTrack(track: LoopingTrack) {
    return track === 'landing' ? 0.45 : 1
  }
  function switchTrackTo(track: LoopingTrack) {
    if (activeTrackRef.current === track) return
    const outgoing = audioForTrack(activeTrackRef.current)
    const incoming = audioForTrack(track)
    activeTrackRef.current = track
    if (outgoing) {
      fadeAudio(outgoing, 0, 300, () => {
        stopSound(outgoing)
        if (incoming) fadeInAndPlay(incoming, volumeForTrack(track), 350)
      })
    } else if (incoming) {
      fadeInAndPlay(incoming, volumeForTrack(track), 350)
    }
  }

  // No browser will play audio with sound before the page has had ANY user
  // interaction at all - that's an intentional, unremovable platform
  // restriction, not a bug. The best achievable behavior is starting the
  // instant that first interaction happens, whatever it was tapped on
  // (even a button that immediately navigates elsewhere, like Insert
  // Coins). This is page-wide and fires once, independent of which view is
  // showing, and retries whichever track switchTrackTo() above already
  // decided should be playing.
  useEffect(() => {
    const unlock = () => {
      const track = activeTrackRef.current
      const audio = audioForTrack(track)
      if (audio && audio.paused) {
        fadeInAndPlay(audio, volumeForTrack(track), 450)
      } else if (!audio) {
        // Nothing should be playing right now - still worth a silent,
        // instantly-paused play() so later non-gesture play() calls
        // elsewhere on this page are no longer blocked either.
        const silent = createAudio(landingMusicMp3, { volume: 0 })
        if (silent) {
          const result = silent.play()
          if (result && typeof result.then === 'function') result.then(() => silent.pause()).catch(() => {})
        }
      }
    }
    document.addEventListener('pointerdown', unlock, { once: true })
    document.addEventListener('keydown', unlock, { once: true })
    return () => {
      document.removeEventListener('pointerdown', unlock)
      document.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    claim().catch(() => {})
    function poll() {
      getStatus()
        .then((s) => {
          setStatus(s)
          // The server's figure is already a little stale by the time it
          // arrives (network latency), so only resync the anchor when it
          // actually disagrees with what we've been predicting locally -
          // otherwise every single poll would visibly stall the countdown
          // for an instant instead of letting it tick smoothly.
          const { remaining, at } = anchorRef.current
          const predicted = Math.max(0, remaining - (Date.now() - at) / 1000)
          if (Math.abs(s.remaining_secs - predicted) > 1) {
            anchorRef.current = { remaining: s.remaining_secs, at: Date.now() }
            setDisplaySecs(s.remaining_secs)
          }

          const relay = relayAnchorRef.current
          const relayPredicted = Math.max(0, relay.remaining - (Date.now() - relay.at) / 1000)
          if (Math.abs(s.relay_remaining_secs - relayPredicted) > 1) {
            relayAnchorRef.current = { remaining: s.relay_remaining_secs, at: Date.now() }
            setRelayDisplaySecs(s.relay_remaining_secs)
          }

          if (prevRelayActiveRef.current && !s.relay_active) {
            if (donePayingPressedRef.current) {
              donePayingPressedRef.current = false
            } else {
              playSound(countdownExpiredMp3)
            }
          }
          prevRelayActiveRef.current = !!s.relay_active
        })
        .catch(() => {})
    }
    poll()
    const pollId = setInterval(poll, 2000)
    const tickId = setInterval(() => {
      const elapsed = Math.floor((Date.now() - anchorRef.current.at) / 1000)
      setDisplaySecs(Math.max(0, anchorRef.current.remaining - elapsed))

      const relayElapsed = Math.floor((Date.now() - relayAnchorRef.current.at) / 1000)
      setRelayDisplaySecs(Math.max(0, relayAnchorRef.current.remaining - relayElapsed))
    }, 1000)
    return () => {
      clearInterval(pollId)
      clearInterval(tickId)
    }
  }, [])

  // Pricing rarely changes mid-session, so one fetch on load is enough -
  // no need to re-poll this alongside status every 2s.
  useEffect(() => {
    getPortalRates()
      .then((r) => setRates(r.rates))
      .catch(() => {})
  }, [])

  // Driven by the last server-confirmed value, not the locally-ticked
  // displaySecs - ticking can reach 0 a moment before the server actually
  // does (clock drift), which would otherwise flip this banner to
  // "Disconnected" for an instant before the next poll flips it back.
  const connected = (status?.remaining_secs ?? 0) > 0
  const mins = Math.floor(displaySecs / 60)
  const secs = displaySecs % 60
  // A paused session has no active connection (remaining_secs reads 0,
  // same as truly disconnected) - the preserved balance lives entirely in
  // paused_remaining_secs until Resume is tapped.
  const paused = !!status?.paused
  const pausedMins = Math.floor((status?.paused_remaining_secs ?? 0) / 60)
  const pausedSecs = (status?.paused_remaining_secs ?? 0) % 60
  // Both halves matter: relay_active alone would show this to every
  // bystander while anyone is paying (it's a single shared coinslot, not
  // per-client), and awaiting_payment alone would show it to literally
  // anyone who just loaded the portal page - claim() runs automatically
  // on every page load and sets the same "pending" record this reads,
  // completely independent of whether Insert Coins was ever tapped.
  const myTurn = !!status?.relay_active && !!status?.awaiting_payment
  const portalTitle = status?.portal_title ?? 'ChromeFi PisoWifi'
  const theme = getTheme(status?.theme)
  // Vendo-owner-uploaded landing page header image - only ever behind the
  // logo/title/Internet pill band (see cgi-bin/portal-bg), never the rest
  // of the page. Falls back to the bundled default banner until the admin
  // uploads their own in Settings.
  const bgUrl = status?.portal_bg ? `/cgi-bin/portal-bg?v=${status.portal_bg_v}` : defaultBgImage
  // The plain landing view (not Blocked, not the Insert Coins countdown) -
  // whichever of those three is showing, regardless of connected state.
  // Requires status to have loaded at all, or this would also be true
  // during the brief initial spinner (neither blocked nor myTurn are known
  // yet either, but both default to false via optional chaining above).
  const isLandingPage = !!status && !status.blocked && !myTurn

  // Keeps the two looping tracks in sync with which view is showing -
  // switchTrackTo() (defined above) is what actually sequences the
  // fade-out/fade-in so they never overlap. Declared unconditionally
  // (before the `if (!status) return` below) along with every other hook
  // in this component - React requires the exact same hooks to run on
  // every render of a given mount, and a hook declared only after an early
  // return would violate that (error #310) the first time status goes
  // from null to non-null.
  useEffect(() => {
    switchTrackTo(isLandingPage ? 'landing' : myTurn ? 'countdown' : 'none')
  }, [isLandingPage, myTurn])

  // Both iOS's Captive Network Assistant and Android's own captive-portal
  // sign-in flow are supposed to notice on their own, via their own
  // background re-checks, once a device gets real internet access - and
  // auto-dismiss their sign-in browser/notification. In practice those
  // internal timers are widely reported as unreliable (more so on iOS,
  // but Android isn't immune either), leaving a just-paid customer stuck
  // looking connected inside a sandboxed browser/tab the OS still treats
  // as "captive" until they manually reopen WiFi settings and reselect
  // the network. Nudging it along: the moment this device's own session
  // actually goes through (not on every render - only the false -> true
  // transition), silently ping every major OS's own probe URL in hidden
  // iframes. Now that this MAC is in the firewall's allow list, those
  // requests reach the real servers and get the genuine success response
  // (Apple's "Success" page, Google's 204) each OS is watching for,
  // prompting it to recognize success sooner instead of waiting on its
  // own schedule. Harmless for every other browser too (invisible,
  // same-origin-unrelated requests).
  const wasConnectedRef = useRef(false)
  useEffect(() => {
    if (connected && !wasConnectedRef.current) {
      const probeUrls = [
        'http://captive.apple.com/hotspot-detect.html', // iOS / macOS
        'http://connectivitycheck.gstatic.com/generate_204', // Android (primary)
        'http://connectivitycheck.android.com/generate_204', // Android (older/some OEMs)
      ]
      for (const url of probeUrls) {
        try {
          const iframe = document.createElement('iframe')
          iframe.style.display = 'none'
          iframe.src = url
          document.body.appendChild(iframe)
          setTimeout(() => iframe.remove(), 5000)
        } catch {
          // Best-effort only - never worth breaking the page over.
        }
      }
    }
    wasConnectedRef.current = connected
  }, [connected])

  // Every hook must stay above the `if (!status)` early return below. A
  // hook that only runs once status has loaded changes the hook count
  // between renders, which React treats as a crash (a blank portal).

  // "Scan QR Code" opens the phone's camera app (see scanQr.ts for why
  // it isn't a live preview); the photo comes back to handleScanPhoto.
  const scanInputRef = useRef<HTMLInputElement>(null)
  const [scanBusy, setScanBusy] = useState(false)

  // A voucher QR (admin Vouchers page) opens /?voucher=CODE: redeem it
  // straight away, showing the voucher dialog so a failure (already used,
  // mistyped link) is explained and the code can be retried by hand. The
  // parameter is dropped from the address first, so a reload doesn't try
  // the same code again. The ref keeps React's dev double-mount from
  // redeeming twice. redeemCode is declared further down; function
  // declarations are hoisted, and this only runs after the render anyway.
  const qrVoucherHandledRef = useRef(false)
  useEffect(() => {
    if (qrVoucherHandledRef.current) return
    qrVoucherHandledRef.current = true
    const params = new URLSearchParams(window.location.search)
    const code = params.get('voucher')?.trim().toUpperCase()
    if (!code) return
    params.delete('voucher')
    const query = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`)
    setVoucherCode(code)
    setVoucherOpen(true)
    void redeemCode(code)
  }, [])

  // Nothing is known about this client (theme, background, blocked/paying
  // state) until the first status poll lands - rendering the plain default
  // view in the meantime just flashes it before the real one (themed,
  // possibly with a background image) replaces it a moment later.
  if (!status) {
    return (
      <PortalShell theme={DEFAULT_THEME}>
        <Spinner fullPage />
      </PortalShell>
    )
  }

  async function handleInsertCoins() {
    // No point taking the customer's money if there's no internet to sell -
    // refuse up front rather than letting them pay and land on the
    // countdown screen for a connection that doesn't work.
    if (!status?.internet_online) {
      playSound(machineOfflineMp3)
      setOfflineToast(true)
      return
    }
    setCoinError(undefined)
    setCoinBusy(true)
    // No separate audio-unlock trick needed here any more - the page-wide
    // pointerdown listener (see above) already fires on this very tap,
    // before this click handler even runs.
    try {
      await activateCoinslot()
    } catch (err) {
      if (err instanceof ApiError && err.message === 'coinslot_busy') {
        setCoinError('Someone else is currently paying - please wait a moment and try again.')
      } else {
        setCoinError(err instanceof ApiError ? err.message : 'Could not activate the coinslot')
      }
    } finally {
      setCoinBusy(false)
    }
  }

  async function handleDonePaying() {
    setDoneBusy(true)
    donePayingPressedRef.current = true
    try {
      await donePaying()
    } catch {
      // Best-effort: even if this fails, the next status poll will still
      // reflect whatever the server actually did.
    } finally {
      setDoneBusy(false)
    }
  }

  async function handlePause() {
    setPauseError(undefined)
    setPauseBusy(true)
    try {
      await pauseSession()
    } catch (err) {
      setPauseError(err instanceof ApiError ? err.message : 'Could not pause')
    } finally {
      setPauseBusy(false)
    }
  }

  async function handleResume() {
    setPauseError(undefined)
    setPauseBusy(true)
    try {
      await resumeSession()
    } catch (err) {
      setPauseError(err instanceof ApiError ? err.message : 'Could not resume')
    } finally {
      setPauseBusy(false)
    }
  }

  async function redeemCode(code: string) {
    setVoucherError(undefined)
    setVoucherBusy(true)
    try {
      await redeemVoucher(code)
      setVoucherOpen(false)
      setVoucherCode('')
    } catch (err) {
      setVoucherError(err instanceof ApiError ? err.message : 'Redeem failed')
    } finally {
      setVoucherBusy(false)
    }
  }

  function handleRedeem() {
    void redeemCode(voucherCode)
  }

  async function handleScanPhoto(file: File | undefined) {
    if (!file) return
    setVoucherError(undefined)
    setScanBusy(true)
    try {
      const text = await decodeQrPhoto(file)
      if (!text) {
        setVoucherError('No QR code found in the photo. Hold the camera closer and try again, or type the code.')
        return
      }
      const code = voucherCodeFromQr(text)
      if (!code) {
        setVoucherError("That QR code isn't a voucher.")
        return
      }
      setVoucherCode(code)
      await redeemCode(code)
    } catch {
      setVoucherError("Couldn't read that photo. Try again, or type the code.")
    } finally {
      setScanBusy(false)
    }
  }

  if (status?.blocked) {
    return <BlockedView portalTitle={portalTitle} theme={theme} />
  }

  if (myTurn) {
    return (
      <InsertCoinsView
        portalTitle={portalTitle}
        remainingSecs={relayDisplaySecs}
        windowSecs={status?.relay_window_secs || 30}
        coinCount={status?.coin_count ?? 0}
        coinPesos={status?.coin_pesos ?? 0}
        onDone={handleDonePaying}
        doneBusy={doneBusy}
        theme={theme}
      />
    )
  }

  return (
    <PortalShell theme={theme}>
      <button
        type="button"
        onClick={() => setMusicMuted((m) => !m)}
        aria-label={musicMuted ? 'Unmute background music' : 'Mute background music'}
        className="fixed top-4 right-4 z-20 flex size-[40px] items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-sm transition hover:bg-black/65"
      >
        <SpeakerIcon muted={musicMuted} className="size-[20px]" />
      </button>

      {bgUrl ? (
        <div
          className="relative mb-6 w-full max-w-sm overflow-hidden rounded-3xl"
          style={{ height: '46dvh', minHeight: 280, maxHeight: 440 }}
        >
          <img src={bgUrl} alt="" className="absolute inset-0 size-full object-cover" aria-hidden="true" />
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(to bottom, rgba(7,13,26,0.15) 0%, rgba(7,13,26,0.15) 60%, rgba(7,13,26,0.75) 82%, rgba(7,13,26,0.96) 100%)',
            }}
            aria-hidden="true"
          />
          {/* A solid header bar (not just a gradient) so the portal name stays
              legible no matter how busy or light the uploaded image is. */}
          <div
            className="absolute inset-x-0 top-0 flex h-16 items-center justify-center px-4 backdrop-blur-sm"
            style={{ background: `linear-gradient(to bottom, rgba(0,0,0,0.65), rgba(0,0,0,0.4) 70%, transparent)` }}
          >
            <span
              className="truncate text-center font-sans text-xl font-black tracking-wide text-white"
              style={{ textShadow: `0 0 18px ${theme.accent}b3, 0 2px 4px rgba(0,0,0,0.6)` }}
            >
              {portalTitle}
            </span>
          </div>
          <div className="absolute inset-x-0 bottom-0 flex flex-col items-center px-4 pb-6">
            <Pill tone={status?.internet_online ? 'success' : 'danger'}>
              INTERNET: {status?.internet_online ? 'ONLINE' : 'OFFLINE'}
            </Pill>
          </div>
        </div>
      ) : (
        <PortalHeader portalTitle={portalTitle} theme={theme} />
      )}

      <div className="flex w-full max-w-sm flex-col items-center gap-4">
        {!bgUrl && (
          <Pill tone={status?.internet_online ? 'success' : 'danger'}>
            INTERNET: {status?.internet_online ? 'ONLINE' : 'OFFLINE'}
          </Pill>
        )}

        <div className="flex w-full flex-col items-center gap-3 text-center">
          <div className="relative flex size-16 shrink-0 items-center justify-center">
            <span
              aria-hidden="true"
              className={`animate-portal-pulse-ring absolute inset-0 rounded-full ${
                connected ? 'bg-emerald-400/40' : paused ? 'bg-amber-400/40' : 'bg-rose-400/30'
              }`}
            />
            <div
              className={`relative flex size-16 items-center justify-center rounded-full ${
                connected
                  ? 'bg-emerald-400/15 text-emerald-300'
                  : paused
                    ? 'bg-amber-400/15 text-amber-300'
                    : 'bg-rose-400/10 text-rose-300'
              }`}
            >
              {connected ? (
                <WifiIcon className="size-8" />
              ) : paused ? (
                <PauseIcon className="size-8" />
              ) : (
                <WifiOffIcon className="size-8" />
              )}
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold tracking-wide text-white/50">STATUS</div>
            <div
              className={`text-2xl font-extrabold ${
                connected ? 'text-green-400' : paused ? 'text-amber-300' : 'text-red-500'
              }`}
            >
              {connected ? 'Connected' : paused ? 'Paused' : 'Disconnected'}
            </div>
            {connected && (
              <div className="mt-1 flex items-center justify-center gap-1.5 text-sm text-white/70">
                <ClockIcon className="size-4" />
                {mins}m {secs}s remaining
              </div>
            )}
            {paused && (
              <>
                <div className="mt-1 flex items-center justify-center gap-1.5 text-sm text-white/70">
                  <ClockIcon className="size-4" />
                  {pausedMins}m {pausedSecs}s saved
                </div>
                <div className="mt-1 text-xs text-white/40">Resume within 30 days or it's forfeited</div>
              </>
            )}
          </div>
        </div>

        {connected && (
          <button
            onClick={handlePause}
            disabled={pauseBusy}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/30 px-4 py-2 text-sm font-semibold text-white/80 backdrop-blur-sm transition hover:bg-black/45 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <PauseIcon className="size-[16px]" />
            {pauseBusy ? 'Pausing...' : 'Pause session'}
          </button>
        )}
        {paused && (
          <button
            onClick={handleResume}
            disabled={pauseBusy}
            className="inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-bold text-white shadow-[0_4px_16px_rgba(0,0,0,0.35)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            style={{ background: `linear-gradient(to right, ${theme.accent}, ${theme.accentTo})` }}
          >
            <PlayIcon className="size-[16px]" />
            {pauseBusy ? 'Resuming...' : 'Resume session'}
          </button>
        )}
        {pauseError && <div className="text-center text-sm text-rose-400">{pauseError}</div>}

        <div className="grid w-full grid-cols-2 gap-3">
          <InfoTile label="IP ADDRESS" value={status?.ip ?? '-'} icon={<MonitorIcon className="size-4" />} theme={theme} />
          <InfoTile label="MAC ADDRESS" value={status?.mac ?? '-'} icon={<PlugIcon className="size-4" />} theme={theme} />
        </div>

        {!!status?.coinslot_busy && <Pill tone="neutral">Someone else is paying - please wait</Pill>}

        <div className="w-full">
          <button
            type="button"
            onClick={() => setRatesOpen((o) => !o)}
            className="flex w-full items-center justify-between rounded-xl border border-white/15 bg-black/25 px-4 py-3 text-sm font-semibold text-white/80 backdrop-blur-sm transition hover:bg-black/35"
          >
            <span className="flex items-center gap-2">
              <CoinIcon className="size-[18px]" />
              WiFi Rates
            </span>
            <ChevronIcon className={`size-[16px] transition-transform duration-300 ${ratesOpen ? 'rotate-90' : ''}`} />
          </button>
          <div
            className="overflow-hidden transition-[max-height] duration-300 ease-in-out"
            style={{ maxHeight: ratesOpen ? '400px' : '0px' }}
          >
            <div className="mt-2 overflow-hidden rounded-xl border border-white/10 bg-black/20">
              <table className="w-full text-sm text-white/80">
                <thead>
                  <tr className="border-b border-white/10 text-xs text-white/50">
                    <th className="px-3 py-2 text-left font-semibold">Coin</th>
                    <th className="px-3 py-2 text-left font-semibold">Time</th>
                    <th className="px-3 py-2 text-left font-semibold">Speed</th>
                  </tr>
                </thead>
                <tbody>
                  {rates.length === 0 ? (
                    <tr>
                      <td className="px-3 py-3 text-center text-white/40" colSpan={3}>
                        No rates configured yet
                      </td>
                    </tr>
                  ) : (
                    rates.map((r) => (
                      <tr key={r.amount} className="border-b border-white/5 last:border-0">
                        <td className="px-3 py-2 font-mono font-bold text-white">&#8369;{r.amount}</td>
                        <td className="px-3 py-2">{r.minutes} min</td>
                        <td className="px-3 py-2">{r.mbps} Mbps</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="grid w-full grid-cols-2 gap-4">
          <button
            onClick={handleInsertCoins}
            disabled={coinBusy || !status?.coinslot_online || !!status?.coinslot_busy}
            className="group relative flex flex-col items-center gap-2 overflow-hidden rounded-[28px] px-3 py-4 font-bold text-white shadow-[0_6px_24px_rgba(0,0,0,0.4)] transition hover:-translate-y-0.5 active:translate-y-0 disabled:cursor-not-allowed disabled:translate-y-0 disabled:opacity-40 disabled:shadow-none"
            style={{ background: `linear-gradient(to bottom, ${theme.accent}, ${theme.accentTo})` }}
          >
            {!coinBusy && !!status?.coinslot_online && !status?.coinslot_busy && (
              <span
                aria-hidden="true"
                className="animate-portal-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/35 to-transparent"
              />
            )}
            <span className="relative flex size-11 items-center justify-center rounded-full bg-white/25 text-white shadow-inner">
              <CoinIcon className="size-6" />
            </span>
            <span className="relative">{coinBusy ? 'Please wait...' : 'Insert Coins'}</span>
          </button>
          <button
            onClick={() => setVoucherOpen(true)}
            className="group flex flex-col items-center gap-2 rounded-[28px] px-3 py-4 font-bold text-white shadow-[0_6px_24px_rgba(0,0,0,0.4)] transition hover:-translate-y-0.5 active:translate-y-0"
            style={{ background: `linear-gradient(to bottom, ${theme.accent2}, ${theme.accent2To})` }}
          >
            <span className="flex size-11 items-center justify-center rounded-full bg-white/20 text-white shadow-inner">
              <TicketIcon className="size-6" />
            </span>
            Use Voucher
          </button>
        </div>
        {coinError && <div className="text-center text-sm text-rose-400">{coinError}</div>}
      </div>

      <Modal open={voucherOpen} onClose={() => setVoucherOpen(false)} title="Use Voucher">
        <div className="flex flex-col gap-4">
          {signInWindow ? (
            // No camera in the Wi-Fi sign-in window (see inSignInWindow);
            // the phone's Camera app opens the voucher link instead.
            <div className="flex items-start gap-3 rounded-xl bg-white/10 p-3 text-sm">
              <CameraIcon className="mt-0.5 size-5 shrink-0" />
              <span>
                <strong>Have a voucher QR?</strong> Open your phone's <strong>Camera</strong> app and point it at the
                QR, then tap the link that appears. Your time is added automatically.
              </span>
            </div>
          ) : (
            <Button
              variant="secondary"
              onPress={() => scanInputRef.current?.click()}
              loading={scanBusy}
              disabled={voucherBusy}
            >
              <span className="flex items-center justify-center gap-2">
                <CameraIcon className="size-5" />
                Scan QR Code
              </span>
            </Button>
          )}
          <input
            ref={scanInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              // Cleared so choosing the same photo again still fires onChange.
              e.target.value = ''
              void handleScanPhoto(file)
            }}
          />
          <div className="flex items-center gap-3 text-xs uppercase tracking-wider opacity-60">
            <span className="h-px flex-1 bg-current" />
            or type the code
            <span className="h-px flex-1 bg-current" />
          </div>
          <TextField label="Voucher code" value={voucherCode} onChange={setVoucherCode} error={voucherError} />
          <Button onPress={handleRedeem} loading={voucherBusy} disabled={scanBusy}>
            Redeem
          </Button>
        </div>
      </Modal>

      {offlineToast && (
        <Toast
          message="Machine Offline"
          tone="danger"
          shake
          durationMs={1000}
          onDismiss={() => setOfflineToast(false)}
        />
      )}
    </PortalShell>
  )
}
