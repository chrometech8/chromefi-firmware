import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

const VIEWPORT_MARGIN = 8
const ANCHOR_GAP = 4

export type FloatingPlacement = 'top' | 'bottom'

export type FloatingPosition = { top: number; left: number }

export type ComputeFloatingPosition = (
  anchorRect: DOMRect,
  panelRect: DOMRect,
  placement: FloatingPlacement,
) => FloatingPosition

const defaultComputePosition: ComputeFloatingPosition = (anchorRect, panelRect, placement) => {
  let left = anchorRect.left
  const overflowRight = left + panelRect.width - (window.innerWidth - VIEWPORT_MARGIN)
  if (overflowRight > 0) left -= overflowRight
  left = Math.max(VIEWPORT_MARGIN, left)

  const top =
    placement === 'bottom'
      ? anchorRect.bottom + ANCHOR_GAP
      : Math.max(VIEWPORT_MARGIN, anchorRect.top - panelRect.height - ANCHOR_GAP)

  return { top, left }
}

/**
 * Positions a panel (portaled to document.body by the caller) with `position: fixed` against
 * the anchor's viewport rect, so an ancestor's overflow (e.g. a Modal body) can't clip it. If
 * there isn't room below the anchor, the panel flips above it.
 *
 * The geometry is runtime-measured pixels, which no Tailwind class can express, so the hook
 * writes it straight onto `panelRef.current.style` instead of handing back a style object for
 * a JSX `style` prop. The panel is hidden until its first placement, so its real height can be
 * measured before paint without a visible flash. Callers give the panel its look with classes
 * only; `position`, `top`, `left`, `visibility` (and `width` with `matchAnchorWidth`) belong to
 * this hook.
 */
export function useFloatingPanel<T extends HTMLElement>(
  open: boolean,
  anchorRef: RefObject<T | null>,
  computePosition: ComputeFloatingPosition = defaultComputePosition,
  /** Pins the panel's width to the anchor's, for combobox-style triggers. */
  matchAnchorWidth = false,
): { panelRef: RefObject<HTMLDivElement | null>; placement: FloatingPlacement } {
  const panelRef = useRef<HTMLDivElement>(null)
  const [placement, setPlacement] = useState<FloatingPlacement>('bottom')

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current
    const panel = panelRef.current
    if (!anchor || !panel) return

    const anchorRect = anchor.getBoundingClientRect()
    const panelRect = panel.getBoundingClientRect()
    const spaceBelow = window.innerHeight - anchorRect.bottom
    const spaceAbove = anchorRect.top
    const next: FloatingPlacement =
      spaceBelow < panelRect.height + ANCHOR_GAP + VIEWPORT_MARGIN && spaceAbove > spaceBelow ? 'top' : 'bottom'

    const { top, left } = computePosition(anchorRect, panelRect, next)
    panel.style.position = 'fixed'
    panel.style.top = `${top}px`
    panel.style.left = `${left}px`
    if (matchAnchorWidth) panel.style.width = `${anchorRect.width}px`
    panel.style.visibility = 'visible'
    setPlacement(next)
  }, [anchorRef, computePosition, matchAnchorWidth])

  // Hide synchronously, then measure and place in a microtask. The deferral matters when
  // `anchorRef` sits on an ANCESTOR of the panel: React attaches that ancestor's ref after this
  // layout effect runs (refs and layout effects commit bottom-up), so a synchronous read could
  // see null on the first open. Microtasks still drain before paint, so there's no flash.
  useLayoutEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (panel) {
      panel.style.position = 'fixed'
      panel.style.top = '0px'
      panel.style.left = '0px'
      panel.style.visibility = 'hidden'
    }
    queueMicrotask(updatePosition)
  }, [open, updatePosition])

  useEffect(() => {
    if (!open) return
    window.addEventListener('scroll', updatePosition, true)
    window.addEventListener('resize', updatePosition)
    return () => {
      window.removeEventListener('scroll', updatePosition, true)
      window.removeEventListener('resize', updatePosition)
    }
  }, [open, updatePosition])

  return { panelRef, placement }
}
