import { useEffect, useRef, useState, type CSSProperties } from 'react'
// Straight from the component files, not the @ds barrel: the barrel also
// re-exports the admin-only Tooltip/Popover, which then ship to every
// customer phone (~70 KB) even though the portal never uses them.
import { Button } from '../components/Button.tsx'
import { Modal } from '../components/Modal.tsx'
import { ProgressBar } from '../components/ProgressBar.tsx'
import { Spinner } from '../components/Spinner.tsx'
import { Text } from '../components/Text.tsx'
import { TextField } from '../components/TextField.tsx'
import { Toast } from '../components/Toast.tsx'
import defaultBgImage from '../assets/chromefi-bg.jpg'
import coinslotLoadingGif from '../assets/coinslot-loading.gif'
import countdownAlarmMp3 from '../assets/countdown-alarm.mp3'
import countdownExpiredMp3 from '../assets/countdown-expired.mp3'
import insertCoinsMp3 from '../assets/insert-coins.mp3'
import landingMusicMp3 from '../assets/landing-music.mp3'
import machineOfflineMp3 from '../assets/machine-offline.mp3'
import { ApiError } from '../api.ts'
import { DEFAULT_THEME, getTheme, type Theme } from '../themes.ts'
import { decodeQrPhoto, inSignInWindow, voucherCodeFromQr } from './scanQr.ts'

// Fixed for the life of the page, so computed once rather than per render.
const signInWindow = inSignInWindow()
import { CameraIcon, CoinIcon, LayersIcon, PauseIcon, PlayIcon, SpeakerIcon, TicketIcon } from './icons.tsx'
import { ActionTile, ConnectionCard, FitImage, useImageRatios, PackagesCard, PromoCarousel, packageRows } from './landing.tsx'
import { Panel, Pill, PortalHeader, PortalShell } from './theme.tsx'
import {
  activateCoinslot,
  claim,
  donePaying,
  getPortalRates,
  getCoinSeq,
  getStatus,
  pauseSession,
  redeemVoucher,
  resumeSession,
  type PortalPromo,
  type PortalRate,
  type PortalStatus,
} from './api.ts'

