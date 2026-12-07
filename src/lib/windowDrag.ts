import { useEffect, type RefObject } from 'react'
import { getCurrentWindow, LogicalPosition } from '@tauri-apps/api/window'

/** Tauri starts native drags through an async IPC hop, so AppKit can latch onto a stale grab
    point and the window jumps. macOS moves the frame from pointer deltas instead.
    Drag-to-tile is the accepted casualty; Windows and Linux keep the native drag region. */

export const WINDOW_DRAG_THRESHOLD = 2

const IGNORE_SELECTOR = [
  'button',
  'a',
  'input',
  'textarea',
  'select',
  'label',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="option"]',
  '[data-window-drag-ignore]',
].join(',')

/** Controls, links and editing surfaces keep receiving normal pointer input. */
export function canStartWindowDrag(target: EventTarget | null): boolean {
  return !(target instanceof Element) || !target.closest(IGNORE_SELECTOR)
}

export function exceedsWindowDragThreshold(startX: number, startY: number, x: number, y: number): boolean {
  return Math.abs(x - startX) >= WINDOW_DRAG_THRESHOLD || Math.abs(y - startY) >= WINDOW_DRAG_THRESHOLD
}

/** Window position after the pointer moved from the grab point, both in logical screen pixels. */
export function windowDragPosition(
  originX: number,
  originY: number,
  startX: number,
  startY: number,
  x: number,
  y: number,
): { x: number; y: number } {
  return { x: originX + x - startX, y: originY + y - startY }
}

interface DragSession {
  pointerId: number
  startX: number
  startY: number
  latestX: number
  latestY: number
  origin: { x: number; y: number } | null
  moved: boolean
  frame: number | null
}

function hasTauriWindow(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export function useWindowDrag(barRef: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const bar = barRef.current
    if (!enabled || !bar || !hasTauriWindow()) return
    const win = getCurrentWindow()
    let session: DragSession | null = null
    let disposed = false
    let unlistenScale: (() => void) | null = null

    const apply = () => {
      if (!session) return
      session.frame = null
      if (!session.origin) return
      const next = windowDragPosition(
        session.origin.x,
        session.origin.y,
        session.startX,
        session.startY,
        session.latestX,
        session.latestY,
      )
      void win.setPosition(new LogicalPosition(next.x, next.y)).catch(() => {})
    }

    const schedule = () => {
      if (!session || session.frame !== null) return
      if (typeof requestAnimationFrame !== 'function') {
        apply()
        return
      }
      session.frame = requestAnimationFrame(apply)
    }

    const stop = () => {
      if (!session) return
      if (session.frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(session.frame)
      try {
        if (bar.hasPointerCapture(session.pointerId)) bar.releasePointerCapture(session.pointerId)
      } catch {
        // Capture is best-effort; the browser may already have released it.
      }
      session = null
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || session || !canStartWindowDrag(event.target)) return
      const current: DragSession = {
        pointerId: event.pointerId,
        startX: event.screenX,
        startY: event.screenY,
        latestX: event.screenX,
        latestY: event.screenY,
        origin: null,
        moved: false,
        frame: null,
      }
      session = current
      try {
        bar.setPointerCapture(event.pointerId)
      } catch {
        // Pointer capture is an enhancement, not a requirement for the drag math.
      }
      void Promise.all([win.outerPosition(), win.scaleFactor()])
        .then(([position, scale]) => {
          if (disposed || session !== current) return
          current.origin = position.toLogical(scale)
          schedule()
        })
        .catch(() => {})
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!session || event.pointerId !== session.pointerId) return
      if ((event.buttons & 1) === 0) {
        stop()
        return
      }
      session.latestX = event.screenX
      session.latestY = event.screenY
      if (!session.moved && exceedsWindowDragThreshold(session.startX, session.startY, event.screenX, event.screenY)) {
        session.moved = true
      }
      if (session.moved) schedule()
    }

    const onPointerEnd = (event: PointerEvent) => {
      if (!session || event.pointerId !== session.pointerId) return
      stop()
    }

    const onDoubleClick = (event: MouseEvent) => {
      if (!canStartWindowDrag(event.target)) return
      void win.toggleMaximize().catch(() => {})
    }

    bar.addEventListener('pointerdown', onPointerDown)
    bar.addEventListener('pointermove', onPointerMove)
    bar.addEventListener('pointerup', onPointerEnd)
    bar.addEventListener('pointercancel', onPointerEnd)
    bar.addEventListener('dblclick', onDoubleClick)

    // Crossing a mixed-DPI boundary changes the logical scale; re-anchor so the frame keeps
    // following the pointer instead of drifting by the old monitor's factor.
    void win
      .onScaleChanged(() => {
        const current = session
        if (!current || !current.moved) return
        void Promise.all([win.outerPosition(), win.scaleFactor()])
          .then(([position, scale]) => {
            if (disposed || session !== current) return
            current.origin = position.toLogical(scale)
            current.startX = current.latestX
            current.startY = current.latestY
          })
          .catch(() => {})
      })
      .then((unlisten) => {
        if (disposed) unlisten()
        else unlistenScale = unlisten
      })
      .catch(() => {})

    return () => {
      disposed = true
      stop()
      unlistenScale?.()
      bar.removeEventListener('pointerdown', onPointerDown)
      bar.removeEventListener('pointermove', onPointerMove)
      bar.removeEventListener('pointerup', onPointerEnd)
      bar.removeEventListener('pointercancel', onPointerEnd)
      bar.removeEventListener('dblclick', onDoubleClick)
    }
  }, [barRef, enabled])
}
