import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { setLayoutDragging } from '../lib/layoutBus'

type Props = {
  direction: 'v' | 'h'
  onDrag: (delta: number) => void
  resize?: { label: string; value: number; min?: number; max?: number; reset: () => void }
  onCommit?: () => void
  /** 'block' uses the shell canvas as a rounded-card gutter; the other tones keep in-card resizers. */
  tone?: 'editor' | 'block'
}

/** Minimal splitter: reports incremental deltas and lets the caller clamp; deltas merge per frame so a move doesn't re-render the whole tree. */
export function Splitter({ direction, onDrag, onCommit, tone, resize }: Props) {
  const [dragging, setDragging] = useState(false)
  const last = useRef({ x: 0, y: 0 })
  const pending = useRef(0)
  const frame = useRef(0)
  const active = useRef(false)

  const flush = () => {
    if (!frame.current) return
    cancelAnimationFrame(frame.current)
    frame.current = 0
    const delta = pending.current
    pending.current = 0
    if (delta !== 0) onDrag(delta)
  }

  useEffect(() => {
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current)
      frame.current = 0
      // Release the state even if the component unmounts mid-drag (layout switch / panel close)
      if (active.current) {
        active.current = false
        setLayoutDragging(false)
      }
    }
  }, [])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    last.current = { x: e.clientX, y: e.clientY }
    pending.current = 0
    active.current = true
    setDragging(true)
    setLayoutDragging(true)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!active.current) return
    pending.current += direction === 'v' ? e.clientX - last.current.x : e.clientY - last.current.y
    last.current = { x: e.clientX, y: e.clientY }
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const delta = pending.current
      pending.current = 0
      if (delta !== 0) onDrag(delta)
    })
  }

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!active.current) return
    active.current = false
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } finally {
      flush()
      setDragging(false)
      setLayoutDragging(false)
      onCommit?.()
    }
  }

  return (
    <div
      role={resize ? 'separator' : undefined}
      tabIndex={resize ? 0 : undefined}
      aria-label={resize?.label}
      aria-orientation={resize ? direction === 'v' ? 'vertical' : 'horizontal' : undefined}
      aria-valuenow={resize && Math.round(resize.value)}
      aria-valuemin={resize?.min}
      aria-valuemax={resize?.max}
      onDoubleClick={resize && (() => { resize.reset(); onCommit?.() })}
      onKeyDown={event => {
        if (!resize || event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing || event.keyCode === 229) return
        const keys = direction === 'v' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
        const index = keys.indexOf(event.key)
        if (index < 0) return
        event.preventDefault()
        event.stopPropagation()
        onDrag((index ? 1 : -1) * (event.shiftKey ? 50 : 10))
        onCommit?.()
      }}
      data-dragging={dragging}
      data-tone={tone}
      className={direction === 'v' ? 'splitter-v shrink-0' : 'splitter-h shrink-0'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    />
  )
}