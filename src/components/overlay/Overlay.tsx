import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { focusInitial, type InitialFocusTarget } from './focus'
import {
  isTopOverlay,
  nextOverlayOrder,
  registerOverlay,
  unregisterOverlay,
  type OverlayDismissReason,
  type OverlayKind,
} from './overlayStack'

export type OverlaySize = 'confirm' | 'form' | 'standard' | 'wide' | 'workspace'
export type OverlayHeight = 'auto' | 'compact' | 'list' | 'tall' | 'workspace'
export type OverlayVariant = 'modal' | 'quick' | 'media'
export type DialogRole = 'dialog' | 'alertdialog'

export type OverlayProps = {
  open?: boolean
  variant?: OverlayVariant
  role?: DialogRole
  size?: OverlaySize
  height?: OverlayHeight
  label?: string
  labelledBy?: string
  describedBy?: string
  ariaKeyShortcuts?: string
  ariaBusy?: boolean
  initialFocus?: 'first' | 'cancel' | 'none'
  initialFocusRef?: RefObject<HTMLElement | null>
  restoreFocus?: boolean
  canDismiss?: boolean
  dismissOnBackdrop?: boolean
  onClose?: () => void
  onRequestClose?: (reason: OverlayDismissReason) => boolean | void
  className?: string
  children: ReactNode
}

/**
 * Shared portal and behavior entrypoint for task, alert, quick-picker and media overlays.
 * Visual framing stays in DialogParts / callers so each overlay class keeps its own content model.
 */
export function Overlay({
  open = true,
  variant = 'modal',
  role = 'dialog',
  size = 'standard',
  height = role === 'alertdialog' || size === 'confirm' ? 'compact' : 'auto',
  label,
  labelledBy,
  describedBy,
  ariaKeyShortcuts,
  ariaBusy,
  initialFocus = 'first',
  initialFocusRef,
  restoreFocus = true,
  canDismiss = true,
  dismissOnBackdrop = false,
  onClose,
  onRequestClose,
  className = '',
  children,
}: OverlayProps) {
  const layerRef = useRef<HTMLDivElement>(null)
  const orderRef = useRef(0)
  const wasOpenRef = useRef(false)
  if (open && !wasOpenRef.current) orderRef.current = nextOverlayOrder()
  if (!open) orderRef.current = 0
  wasOpenRef.current = open
  const contentRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  const requestCloseRef = useRef(onRequestClose)
  const canDismissRef = useRef(canDismiss)
  closeRef.current = onClose
  requestCloseRef.current = onRequestClose
  canDismissRef.current = canDismiss

  useEffect(() => {
    if (!open) return
    const layer = layerRef.current
    const content = contentRef.current
    if (!layer || !content) return

    const kind: OverlayKind = variant === 'quick' ? 'quick' : variant === 'media' ? 'media' : role === 'alertdialog' ? 'alert' : 'modal'
    const id = registerOverlay({
      order: orderRef.current,
      kind,
      modal: true,
      layer,
      content: () => contentRef.current,
      trapFocus: true,
      restoreFocus,
      requestClose: (reason) => {
        if (!canDismissRef.current) return
        const handled = requestCloseRef.current?.(reason)
        if (handled !== false) closeRef.current?.()
      },
    })

    if (isTopOverlay(id)) focusInitial(content, initialFocusRef as InitialFocusTarget, initialFocus)
    return () => unregisterOverlay(id)
    // Registration belongs to the lifetime of this overlay; current callbacks are held in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) return null

  const surfaceClass =
    variant === 'quick'
      ? `overlay-quick-surface ${className}`
      : variant === 'media'
        ? `overlay-media-stage ${className}`
        : `overlay-dialog ${className}`

  return createPortal(
    <div
      ref={layerRef}
      className="overlay-layer"
      data-kind={variant}
      data-overlay-layer=""
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget || !dismissOnBackdrop || !canDismissRef.current) return
        const handled = requestCloseRef.current?.('backdrop')
        if (handled !== false) closeRef.current?.()
      }}
    >
      <div
        ref={contentRef}
        role={role}
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-keyshortcuts={ariaKeyShortcuts}
        aria-busy={ariaBusy || undefined}
        tabIndex={-1}
        data-shortcut-dialog=""
        data-overlay-surface=""
        data-size={variant === 'modal' ? size : undefined}
        data-height={variant === 'modal' ? height : undefined}
        className={surfaceClass}
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}

export function ModalOverlay(props: Omit<OverlayProps, 'variant'>) {
  return <Overlay {...props} variant="modal" />
}

export function AlertOverlay(props: Omit<OverlayProps, 'variant' | 'role'>) {
  return <Overlay {...props} variant="modal" role="alertdialog" />
}

export function QuickOverlay(props: Omit<OverlayProps, 'variant'>) {
  return <Overlay {...props} variant="quick" />
}

export function MediaOverlay(props: Omit<OverlayProps, 'variant'>) {
  return <Overlay {...props} variant="media" />
}
