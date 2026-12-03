// Same-origin relative paths - the router's uhttpd serves both the built
// static files and /cgi-bin/* from one instance, so no base URL is needed.

export function apiGet(path: string): Promise<Response> {
  return fetch(`/cgi-bin/${path}`, { credentials: 'include' })
}

export function apiPost(path: string, body?: unknown): Promise<Response> {
  return fetch(`/cgi-bin/${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

/** For endpoints whose body IS the raw file (e.g. an uploaded image) - the
 * router has no base64 decoder available, so these are sent as-is rather
 * than JSON-wrapped, and the cgi-bin script just streams the body to disk. */
export function apiPostBlob(path: string, blob: Blob): Promise<Response> {
  return fetch(`/cgi-bin/${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': blob.type || 'application/octet-stream' },
    body: blob,
  })
}

export class ApiError extends Error {}

/** Fired on window when an admin request is refused because the login ended
 * (it expired, or the admin logged in on another device: the router keeps
 * one admin session). useSession listens and shows the login screen. */
export const SESSION_LOST_EVENT = 'chromefi:session-lost'

/** Parses the CGI scripts' `{"status":"ok"|"error", ...}` envelope, throwing
 * ApiError with the script's own message on "error" or a network failure. */
export async function apiJson<T>(responsePromise: Promise<Response>): Promise<T> {
  const response = await responsePromise
  if (!response.ok) throw new ApiError(`request failed: ${response.status}`)
  const data = await response.json()
  if (data.status !== 'ok') {
    // The two refusals of require_admin_auth (admin-common.sh).
    if (data.message === 'not authenticated' || data.message === 'session expired') {
      window.dispatchEvent(new Event(SESSION_LOST_EVENT))
    }
    throw new ApiError(data.message || 'request failed')
  }
  return data as T
}
