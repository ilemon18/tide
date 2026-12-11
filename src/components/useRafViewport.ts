import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

export type RafViewport = { top: number; height: number }

type ScrollTarget = { current: HTMLElement | null }

/**
 * Scroll offsets for a windowed list, coalesced to one read per frame. The initial layout read keeps the
 * first window sized before paint; callers that jump programmatically call `setTop` so the new slice is
 * rendered in the same commit instead of waiting for the scroll echo.
 */
export function useRafViewport(
  target: ScrollTarget,
  deps: readonly unknown[] = [],
): { viewport: RafViewport; setTop: (top: number) => void } {
  const [viewport, setViewport] = useState<RafViewport>({ top: 0, height: 0 })
  const frame = useRef(0)
  const scheduled = useRef(false)

  const read = useCallback(() => {
    const el = target.current
    if (!el) return
    const top = Math.max(0, el.scrollTop)
    const height = el.clientHeight
    setViewport((current) =>
      current.top === top && current.height === height ? current : { top, height },
    )
  }, [target])

  const setTop = useCallback((top: number) => {
    const next = Math.max(0, top)
    setViewport((current) => (current.top === next ? current : { ...current, top: next }))
  }, [])

  useLayoutEffect(() => {
    read()
  }, [read, ...deps])

  useEffect(() => {
    const el = target.current
    if (!el) return
    const schedule = () => {
      if (scheduled.current) return
      scheduled.current = true
      frame.current = requestAnimationFrame(() => {
        scheduled.current = false
        frame.current = 0
        read()
      })
    }
    el.addEventListener('scroll', schedule, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(el)
    read()
    return () => {
      el.removeEventListener('scroll', schedule)
      observer?.disconnect()
      if (frame.current) {
        cancelAnimationFrame(frame.current)
        frame.current = 0
      }
      scheduled.current = false
    }
  }, [read, ...deps])

  return { viewport, setTop }
}
