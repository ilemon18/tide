import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { basename } from '../lib/paths'
import { useFileDragGhost } from '../lib/fileDragState'
import { FileIcon } from './FileIcon'

/**
 * Cursor-following ghost while dragging a file. Portaled to body (the sidebar's overflow:hidden would clip it)
 * with pointer-events:none so `elementFromPoint` always hits the real target pane.
 */
export function FileDragGhost() {
  const name = useFileDragGhost(s => s.ghost?.name)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const move = () => {
      const { ghost } = useFileDragGhost.getState()
      if (ghost) node.style.transform = `translate3d(${ghost.x}px, ${ghost.y}px, 0)`
    }
    move()
    return useFileDragGhost.subscribe(move)
  }, [name])
  if (name === undefined) return null
  return createPortal(
    <div ref={ref} className="tab-drag-ghost" style={{ left: 0, top: 0 }}>
      <FileIcon name={basename(name)} size={14} className="shrink-0" />
      <span className="truncate">{name}</span>
    </div>,
    document.body,
  )
}