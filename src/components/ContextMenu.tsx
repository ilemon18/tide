import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Icon, type IconName } from './Icon'
import { createPortal } from 'react-dom'
import { useDismissLayer } from './overlay/useDismissLayer'

export type MenuItem =
  | {
      type?: 'item'
      label: string
      description?: string
      tip?: string
      shortcut?: string
      danger?: boolean
      tone?: 'accent' | 'warning' | 'success' | 'info'
      disabled?: boolean
      /** Checkable item: state is exposed as an aria-pressed toggle. */
      checked?: boolean
      checkOnly?: boolean
      icon?: IconName
      /** Keep the menu mounted after clicking, for checklists that hide several entries in a row. */
      keepOpen?: boolean
      submenu?: MenuItem[]
      onClick?: () => void
      onContextMenu?: (position: { x: number; y: number }) => void
    }
  | { type: 'separator' }

const MENU_ROW_HEIGHT = 28

const menuToneClasses = {
  accent: 'text-accent',
  warning: 'text-warning',
  success: 'text-success',
  info: 'text-blue-600 dark:text-blue-400',
} as const

type Props = {
  x: number
  y: number
  items: MenuItem[]
  onClose: () => void
  /** Long lists (agent models) scroll instead of running off the screen */
  maxHeight?: number
  minWidth?: number
  anchor?: HTMLElement | null
  /** Optional action pinned below the menu items. */
  footer?: ReactNode
  /** Adds a focused search field and filters menu labels. */
  searchLabel?: string
  /** Shared by a parent menu and its flyouts so click-away closes only that menu tree. */
  menuGroup?: string
}

