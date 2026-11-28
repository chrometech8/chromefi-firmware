import { type RefObject, useEffect } from 'react'

// Played with the Web Animations API rather than CSS @keyframes: no hand-written CSS, and
// Tailwind has no shake utility. A side benefit is that replaying is just cancelling the
// previous Animation and starting a new one, with no class-toggle/reflow trick.
const SHAKE_KEYFRAMES: Keyframe[] = [
  { transform: 'translateX(0)' },
  { transform: 'translateX(-8px)' },
  { transform: 'translateX(8px)' },
  { transform: 'translateX(-6px)' },
  { transform: 'translateX(6px)' },
  { transform: 'translateX(-3px)' },
  { transform: 'translateX(0)' },
]

// The reduced-motion counterpart: a box-shadow pulse in the danger color, no transform. It must
// never become "no animation", which would return reduced-motion users to a silent refusal.
function ringKeyframes(element: HTMLElement): Keyframe[] {
  const color = getComputedStyle(element).getPropertyValue('--color-danger').trim() || 'currentColor'
  return [
    { boxShadow: `0 0 0 0 ${color}` },
    { boxShadow: `0 0 0 4px ${color}`, offset: 0.4 },
    { boxShadow: `0 0 0 0 transparent` },
  ]
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Replay a refusal animation on `elementRef` once per increment of `count`.
 *
 * A refused gesture (a backdrop click on a dirty form) must not be silent: silence is
 * indistinguishable from a frozen app. This plays a "heard you, declining" shake, or a
 * non-moving ring under `prefers-reduced-motion`.
 *
 * Takes a count, not a boolean: repeat refusals must each replay, and a boolean already `true`
 * cannot express the second one.
 */
export function useRefusalAnimation(elementRef: RefObject<HTMLElement | null>, count: number): void {
  useEffect(() => {
    if (count === 0) return
    const element = elementRef.current
    if (!element || typeof element.animate !== 'function') return

    const animation = prefersReducedMotion()
      ? element.animate(ringKeyframes(element), { duration: 600, easing: 'ease-out' })
      : element.animate(SHAKE_KEYFRAMES, { duration: 400, easing: 'ease-in-out' })
    return () => animation.cancel()
  }, [elementRef, count])
}
