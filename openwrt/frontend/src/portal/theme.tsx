// Themed visual shell for the client-facing portal landing page - kept
// separate from the shared `@ds` design system (used by the admin
// dashboard) since this page's look is deliberately its own brand
// moment: a dark navy/cyan "tech" aesthetic rather than the admin UI's
// neutral dark-violet tokens.
import type { CSSProperties, ReactNode } from 'react'
import { BrandMark } from '../BrandMark.tsx'
import { DEFAULT_THEME, type Theme } from '../themes.ts'

export function PortalShell({
  theme = DEFAULT_THEME,
  heroTop = false,
  children,
}: {
  theme?: Theme
  /** Desktop (lg): start at the very top, no top padding, for a page that
   * opens with a full-width banner. Phones and tablets are unchanged. */
  heroTop?: boolean
  children: ReactNode
}) {
  return (
    <div className="relative min-h-dvh overflow-hidden bg-[#070d1a] text-white">
      {/* Decorative glow accents - purely cosmetic, clipped by the parent's overflow-hidden.
          A slow drift keeps the page feeling alive rather than a static screenshot. */}
      <div
        className="animate-portal-drift-slow pointer-events-none absolute -top-[96px] -left-[96px] size-[288px] rotate-12 blur-3xl"
        style={{ background: `linear-gradient(to bottom right, ${theme.accent}59, transparent)` }}
      />
      <div
        className="animate-portal-drift-slower pointer-events-none absolute -top-[128px] -right-[64px] size-[320px] -rotate-12 blur-3xl"
        style={{ background: `linear-gradient(to bottom left, ${theme.accentTo}4d, transparent)` }}
      />
      <div
        className="animate-portal-drift-slow pointer-events-none absolute top-1/3 -right-[80px] h-[256px] w-[160px] rotate-45 blur-2xl"
        style={{ background: `linear-gradient(to bottom, ${theme.accent2}33, transparent)` }}
      />
      <div
        className="pointer-events-none absolute bottom-0 left-1/2 h-[96px] w-[140%] -translate-x-1/2"
        style={{ background: `radial-gradient(ellipse at bottom, ${theme.accent}40, transparent 70%)` }}
      />

      {/* justify-center-safe: centred when it fits, top-aligned when the page
          is taller than the screen (plain centring pushes the top of a tall
          page off-screen, where it can't be scrolled back to). */}
      <div
        className={`relative flex min-h-dvh flex-col items-center justify-center-safe px-4 py-[40px] ${heroTop ? 'lg:justify-start lg:pt-0' : ''}`}
      >
        {children}
      </div>
    </div>
  )
}

export function PortalHeader({
  portalTitle,
  theme = DEFAULT_THEME,
  showLogo = true,
  logo,
}: {
  portalTitle: string
  theme?: Theme
  /** False when a vendo-owner background image is behind this header - the
   * image is the branding in that case, so the default logo steps aside. */
  showLogo?: boolean
  /** Overrides the default BrandMark (e.g. the animated coinslot GIF on the
   * Insert Coins page) - ignored when showLogo is false. */
  logo?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-col items-center gap-3 text-center">
      {showLogo &&
        (logo ?? <BrandMark className="size-[96px]" style={{ filter: `drop-shadow(0 0 24px ${theme.accent}73)` }} />)}
      <div
        className="font-sans text-3xl font-black tracking-tight"
        style={{ textShadow: `0 0 20px ${theme.accent}80` }}
      >
        {portalTitle}
      </div>
    </div>
  )
}

export function Pill({
  tone,
  icon,
  children,
}: {
  tone: 'success' | 'danger' | 'neutral'
  icon?: ReactNode
  children: ReactNode
}) {
  const toneClasses = {
    success: 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300',
    danger: 'border-rose-400/40 bg-rose-400/10 text-rose-300',
    neutral: 'border-slate-400/30 bg-slate-400/10 text-slate-300',
  } as const
  const dotClasses = {
    success: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]',
    danger: 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]',
    neutral: 'bg-slate-400',
  } as const

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold ${toneClasses[tone]}`}
    >
      {icon ?? <span className={`size-2 rounded-full ${dotClasses[tone]}`} />}
      {children}
    </span>
  )
}

export function Panel({
  children,
  className = '',
  style,
}: {
  children: ReactNode
  className?: string
  style?: CSSProperties
}) {
  return (
    <div
      className={`w-full rounded-2xl border border-sky-900/60 bg-[#0c1830]/80 p-[20px] shadow-[0_8px_30px_rgba(0,0,0,0.35)] backdrop-blur-sm ${className}`}
      style={style}
    >
      {children}
    </div>
  )
}
