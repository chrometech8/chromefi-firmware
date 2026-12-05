// Shared theme presets - used by both the admin dashboard (overrides the
// @ds design system's CSS custom properties, so every existing component
// re-colors itself with zero changes) and the client portal (whose
// bespoke landing-page styling reads these values directly via inline
// styles, since it isn't built from @ds components).

export type ThemeId = 'cyan' | 'violet' | 'emerald' | 'sunset'

export type Theme = {
  id: ThemeId
  label: string
  // Portal: primary brand color (header glow, "CLIENT PORTAL" pill,
  // Insert Coins button) and its gradient endpoint.
  accent: string
  accentTo: string
  // Portal: secondary brand color (Use Voucher button) and its gradient
  // endpoint - a different hue so the two main actions stay visually
  // distinct from each other, not just two shades of the same color.
  accent2: string
  accent2To: string
  // Admin: mirrors the @ds design system's --color-accent* tokens.
  adminAccent: string
  adminAccentBg: string
  adminAccentBorder: string
  // Admin: a chart's second series beside adminAccent as the first (the
  // dashboard's CPU/memory graph). A different hue from adminAccent,
  // checked for colour-blind separation from it on the dark card.
  adminSeries2: string
}

export const THEMES: Theme[] = [
  {
    id: 'cyan',
    label: 'ChromeFi Cyan',
    accent: '#38bdf8',
    accentTo: '#2563eb',
    accent2: '#d946ef',
    accent2To: '#9333ea',
    adminAccent: '#38bdf8',
    adminAccentBg: 'rgba(56, 189, 248, 0.15)',
    adminAccentBorder: 'rgba(56, 189, 248, 0.5)',
    adminSeries2: '#8b5cf6',
  },
  {
    id: 'violet',
    label: 'Classic Violet',
    accent: '#8b5cf6',
    accentTo: '#6d28d9',
    accent2: '#f472b6',
    accent2To: '#db2777',
    adminAccent: '#8b5cf6',
    adminAccentBg: 'rgba(139, 92, 246, 0.15)',
    adminAccentBorder: 'rgba(139, 92, 246, 0.5)',
    adminSeries2: '#0ea5e9',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    accent: '#34d399',
    accentTo: '#059669',
    accent2: '#fbbf24',
    accent2To: '#d97706',
    adminAccent: '#34d399',
    adminAccentBg: 'rgba(52, 211, 153, 0.15)',
    adminAccentBorder: 'rgba(52, 211, 153, 0.5)',
    adminSeries2: '#8b5cf6',
  },
  {
    id: 'sunset',
    label: 'Sunset',
    accent: '#fb923c',
    accentTo: '#ea580c',
    accent2: '#f43f5e',
    accent2To: '#be123c',
    adminAccent: '#fb923c',
    adminAccentBg: 'rgba(251, 146, 60, 0.15)',
    adminAccentBorder: 'rgba(251, 146, 60, 0.5)',
    adminSeries2: '#0ea5e9',
  },
]

export const DEFAULT_THEME = THEMES[0]

export function getTheme(id: string | undefined | null): Theme {
  return THEMES.find((t) => t.id === id) ?? DEFAULT_THEME
}

// Overrides the @ds design system's CSS custom properties at runtime -
// every existing admin component already reads these via Tailwind's
// `bg-accent`/`text-accent`/`border-accent` classes, so this alone
// re-themes the whole dashboard with no per-component changes needed.
export function applyAdminTheme(theme: Theme) {
  const root = document.documentElement.style
  root.setProperty('--color-accent', theme.adminAccent)
  root.setProperty('--color-accent-bg', theme.adminAccentBg)
  root.setProperty('--color-accent-border', theme.adminAccentBorder)
  root.setProperty('--color-series-2', theme.adminSeries2)
}
