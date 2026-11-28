import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

// Matches the iOS/Android long-press-to-preview convention.
const LONG_PRESS_MS = 500

type UseTooltipInteractionsArgs = {
  openOnClick: boolean
  truncatedOnly: boolean
  /**
   * Re-triggers the truncation measurement when the text changes without the trigger's box
   * changing size (ResizeObserver alone wouldn't catch that).
   */
  content: ReactNode
}

/** Open state, truncation gating, click-to-pin, and long-press-to-preview for `Tooltip`. */
export function useTooltipInteractions({ openOnClick, truncatedOnly, content }: UseTooltipInteractionsArgs) {
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [isTruncated, setIsTruncated] = useState(!truncatedOnly)

  const anchorRef = useRef<HTMLElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const longPressTimerRef = useRef<number | null>(null)
  // Set when a long-press has just opened the tooltip, so the synthetic click that follows
  // `pointerup` on mobile doesn't also activate the trigger.
  const suppressNextClickRef = useRef(false)

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current)
    }
  }, [])

  // Re-measure whenever the trigger's box or its text can change size. scrollWidth/clientWidth
  // covers single-line `truncate`, scrollHeight/clientHeight covers `line-clamp-N`.
  useLayoutEffect(() => {
    if (!truncatedOnly) return
    const el = anchorRef.current
    if (!el) return
    const measure = () => setIsTruncated(el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [truncatedOnly, content])

  // Close on outside click or Escape while pinned (openOnClick or long-press).
  useEffect(() => {
    if (!pinned) return
    function handleDocumentPointerDown(e: MouseEvent) {
      const target = e.target as Node
      if (!anchorRef.current?.contains(target) && !contentRef.current?.contains(target)) {
        setPinned(false)
        setOpen(false)
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setPinned(false)
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleDocumentPointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleDocumentPointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [pinned])

  function handleOpenChange(next: boolean) {
    if (truncatedOnly && !isTruncated) return
    if (pinned && !next) return
    setOpen(next)
  }

  // Shared by click-to-pin and long-press so both respect the truncation gate. Returns whether it opened.
  function openPinned() {
    if (truncatedOnly && !isTruncated) return false
    setPinned(true)
    setOpen(true)
    return true
  }

  function clearLongPressTimer() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }

  function handlePointerDown(e: ReactPointerEvent) {
    if (e.pointerType !== 'touch') return
    clearLongPressTimer()
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null
      if (openPinned()) suppressNextClickRef.current = true
    }, LONG_PRESS_MS)
  }

  function handlePointerMove(e: ReactPointerEvent) {
    if (e.pointerType === 'touch') clearLongPressTimer()
  }

  function handleTriggerClick(e: ReactMouseEvent) {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (!openOnClick) return
    if (pinned) {
      setPinned(false)
      setOpen(false)
    } else {
      openPinned()
    }
  }

  return {
    open,
    anchorRef,
    contentRef,
    handleOpenChange,
    handleTriggerClick,
    handlePointerDown,
    handlePointerMove,
    clearLongPressTimer,
  }
}
