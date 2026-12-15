import { useCallback, useEffect, useRef, type RefObject } from 'react'

/** Keep the overlay visible briefly after the last scroll event, then fade it out. */
const SCROLLBAR_IDLE_MS = 700
const SCROLLBAR_MIN_THUMB = 24
const SCROLLBAR_INSET = 3

/** Vertical scrollbar painted over a scroll pane so the native gutter never changes content width. */
export function OverlayScrollbar({
  scrollerRef,
  contentRef,
}: {
  scrollerRef: RefObject<HTMLElement | null>
  contentRef?: RefObject<HTMLElement | null>
}) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const userScrolling = useRef(false)

  const paint = useCallback(() => {
    const scroller = scrollerRef.current
    const overlay = overlayRef.current
    const thumb = thumbRef.current
    if (!scroller || !overlay || !thumb) return

    const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    const hasY = max > 0
    overlay.dataset.axisY = String(hasY)
    if (!hasY) {
      thumb.style.height = '0px'
      if (hideTimer.current !== null) clearTimeout(hideTimer.current)
      hideTimer.current = null
      overlay.dataset.active = 'false'
      return
    }

    const track = Math.max(0, scroller.clientHeight - SCROLLBAR_INSET * 2)
    const height = Math.min(
      track,
      Math.max(SCROLLBAR_MIN_THUMB, (track * scroller.clientHeight) / scroller.scrollHeight),
    )
    const top = SCROLLBAR_INSET + Math.min(1, Math.max(0, scroller.scrollTop / max)) * (track - height)
    thumb.style.height = `${height}px`
    thumb.style.top = `${top}px`
  }, [scrollerRef])

  const reveal = useCallback(() => {
    const overlay = overlayRef.current
    if (!overlay) return
    paint()
    if (overlay.dataset.axisY !== 'true') {
      overlay.dataset.active = 'false'
      return
    }
    overlay.dataset.active = 'true'
    if (hideTimer.current !== null) clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null
      userScrolling.current = false
      if (overlayRef.current) overlayRef.current.dataset.active = 'false'
    }, SCROLLBAR_IDLE_MS)
  }, [paint])

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    paint()
    const markUserScrolling = () => {
      userScrolling.current = true
      reveal()
    }
    const onScroll = () => {
      paint()
      if (userScrolling.current) reveal()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^(Arrow(Up|Down)|Page(Up|Down)|Home|End)$/.test(event.key)) markUserScrolling()
    }
    scroller.addEventListener('wheel', markUserScrolling, { passive: true })
    scroller.addEventListener('touchstart', markUserScrolling, { passive: true })
    scroller.addEventListener('keydown', onKeyDown)
    scroller.addEventListener('scroll', onScroll, { passive: true })
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => paint())
    observer?.observe(scroller)
    if (contentRef?.current) observer?.observe(contentRef.current)
    return () => {
      scroller.removeEventListener('wheel', markUserScrolling)
      scroller.removeEventListener('touchstart', markUserScrolling)
      scroller.removeEventListener('keydown', onKeyDown)
      scroller.removeEventListener('scroll', onScroll)
      observer?.disconnect()
      if (hideTimer.current !== null) clearTimeout(hideTimer.current)
      hideTimer.current = null
      userScrolling.current = false
    }
  }, [contentRef, paint, reveal, scrollerRef])

  return (
    <div ref={overlayRef} className="overlay-scrollbars" data-active="false" data-axis-y="false" aria-hidden="true">
      <div ref={thumbRef} className="overlay-scrollbar-y" />
    </div>
  )
}
