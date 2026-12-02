// Reads a voucher QR from a photo. The portal is plain http://10.0.0.1,
// where browsers refuse live camera access (getUserMedia and
// BarcodeDetector are HTTPS-only), so the portal opens the phone's own
// camera through <input type="file" capture> and decodes the photo here.

// Photos straight off a phone camera are 12+ megapixels; decoding that
// size is slow and no more reliable. Try a normal size first, then a
// smaller one, which often reads a QR that fills only part of the frame.
const DECODE_SIZES = [1280, 800]

async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The text inside the first QR code found in the photo, or null. */
export async function decodeQrPhoto(file: Blob): Promise<string | null> {
  // Loaded on first use only, so the landing page doesn't download it.
  const { default: jsQR } = await import('jsqr')
  const img = await loadImage(file)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null

  for (const max of DECODE_SIZES) {
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const found = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' })
    if (found?.data) return found.data
  }
  return null
}

/**
 * True inside the phone's Wi-Fi sign-in window (Android "Sign in to
 * network", iOS Captive Network Assistant) or a similar embedded web view.
 * Those can't open the camera or a file picker at all; on iOS, leaving the
 * sign-in sheet for the camera even drops the Wi-Fi. There the portal asks
 * the customer to scan with the phone's Camera app instead: the voucher QR
 * is a link back to this page that redeems itself (?voucher=).
 *
 * Android web views mark their user agent with "; wv)". iOS ones leave
 * out the "Safari/" token every real iOS browser (Safari, Chrome, Firefox,
 * Edge) sends.
 */
export function inSignInWindow(): boolean {
  const ua = navigator.userAgent
  if (/Android/i.test(ua)) return /;\s*wv\)/.test(ua)
  if (/iPhone|iPad|iPod/i.test(ua)) return !/Safari\//.test(ua)
  return false
}

/**
 * The voucher code in a scanned QR: the ?voucher= of a link made by the
 * admin Vouchers page, or a bare code such as "F9BE-D325". Null for any
 * other QR (a payment QR, a website), so it is never sent as a code.
 */
export function voucherCodeFromQr(text: string): string | null {
  const trimmed = text.trim()
  try {
    const code = new URL(trimmed).searchParams.get('voucher')
    if (code) return code.trim().toUpperCase()
  } catch {
    // Not a URL; may be a bare code.
  }
  return /^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/.test(trimmed) ? trimmed.toUpperCase() : null
}
