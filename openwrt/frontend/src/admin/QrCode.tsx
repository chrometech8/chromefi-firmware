import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

type QrCodeProps = {
  value: string
  /** Rendered width and height in CSS pixels. */
  size: number
  /** Accessible name; the QR is decorative to screen readers without it. */
  label?: string
}

/**
 * A QR code drawn as one SVG path: crisp at any size and printable. Always
 * black on white with a 4-module quiet zone, whatever the theme, because
 * phone cameras need that contrast to read it.
 */
export function QrCode({ value, size, label }: QrCodeProps) {
  const { path, dim } = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(value)
    qr.make()
    const count = qr.getModuleCount()
    const quiet = 4
    let d = ''
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`
      }
    }
    return { path: d, dim: count + quiet * 2 }
  }, [value])

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${dim} ${dim}`}
      shapeRendering="crispEdges"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="block rounded-sm"
    >
      <rect width={dim} height={dim} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}