export function ContextMenu({
  x,
  y,
  items,
  onClose,
  maxHeight,
  minWidth,
  anchor,
  footer,
  searchLabel,
  menuGroup,
}: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null)
  const generatedGroup = useId()
  const group = menuGroup ?? generatedGroup
  const [pos, setPos] = useState({ x, y })
  const [topRow, setTopRow] = useState(0)
  const requestedRow = useRef(0)
  const setScrollTop = (top: number) => {
    const next = Math.max(0, Math.floor(top / MENU_ROW_HEIGHT))
    if (next === requestedRow.current) return
    requestedRow.current = next
    setTopRow(next)
  }
  const [activeIndex, setActiveIndex] = useState(-1)
  const [search, setSearch] = useState('')
  const [submenu, setSubmenu] = useState<{ index: number; x: number; y: number } | null>(null)
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([])
  const listRef = useRef<HTMLDivElement>(null)
  const effectiveMaxHeight = maxHeight ?? Math.max(120, window.innerHeight - 16)
  const listMaxHeight = Math.max(0, effectiveMaxHeight - (searchLabel ? 36 : 0))
  const visibleItems = useMemo(() => {
    if (!searchLabel) return items
    const query = search.trim().toLocaleLowerCase()
    return items.filter(
      (item) =>
        item.type !== 'separator' &&
        item.label.toLocaleLowerCase().includes(query),
    )
  }, [items, search, searchLabel])
  const virtual = useMemo(() => Boolean(
    maxHeight &&
      visibleItems.length > 100 &&
      visibleItems.every((item) => item.type !== 'separator' && !item.description),
  ), [maxHeight, visibleItems])
  const first = virtual ? Math.max(0, topRow - 4) : 0
  const last = virtual
    ? Math.min(visibleItems.length, topRow + Math.ceil(listMaxHeight / MENU_ROW_HEIGHT) + 5)
    : visibleItems.length

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    setPos({
      x: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
    })
  }, [x, y, visibleItems, maxHeight, minWidth])

  useLayoutEffect(() => {
    if (!searchLabel || activeIndex < 0) return
    const list = listRef.current
    if (!list) return
    if (virtual) {
      const top = activeIndex * MENU_ROW_HEIGHT
      if (top < list.scrollTop) list.scrollTop = top
      else if (top + MENU_ROW_HEIGHT > list.scrollTop + list.clientHeight)
        list.scrollTop = top + MENU_ROW_HEIGHT - list.clientHeight
      setScrollTop(list.scrollTop)
    } else rowRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex, searchLabel, virtual])

  const openSubmenu = (index: number, row = rowRefs.current[index]) => {
    const item = visibleItems[index]
    if (!item || item.type === 'separator' || !item.submenu?.length || !row) return
    const rect = row.getBoundingClientRect()
    setSubmenu({ index, x: rect.right - 2, y: rect.top })
  }

  useDismissLayer({ kind: 'menu', layerRef: ref, onEscape: onClose })

  useEffect(() => () => {
    const active = document.activeElement
    const focusWasInside = active === null || active === document.body || Boolean(ref.current?.contains(active))
    if (focusWasInside && previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const enabledIndices = () => {
      const list: number[] = []
      for (let idx = 0; idx < visibleItems.length; idx++) {
        const entry = visibleItems[idx]
        if (entry && entry.type !== 'separator' && !entry.disabled) list.push(idx)
      }
      return list
    }
    const onDown = (e: MouseEvent) => {
      const target = e.target
      const clickedMenu = target instanceof Element ? target.closest<HTMLElement>('[data-context-menu-group]') : null
      if (clickedMenu?.dataset.contextMenuGroup === group) return
      if (!ref.current?.contains(target as Node) && !anchor?.contains(target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      // Parent and submenu menus share the document listener. While a submenu is open, let it
      // handle navigation and activation so one key press cannot trigger an item in both menus.
      if (submenu && e.key !== 'Escape' && e.key !== 'ArrowLeft') return
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        if (searchLabel && e.target instanceof HTMLInputElement && (e.key === 'Home' || e.key === 'End')) return
        const enabled = enabledIndices()
        if (enabled.length === 0) return
        e.preventDefault()
        e.stopPropagation()
        setActiveIndex((prev) => {
          const posIdx = enabled.indexOf(prev)
          if (e.key === 'Home') return enabled[0]!
          if (e.key === 'End') return enabled[enabled.length - 1]!
          if (e.key === 'ArrowDown') {
            return enabled[posIdx < 0 ? 0 : (posIdx + 1) % enabled.length]!
          }
          return enabled[posIdx < 0 ? enabled.length - 1 : (posIdx - 1 + enabled.length) % enabled.length]!
        })
        return
      }
      if (e.key === 'ArrowRight' && activeIndex >= 0) {
        const item = visibleItems[activeIndex]
        if (item && item.type !== 'separator' && item.submenu?.length) {
          e.preventDefault()
          e.stopPropagation()
          openSubmenu(activeIndex)
        }
        return
      }
      if (e.key === 'ArrowLeft' && submenu) {
        e.preventDefault()
        e.stopPropagation()
        setSubmenu(null)
        return
      }
      if (e.key === 'Enter') {
        const target = activeIndex >= 0 ? activeIndex :
          searchLabel && search.trim() && e.target instanceof HTMLInputElement ? enabledIndices()[0] : undefined
        if (target === undefined) return
        const item = visibleItems[target]
        if (item && item.type !== 'separator' && !item.disabled) {
          e.preventDefault()
          e.stopPropagation()
          if (item.submenu?.length) openSubmenu(target)
          else {
            if (!item.keepOpen) onClose()
            item.onClick?.()
          }
        }
      }
    }
    // Dialog content stops bubbling; dismiss before its handlers so outside clicks still work.
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [onClose, anchor, visibleItems, activeIndex, submenu, group, searchLabel, search])

  const parentItem = submenu ? visibleItems[submenu.index] : undefined
  const submenuItems = parentItem && parentItem.type !== 'separator' ? parentItem.submenu ?? [] : []

  return createPortal(
    <div
      ref={ref}
      className="overlay-popover-surface fixed z-[var(--z-menu)] min-w-[190px] max-w-[calc(100vw-16px)] py-1"
      role="menu"
      data-context-menu
      data-context-menu-group={group}
      style={{
        left: pos.x,
        top: pos.y,
        minWidth,
        maxHeight: effectiveMaxHeight,
        height: searchLabel ? maxHeight : undefined,
        overflowY: footer || searchLabel ? 'hidden' : 'auto',
        display: footer || searchLabel ? 'flex' : undefined,
        flexDirection: footer || searchLabel ? 'column' : undefined,
      }}
      onContextMenu={(e) => {
        if (!(e.target instanceof Element && e.target.closest('input,textarea'))) e.preventDefault()
      }}
      onMouseDown={event => event.stopPropagation()}
      onScroll={(event) => {
        if (virtual && !footer && !searchLabel) setScrollTop(event.currentTarget.scrollTop)
      }}
    >
      {searchLabel ? (
        <div className="shrink-0 px-2 pb-1">
          <input
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            aria-label={searchLabel}
            placeholder={searchLabel}
            spellCheck={false}
            value={search}
            className="ui-field h-7 text-xs"
            onChange={(event) => {
              setSearch(event.target.value)
              setActiveIndex(-1)
              setScrollTop(0)
              if (listRef.current) listRef.current.scrollTop = 0
            }}
          />
        </div>
      ) : null}
      <div
        ref={listRef}
        className={footer || searchLabel ? 'min-h-0 flex-1 overflow-y-auto' : undefined}
        style={searchLabel ? { maxHeight: listMaxHeight } : undefined}
        onScroll={(event) => {
          if (virtual && (footer || searchLabel)) setScrollTop(event.currentTarget.scrollTop)
        }}
      >
      <div style={virtual ? { height: visibleItems.length * MENU_ROW_HEIGHT, position: 'relative' } : undefined}><div style={virtual ? { position: 'absolute', top: first * MENU_ROW_HEIGHT, left: 0, right: 0 } : undefined}>
      {visibleItems.slice(first, last).map((item, local) => {
        const i = first + local
        if (item.type === 'separator') {
          return <div key={`sep-${i}`} className="mx-2 my-1 h-px bg-line-soft" />
        }
        const checked = Boolean(item.checked && !item.checkOnly)
        const highlighted = i === activeIndex && !item.disabled
        const textTone = item.danger ? 'text-danger' : item.tone ? menuToneClasses[item.tone] : 'text-fg'
        return (
          <button
            type="button"
            key={`${item.label}-${i}`}
            ref={element => { rowRefs.current[i] = element }}
            disabled={item.disabled}
            data-tip={item.tip}
            aria-haspopup={item.submenu?.length ? 'menu' : undefined}
            aria-expanded={item.submenu?.length ? submenu?.index === i : undefined}
            onMouseEnter={event => {
              if (!item.disabled) {
                setActiveIndex(i)
                if (item.submenu?.length) openSubmenu(i, event.currentTarget)
                else setSubmenu(null)
              }
            }}
            onClick={event => {
              if (item.disabled) return
              if (item.submenu?.length) {
                openSubmenu(i, event.currentTarget)
                return
              }
              if (!item.keepOpen) onClose()
              item.onClick?.()
            }}
            aria-pressed={item.checked}
            data-selected={(checked && !item.danger) || undefined}
            data-highlighted={highlighted || undefined}
            onContextMenu={event => { event.preventDefault(); event.stopPropagation(); item.onContextMenu?.({ x: event.clientX, y: event.clientY }) }}
            className={`ui-menu-item mx-1 ${item.description ? 'min-h-7 py-1.5' : 'h-7'} w-[calc(100%_-_8px)] justify-between gap-6 px-2 text-sm ${
              item.disabled
                ? checked && item.danger ? 'cursor-not-allowed bg-danger/10 text-danger' : 'cursor-not-allowed text-muted opacity-40'
                : checked ? item.danger ? 'bg-danger/10 text-danger' : textTone
                : `${highlighted ? 'bg-hover' : 'hover:bg-hover'} ${textTone}`
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">{item.icon ? <Icon name={item.icon} size={14} className="shrink-0" /> : null}<span className="min-w-0"><span className="block truncate">{item.label}</span>{item.description ? <span className="block whitespace-normal text-xs text-muted">{item.description}</span> : null}</span></span>
            {item.checked !== undefined ? (
              <span className={`flex h-3 w-3 shrink-0 items-center justify-center ${item.danger ? 'text-danger' : item.tone ? menuToneClasses[item.tone] : 'text-accent'}`}>
                {item.checked ? <Icon name="check" size={11} /> : null}
              </span>
            ) : item.shortcut ? (
              <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-subtle">{item.shortcut}</span>
            ) : item.submenu?.length ? (
              <span className="shrink-0 text-sm text-muted" aria-hidden="true">›</span>
            ) : null}
          </button>
        )
      })}
      </div></div>
      </div>
      {footer ? <div className="mx-2 shrink-0 py-1.5">{footer}</div> : null}
      {submenu ? (
        <ContextMenu
          x={submenu.x}
          y={submenu.y}
          items={submenuItems}
          onClose={() => setSubmenu(null)}
          menuGroup={group}
        />
      ) : null}
    </div>, document.body
  )
}
