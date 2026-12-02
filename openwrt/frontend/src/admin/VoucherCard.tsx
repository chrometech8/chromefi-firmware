import type { CSSProperties } from 'react'
import type { VoucherDesign } from './api.ts'
import { QrCode, voucherUrl } from './QrCode.tsx'

/** What one printed voucher shows, beyond the design itself. */
export type VoucherFace = {
  code: string
  /** e.g. "1 hr" */
  length: string
  /** e.g. "₱10", or null when no rate matches this length */
  price: string | null
  /** e.g. "10 Mbps", or null when unknown */
  speed: string | null
}

/** Vouchers per row on the printed sheet, and the font size the card's em
 * units scale from (CSS px, which print at 1/96 inch). */
export const SIZES = {
  large: { perRow: 2, font: 15 },
  medium: { perRow: 3, font: 11.5 },
  small: { perRow: 4, font: 9 },
} as const

/** Dark or light text, whichever reads better on this background. */
function inkOn(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
  return l > 0.4 ? '#111827' : '#ffffff'
}

/**
 * One voucher, drawn the same on screen and on paper. Sized in em from the
 * wrapper's font size, and coloured with inline styles rather than theme
 * tokens: it's always printed dark-on-light whatever the admin theme.
 */
export function VoucherCard({ design: d, face, logoUrl }: { design: VoucherDesign; face: VoucherFace; logoUrl: string | null }) {
  const bold = d.style === 'bold'
  const minimal = d.style === 'minimal'
  const ink = inkOn(d.accent)
  const showLogo = d.show_logo && logoUrl
  const details = [face.length, d.show_price ? face.price : null, d.show_speed ? face.speed : null].filter(Boolean)

  const card: CSSProperties = {
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    color: bold ? ink : '#111827',
    background: bold ? d.accent : '#ffffff',
    // Longhands only: React warns when border and borderLeft both change.
    borderStyle: 'solid',
    borderWidth: minimal ? '0.1em 0.1em 0.1em 0.45em' : '0.1em',
    borderColor: minimal ? `#d1d5db #d1d5db #d1d5db ${d.accent}` : d.accent,
    borderRadius: '0.7em',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    lineHeight: 1.25,
    WebkitPrintColorAdjust: 'exact',
    printColorAdjust: 'exact',
  }
  const header: CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '0.6em',
    padding: '0.6em 0.9em',
    background: bold || minimal ? 'transparent' : d.accent,
    color: bold || !minimal ? ink : '#111827',
  }
  const codeBox: CSSProperties = bold
    ? { background: '#ffffff', color: '#111827', borderRadius: '0.4em', padding: '0.15em 0.45em', display: 'inline-block' }
    : { color: minimal ? d.accent : '#111827' }

  return (
    <div style={card}>
      {(d.vendo_name || d.tagline || showLogo) && (
        <div style={header}>
          {showLogo && (
            <img src={logoUrl} alt="" style={{ height: '2.4em', width: 'auto', maxWidth: '6em', objectFit: 'contain', flex: 'none' }} />
          )}
          <div style={{ minWidth: 0 }}>
            {d.vendo_name && <div style={{ fontWeight: 800, fontSize: '1.15em' }}>{d.vendo_name}</div>}
            {d.tagline && <div style={{ fontSize: '0.78em', opacity: 0.85 }}>{d.tagline}</div>}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: '0.8em', padding: '0.4em 0.9em 0.7em', alignItems: 'center', flex: 1 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '0.68em', letterSpacing: '0.12em', fontWeight: 700, opacity: 0.7 }}>VOUCHER CODE</div>
          <div style={{ fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontWeight: 800, fontSize: '1.45em', letterSpacing: '0.04em', margin: '0.1em 0 0.3em' }}>
            <span style={codeBox}>{face.code}</span>
          </div>
          <div style={{ fontSize: '0.95em', fontWeight: 700 }}>{details.join(' · ')}</div>
          {d.wifi_name && <div style={{ fontSize: '0.78em', marginTop: '0.2em', opacity: 0.85 }}>WiFi: {d.wifi_name}</div>}
        </div>
        {d.show_qr && (
          <div style={{ flex: 'none', background: '#ffffff', borderRadius: '0.3em', padding: '0.15em', lineHeight: 0 }}>
            <QrCodeEm value={voucherUrl(face.code)} />
          </div>
        )}
      </div>

      {(d.instructions || d.contact) && (
        <div
          style={{
            borderTop: `0.08em dashed ${bold ? ink : '#d1d5db'}`,
            padding: '0.45em 0.9em 0.55em',
            fontSize: '0.72em',
            opacity: bold ? 0.95 : 0.8,
          }}
        >
          {d.instructions && <div>{d.instructions}</div>}
          {d.contact && <div style={{ fontWeight: 700, marginTop: d.instructions ? '0.2em' : 0 }}>{d.contact}</div>}
        </div>
      )}
    </div>
  )
}

/** The QR at 6em square, so it scales with the card. */
function QrCodeEm({ value }: { value: string }) {
  return (
    <div style={{ width: '6em', height: '6em' }} className="[&>svg]:size-full">
      <QrCode value={value} size={96} />
    </div>
  )
}
