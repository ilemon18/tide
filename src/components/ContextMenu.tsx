import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon, type IconName } from './Icon'
import { createPortal } from 'react-dom'

export type MenuItem =
  | {
      type?: 'item'
      label: string
      description?: string
      shortcut?: string
      danger?: boolean
      disabled?: boolean
      /** Checkable item: state is exposed as an aria-pressed toggle. */
      checked?: boolean
      checkOnly?: boolean
      icon?: IconName
      /** Keep the menu mounted after clicking, for checklists that hide several entries in a row. */
      keepOpen?: boolean
      onClick: () => void
      onContextMenu?: (position: { x: number; y: number }) => void
    }
  | { type: 'separator' }

type Props = {
  x: number
  y: number
  items: MenuItem[]
  onClose: () => void
  /** Long lists (agent models) scroll instead of running off the screen */
  maxHeight?: number
  minWidth?: number
  anchor?: HTMLElement | null
}

export function ContextMenu({ x, y, items, onClose, maxHeight, minWidth, anchor }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const [scrollTop, setScrollTop] = useState(0)
  const virtual = Boolean(maxHeight && items.length > 100 && items.every(item => item.type !== 'separator' && !item.description))
  const first = virtual ? Math.max(0, Math.floor(scrollTop / 24) - 4) : 0
  const last = virtual ? Math.min(items.length, Math.ceil((scrollTop + (maxHeight ?? 300)) / 24) + 4) : items.length

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    setPos({
      x: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
    })
  }, [x, y, items, maxHeight, minWidth])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Menus are a layer above the editor and agent. Escape dismisses the menu only; letting the
      // same key reach the focused chat would also cancel a running turn.
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    // Dialog content stops bubbling; dismiss before its handlers so outside clicks still work.
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [onClose, anchor])

  return createPortal(
    <div
      ref={ref}
      className="fixed z-[80] min-w-[190px] max-w-[calc(100vw-16px)] rounded-popup border border-line-soft bg-panel py-1 shadow-popup"
      role="menu"
      data-context-menu
      style={{ left: pos.x, top: pos.y, minWidth, maxHeight, overflowY: maxHeight ? 'auto' : undefined }}
      onContextMenu={(e) => e.preventDefault()}
      onMouseDown={event => event.stopPropagation()}
      onScroll={event => { if (virtual) setScrollTop(event.currentTarget.scrollTop) }}
    >
      <div style={virtual ? { height: items.length * 24, position: 'relative' } : undefined}><div style={virtual ? { position: 'absolute', top: first * 24, left: 0, right: 0 } : undefined}>
      {items.slice(first, last).map((item, local) => {
        const i = first + local
        if (item.type === 'separator') {
          return <div key={`sep-${i}`} className="mx-2 my-1 h-px bg-line-soft" />
        }
        const highlighted = Boolean(item.checked && !item.checkOnly)
        return (
          <button
            key={`${item.label}-${i}`}
            disabled={item.disabled}
            onClick={() => {
              if (item.disabled) return
              if (!item.keepOpen) onClose()
              item.onClick()
            }}
            aria-pressed={item.checked}
            onContextMenu={event => { event.preventDefault(); event.stopPropagation(); item.onContextMenu?.({ x: event.clientX, y: event.clientY }) }}
            className={`mx-1 flex ${item.description ? 'min-h-6 py-1.5' : 'h-6'} w-[calc(100%_-_8px)] items-center justify-between gap-6 rounded-[var(--r-row)] px-2 text-left text-sm transition-colors duration-fast ${
              item.disabled
                ? highlighted ? item.danger ? 'cursor-default bg-danger/10 text-danger' : 'cursor-default bg-accent text-accent-fg' : 'cursor-not-allowed text-muted/50'
                : `hover:bg-hover ${highlighted ? item.danger ? 'bg-danger/10 text-danger' : 'bg-accent text-accent-fg' : item.danger ? 'text-danger' : 'text-fg'}`
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">{item.icon ? <Icon name={item.icon} size={14} className="shrink-0" /> : null}<span className="min-w-0"><span className="block truncate">{item.label}</span>{item.description ? <span className={`block whitespace-normal text-xs ${highlighted && !item.danger ? 'text-accent-fg/80' : 'text-muted'}`}>{item.description}</span> : null}</span></span>
            {item.checked !== undefined ? (
              <span className={`flex h-3 w-3 shrink-0 items-center justify-center ${item.danger ? 'text-danger' : highlighted ? 'text-accent-fg' : 'text-accent'}`}>
                {item.checked ? <Icon name="check" size={11} /> : null}
              </span>
            ) : item.shortcut ? (
              <span className="shrink-0 text-xs text-muted/70">{item.shortcut}</span>
            ) : null}
          </button>
        )
      })}
      </div></div>
    </div>, document.activeElement?.closest('[role="dialog"][aria-modal="true"]') ?? document.body
  )
}