// Some restricted webviews (e.g. a captive-portal "mini browser") throw
// synchronously from HTMLMediaElement.play() instead of just rejecting its
// promise like the spec says - an uncaught throw inside a useEffect with no
// error boundary unmounts the ENTIRE page (blank screen), so every play call
// in this file funnels through tryPlayAudio below rather than relying on
// `.catch()` alone.
function createAudio(
  src: string,
  { loop = false, volume = 1, preload = 'auto' }: { loop?: boolean; volume?: number; preload?: 'auto' | 'none' } = {},
) {
  try {
    const audio = new Audio()
    // 'auto' starts fetching/buffering immediately rather than waiting for
    // the first play() call - lets a caller construct this well ahead of
    // when it actually needs to play. 'none' fetches nothing until play()
    // or load() (see the landing-music preload below). Set before src, or
    // the browser may already have started the download.
    audio.preload = preload
    audio.src = src
    audio.loop = loop
    audio.volume = volume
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
            className="size-[96px] object-contain"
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
  const [rates, setRates] = useState<PortalRate[]>([])
  const [promos, setPromos] = useState<PortalPromo[]>([])
  const [popular, setPopular] = useState(0)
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
  // "Coin accepted" chime on the Insert Coins screen. coinCountRef is the
  // count from the previous poll (null before the first), so coins already
  // counted when the page loads - e.g. a reload mid-payment - stay silent.
  const coinSoundRef = useRef<HTMLAudioElement | undefined>(undefined)
  const coinCountRef = useRef<number | null>(null)
  const lastChimeAtRef = useRef(0)
  function playCoinChime() {
    lastChimeAtRef.current = Date.now()
    const chime = (coinSoundRef.current ??= createAudio(insertCoinsMp3))
    if (!chime) return
    try {
      chime.currentTime = 0
    } catch {
      // not loaded yet: plays from the start anyway
    }
    tryPlayAudio(chime)
  }
  useEffect(() => {
    // Not downloaded yet: the track is ~700 KB, more than the page's own
    // scripts, and browsers won't play it before the first tap anyway. It
    // starts loading once the page is up (preload effect below), or right
    // away if the customer taps first (play() streams it).
    const landing = createAudio(landingMusicMp3, { loop: true, volume: 0.45, preload: 'none' })
    if (landing) landing.muted = musicMuted
    landingAudioRef.current = landing
    // The countdown alarm is only needed after Insert Coins, so it waits
    // until the page has loaded (banner, scripts, first status) instead of
    // competing with them for the Wi-Fi - see the preload effect below.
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

  // Preloads the landing music (unless muted), the countdown alarm and the
  // coin chime once the page is up - after the first status - so they no
  // longer slow the page's first load but are ready by the time they play.
  const pageUp = !!status
  useEffect(() => {
    if (!pageUp) return
    const music = setTimeout(() => {
      const landing = landingAudioRef.current
      // Only if nothing has started it already: load() would restart it.
      if (landing && !landing.muted && landing.paused && landing.readyState === 0) {
        landing.preload = 'auto'
        landing.load()
      }
    }, 1500)
    return () => clearTimeout(music)
  }, [pageUp])
  useEffect(() => {
    if (!pageUp || (alarmAudioRef.current && coinSoundRef.current)) return
    const t = setTimeout(() => {
      alarmAudioRef.current ??= createAudio(countdownAlarmMp3, { loop: true })
      coinSoundRef.current ??= createAudio(insertCoinsMp3)
    }, 3000)
    return () => clearTimeout(t)
  }, [pageUp])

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
    if (track === 'countdown') {
      alarmAudioRef.current ??= createAudio(countdownAlarmMp3, { loop: true })
      return alarmAudioRef.current
    }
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
        // Any short file does; the 22 KB chime, not the ~700 KB music.
        const silent = createAudio(insertCoinsMp3, { volume: 0 })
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

  // Asks for a fresh status right away, so the result of the customer's own
  // action (a redeemed voucher, a Done Paying tap) shows at once instead of
  // at the next scheduled poll. Set by the poll effect below.
  const pollNowRef = useRef<() => void>(() => {})
  useEffect(() => {
    claim().catch(() => {})
    // Every open portal page polls this, so it is the router's biggest
    // steady load. Each poll is scheduled only after the previous one has
    // answered (a busy router never gets a queue of overlapping requests),
    // and the pace follows what the page needs: every 2s while money or a
    // session end is in play, 4s otherwise, 15s while the tab is hidden.
    // The countdowns tick locally in between (tickId below).
    let timer: ReturnType<typeof setTimeout> | undefined
    let inFlight = false
    let pollAgain = false
    let stopped = false
    let fast = true
    const schedule = () => {
      clearTimeout(timer)
      if (!stopped) timer = setTimeout(poll, document.hidden ? 15_000 : fast ? 2000 : 4000)
    }
    function poll() {
      if (stopped) return
      if (inFlight) {
        pollAgain = true
        return
      }
      inFlight = true
      clearTimeout(timer)
      getStatus()
        .then((s) => {
          setStatus(s)
          fast =
            !!s.awaiting_payment ||
            !!s.relay_active ||
            !!s.coinslot_busy ||
            s.coin_count > 0 ||
            (s.remaining_secs > 0 && s.remaining_secs <= 15)
          // Fallback chime: the fast coin-seq watcher below normally chimes
          // first (and then asks for this poll), so this only fires if it
          // didn't in the last few seconds.
          const prevCoins = coinCountRef.current
          if (prevCoins !== null && s.coin_count > prevCoins && Date.now() - lastChimeAtRef.current > 3000) playCoinChime()
          coinCountRef.current = s.coin_count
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
        .finally(() => {
          inFlight = false
          if (pollAgain) {
            pollAgain = false
            poll()
          } else {
            schedule()
          }
        })
    }
    pollNowRef.current = poll
    const onVisible = () => {
      if (!document.hidden) poll()
    }
    document.addEventListener('visibilitychange', onVisible)
    poll()
    const tickId = setInterval(() => {
      const elapsed = Math.floor((Date.now() - anchorRef.current.at) / 1000)
      setDisplaySecs(Math.max(0, anchorRef.current.remaining - elapsed))

      const relayElapsed = Math.floor((Date.now() - relayAnchorRef.current.at) / 1000)
      setRelayDisplaySecs(Math.max(0, relayAnchorRef.current.remaining - relayElapsed))
    }, 1000)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(tickId)
    }
  }, [])

  // Pricing changes only when a promo starts or ends, so once a minute is
  // plenty - no need to re-poll this alongside status every 2s.
  useEffect(() => {
    const load = () =>
      getPortalRates()
        .then((r) => {
          setRates(r.rates)
          setPromos(r.promos ?? [])
          setPopular(r.popular ?? 0)
        })
        .catch(() => {})
    load()
    const id = setInterval(load, 60_000)
    return () => clearInterval(id)
  }, [])

  const packages = packageRows(rates, promos)

  // Driven by the last server-confirmed value, not the locally-ticked
  // displaySecs - ticking can reach 0 a moment before the server actually
  // does (clock drift), which would otherwise flip this banner to
  // "Disconnected" for an instant before the next poll flips it back.
  const connected = (status?.remaining_secs ?? 0) > 0
  // A paused session has no active connection (remaining_secs reads 0,
  // same as truly disconnected) - the preserved balance lives entirely in
  // paused_remaining_secs until Resume is tapped.
  const paused = !!status?.paused
  // Both halves matter: relay_active alone would show this to every
  // bystander while anyone is paying (it's a single shared coinslot, not
  // per-client), and awaiting_payment alone would show it to literally
  // anyone who just loaded the portal page - claim() runs automatically
  // on every page load and sets the same "pending" record this reads,
  // completely independent of whether Insert Coins was ever tapped.
  const myTurn = !!status?.relay_active && !!status?.awaiting_payment

  // While this customer is paying, watch the router's coin counter twice a
  // second (a one-line RAM read, see cgi-bin/coin-seq) instead of waiting
  // up to 2s for the next status poll: a coin chimes as soon as the ESP32
  // reports it, and a full status refresh is fetched right away for the
  // new count and time. Stops the moment the Insert Coins screen closes.
  useEffect(() => {
    if (!myTurn) return
    let stopped = false
    let last: number | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      getCoinSeq()
        .then(({ seq }) => {
          if (stopped) return
          if (last !== null && seq > last) {
            playCoinChime()
            pollNowRef.current()
          }
          last = seq
        })
        .catch(() => {})
        .finally(() => {
          if (!stopped) timer = setTimeout(tick, 500)
        })
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
    // playCoinChime only touches refs; restarting on it would reset 'last'.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myTurn])
  const portalTitle = status?.portal_title ?? 'ChromeFi PisoWifi'
  const theme = getTheme(status?.theme)
  // Vendo-owner-uploaded landing page header image - only ever behind the
  // logo/title/Internet pill band (see cgi-bin/portal-bg), never the rest
  // of the page. Falls back to the bundled default banner until the admin
  // uploads their own in Settings.
  const bgUrl = status?.portal_bg ? `/cgi-bin/portal-bg?v=${status.portal_bg_v}` : defaultBgImage
  // The hero frame takes the banner's own shape, so nothing is cropped.
  const heroRatio = useImageRatios([bgUrl])[bgUrl] ?? 16 / 9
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
      pollNowRef.current()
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
      pollNowRef.current()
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
      pollNowRef.current()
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
      pollNowRef.current()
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
      pollNowRef.current()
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

  const sessionSecs = connected ? displaySecs : 0
  const coinsDisabled = coinBusy || !status?.coinslot_online || !!status?.coinslot_busy
  const showPackages = () => document.getElementById('packages')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <PortalShell theme={theme} heroTop>
      <button
        type="button"
        onClick={() => setMusicMuted((m) => !m)}
        aria-label={musicMuted ? 'Unmute background music' : 'Mute background music'}
        className="fixed top-4 right-4 z-20 flex size-[40px] items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-sm transition hover:bg-black/65"
      >
        <SpeakerIcon muted={musicMuted} className="size-[20px]" />
      </button>

      {/* Phone: one column (name, hero, connection, tiles, packages, promos).
          Tablet: the same column, wider. Desktop (lg): the hero runs the full
          width of the screen at the very top; below it two columns - the
          connection, tiles and promos left, the packages right. The column
          wrappers are display:contents below lg so their children join this
          flex column directly; -order-1 keeps the name above the hero and
          order-last the promos at the bottom on phones. */}
      <div className="flex w-full max-w-sm flex-col items-center gap-4 md:max-w-2xl lg:max-w-none lg:gap-6">
        {/* Hero: the owner's banner (Settings) or the bundled default, in the
            banner's own shape. On desktop it spans the screen edge to edge,
            no taller than 60% of the screen so the controls stay in view (a
            3:1 banner fills the width at 1920x1080 and 1366x768). FitImage
            shows the whole image either way and fills any spare width with
            a blurred copy. The internet badge sits under the
            image, not on it, so it never covers the artwork. */}
        <div className="flex w-full flex-col items-center gap-3 lg:w-screen">
          <div
            className="relative aspect-[var(--hero-ar)] w-full overflow-hidden rounded-[20px] border border-white/10 shadow-[0_8px_30px_rgba(0,0,0,0.4)] lg:aspect-auto lg:h-[min(calc(100vw/var(--hero-ar)),60vh)] lg:rounded-none lg:border-x-0 lg:border-t-0"
            style={{ '--hero-ar': heroRatio } as CSSProperties}
          >
            <FitImage src={bgUrl} />
          </div>
          <Pill tone={status?.internet_online ? 'success' : 'danger'}>
            INTERNET {status?.internet_online ? 'ONLINE' : 'OFFLINE'}
          </Pill>
        </div>

        {/* The vendo name. An owner-uploaded banner carries its own branding,
            so the name only shows with the bundled default banner - never
            drawn over the image, where it would collide with its text. Above
            the hero on phones, under it on desktop. */}
        {!status?.portal_bg && (
          <h1
            className="-order-1 w-full truncate px-[48px] text-center font-sans text-[24px] font-black tracking-wide text-white lg:order-none lg:text-xl"
            style={{ textShadow: `0 0 18px ${theme.accent}b3` }}
          >
            {portalTitle}
          </h1>
        )}

        <div className="contents lg:grid lg:w-full lg:max-w-6xl lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start lg:gap-6 xl:max-w-[1320px] 2xl:max-w-[1560px]">
          <div className="contents lg:flex lg:flex-col lg:gap-4">
            <ConnectionCard
              connected={connected}
              paused={paused}
              displaySecs={sessionSecs}
              pausedSecs={status?.paused_remaining_secs ?? 0}
              sessionPesos={status?.session_pesos ?? 0}
              mbps={status?.mbps ?? 0}
              ip={status?.ip ?? ''}
              mac={status?.mac ?? ''}
              theme={theme}
            />

            {!!status?.coinslot_busy && <Pill tone="neutral">Someone else is paying - please wait</Pill>}

            <div className={`grid w-full gap-3 ${connected || paused ? 'grid-cols-4' : 'grid-cols-3'}`}>
              <ActionTile
                icon={<CoinIcon className="size-[22px]" />}
                label={coinBusy ? 'Wait...' : 'Insert Coins'}
                onPress={handleInsertCoins}
                from={theme.accent}
                to={theme.accentTo}
                disabled={coinsDisabled}
                shimmer
              />
              <ActionTile
                icon={<TicketIcon className="size-[22px]" />}
                label="Use Voucher"
                onPress={() => setVoucherOpen(true)}
                from={theme.accent2}
                to={theme.accent2To}
              />
              <ActionTile icon={<LayersIcon className="size-[22px]" />} label="Packages" onPress={showPackages} from="#1e3a5f" to="#0f2440" />
              {connected && status?.pause_enabled !== 0 && (
                <ActionTile
                  icon={<PauseIcon className="size-[22px]" />}
                  label={pauseBusy ? 'Pausing...' : 'Pause'}
                  onPress={handlePause}
                  from="#334155"
                  to="#1e293b"
                  disabled={pauseBusy}
                />
              )}
              {paused && (
                <ActionTile
                  icon={<PlayIcon className="size-[22px]" />}
                  label={pauseBusy ? 'Resuming...' : 'Resume'}
                  onPress={handleResume}
                  from="#059669"
                  to="#047857"
                  disabled={pauseBusy}
                />
              )}
            </div>
            {!status?.coinslot_online && <div className="text-center text-sm text-white/60">The coin slot is offline right now. Vouchers still work.</div>}
            {coinError && <div className="text-center text-sm text-rose-400">{coinError}</div>}
            {pauseError && <div className="text-center text-sm text-rose-400">{pauseError}</div>}

            <div className="order-last w-full lg:order-none">
              <PromoCarousel promos={promos} theme={theme} onOpen={showPackages} />
            </div>
          </div>

          <div className="contents lg:block">
            <PackagesCard
              rows={packages}
              popular={popular}
              onBuy={handleInsertCoins}
              buyDisabled={coinsDisabled}
              buyBusy={coinBusy}
              theme={theme}
            />
          </div>
        </div>
      </div>

      <Modal open={voucherOpen} onClose={() => setVoucherOpen(false)} title="Use Voucher">
        <div className="flex flex-col gap-4">
          {signInWindow ? (
            // No camera in the Wi-Fi sign-in window (see inSignInWindow);
            // the phone's Camera app opens the voucher link instead.
            <div className="flex items-start gap-3 rounded-xl bg-white/10 p-3 text-sm">
              <CameraIcon className="mt-[2px] size-[20px] shrink-0" />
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
                <CameraIcon className="size-[20px]" />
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
