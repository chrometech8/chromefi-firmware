import type { ReactElement, ReactNode } from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { useTooltipInteractions } from '../design-system/useTooltipInteractions.ts'

export const TOOLTIP_PLACEMENTS = ['top', 'bottom', 'left', 'right'] as const

export type TooltipPlacement = (typeof TOOLTIP_PLACEMENTS)[number]

export type TooltipProps = {
  content: ReactNode
  /** A single element that accepts a ref (a DOM element or a ref-forwarding component); it becomes the trigger. */
  children: ReactElement
  placement?: TooltipPlacement
  /** Click (or tap) pins the tooltip open until an outside click or Escape. */
  openOnClick?: boolean
  /**
   * Only show the tooltip when the trigger's text is actually overflow-truncated, for `truncate`
   * or `line-clamp` cells where a short value already shows in full.
   */
  truncatedOnly?: boolean
}

export function Tooltip({ content, children, placement = 'top', openOnClick = false, truncatedOnly = false }: TooltipProps) {
  const {
    open,
    anchorRef,
    contentRef,
    handleOpenChange,
    handleTriggerClick,
    handlePointerDown,
    handlePointerMove,
    clearLongPressTimer,
  } = useTooltipInteractions({ openOnClick, truncatedOnly, content })

  // Each Tooltip carries its own Provider so it works anywhere without an app-level wrapper.
  return (
    <TooltipPrimitive.Provider delayDuration={300}>
      <TooltipPrimitive.Root open={open} onOpenChange={handleOpenChange}>
        <TooltipPrimitive.Trigger
          asChild
          ref={(node) => {
            anchorRef.current = node
          }}
          onClick={handleTriggerClick}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={clearLongPressTimer}
          onPointerCancel={clearLongPressTimer}
        >
          {children}
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            ref={contentRef}
            side={placement}
            sideOffset={8}
            collisionPadding={8}
            className="z-[9999] max-w-[min(20rem,calc(100vw-2rem))] rounded-md bg-text-heading px-2 py-1 font-sans text-sm break-words text-bg shadow-md"
          >
            {content}
            <TooltipPrimitive.Arrow className="fill-text-heading" width={11} height={5} />
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  )
}
