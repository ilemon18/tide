import { useEffect, useRef, type RefObject } from 'react'
import { nextOverlayOrder, registerOverlay, unregisterOverlay, type OverlayKind } from './overlayStack'

/** Registers a non-modal menu/popover so Escape closes the newest layer before any parent dialog. */
export function useDismissLayer({
  kind = 'popover',
  enabled = true,
  layerRef,
  onEscape,
}: {
  kind?: Extract<OverlayKind, 'popover' | 'menu'>
  enabled?: boolean
  layerRef?: RefObject<HTMLElement | null>
  onEscape: () => void
}): void {
  const onEscapeRef = useRef(onEscape)
  const orderRef = useRef(0)
  const wasEnabledRef = useRef(false)
  onEscapeRef.current = onEscape
  if (enabled && !wasEnabledRef.current) orderRef.current = nextOverlayOrder()
  if (!enabled) orderRef.current = 0
  wasEnabledRef.current = enabled

  useEffect(() => {
    if (!enabled) return
    const id = registerOverlay({
      order: orderRef.current,
      kind,
      modal: false,
      layer: layerRef?.current ?? document.body,
      content: () => null,
      previousFocus: null,
      trapFocus: false,
      restoreFocus: false,
      requestClose: (reason) => {
        if (reason === 'escape') onEscapeRef.current()
      },
    })
    return () => unregisterOverlay(id)
  }, [enabled, kind, layerRef])
}
