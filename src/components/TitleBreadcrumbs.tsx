import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { fitTrailingItems } from '../lib/breadcrumbLayout'
import { useCursorSymbol, type CursorSymbolNode } from '../store/cursorSymbol'
import { useTabs } from '../store/tabs'
import { SymbolGlyph } from './SymbolGlyph'

export type TitleBreadcrumb = {
  label: string
  rel: string
  isDir: boolean
}

export type BreadcrumbMenuState = {
  root: string
  rel: string
  x: number
  y: number
}

type RevealOptions = { center?: boolean; upper?: boolean }

type TrailItem =
  | { key: string; kind: 'path'; crumb: TitleBreadcrumb; file: boolean }
  | { key: string; kind: 'symbol'; symbol: CursorSymbolNode }

type Metrics = {
  widths: number[]
  overflowWidth: number
  available: number
}

const EMPTY_METRICS: Metrics = { widths: [], overflowWidth: 0, available: 0 }

function sameMetrics(a: Metrics, b: Metrics): boolean {
  if (Math.abs(a.available - b.available) >= 0.5) return false
  if (Math.abs(a.overflowWidth - b.overflowWidth) >= 0.5) return false
  if (a.widths.length !== b.widths.length) return false
  for (let i = 0; i < a.widths.length; i += 1) {
    if (Math.abs(a.widths[i] - b.widths[i]) >= 0.5) return false
  }
  return true
}

function frameClass(item: TrailItem): string {
  return item.kind === 'path' && item.file
    ? 'flex min-w-0 shrink items-center gap-1.5 pr-1.5'
    : 'flex shrink-0 items-center gap-1.5 pr-1.5'
}

function pathButtonClass(file: boolean): string {
  return file
    ? 'min-w-[96px] max-w-full truncate rounded-[var(--r-row)] px-1 text-sm font-medium text-fg transition-colors duration-fast hover:bg-hover hover:text-fg aria-expanded:bg-row-selected aria-expanded:text-fg'
    : 'min-w-[48px] truncate rounded-[var(--r-row)] px-1 text-sm text-muted transition-colors duration-fast hover:bg-hover hover:text-fg aria-expanded:bg-row-selected aria-expanded:text-fg'
}

function symbolButtonClass(): string {
  return 'flex min-w-[40px] max-w-[180px] items-center gap-1 rounded-[var(--r-row)] px-1 text-sm text-muted transition-colors duration-fast hover:bg-hover hover:text-fg aria-expanded:bg-row-selected aria-expanded:text-fg'
}

const separator = <span className="text-xs text-muted/50">›</span>

/**
 * One adaptive trail for the active file path and the symbols enclosing the focused caret. It keeps
 * the file name and the innermost symbols when space shrinks; the middle folds into one overflow marker.
 */
export function TitleBreadcrumbs({
  crumbs,
  root,
  menu,
  onOpenMenu,
  onReveal,
}: {
  crumbs: TitleBreadcrumb[]
  root: string
  menu: BreadcrumbMenuState | null
  onOpenMenu: (menu: BreadcrumbMenuState | null) => void
  onReveal: (root: string, rel: string, isDir: boolean, options?: RevealOptions) => void
}) {
  const t = useT()
  const activeId = useTabs((state) => state.activeId)
  const activeGroupId = useTabs((state) => state.activeGroupId)
  const cursorSymbol = useCursorSymbol((state) => state.byGroup[activeGroupId])
  const active = useTabs((state) => state.tabs.find((tab) => tab.id === state.activeId))
  const containerRef = useRef<HTMLDivElement>(null)
  const hiddenRef = useRef<HTMLDivElement>(null)
  const [metrics, setMetrics] = useState<Metrics>(EMPTY_METRICS)

  const symbols = useMemo(() => {
    if (
      !cursorSymbol ||
      cursorSymbol.path.length === 0 ||
      cursorSymbol.tabId !== activeId ||
      !active ||
      (active.kind !== 'file' && active.kind !== 'untitled') ||
      active.external ||
      active.preview ||
      active.tier === 'preview'
    ) {
      return []
    }
    return cursorSymbol.path
  }, [cursorSymbol, activeId, active])

  const items = useMemo<TrailItem[]>(() => {
    const pathItems: TrailItem[] = crumbs.map((crumb, index) => ({
      key: `path:${crumb.rel}`,
      kind: 'path',
      crumb,
      file: index === crumbs.length - 1,
    }))
    const symbolItems: TrailItem[] = symbols.map((symbol) => ({
      key: `symbol:${symbol.id}`,
      kind: 'symbol',
      symbol,
    }))
    return [...pathItems, ...symbolItems]
  }, [crumbs, symbols])

  const signature = useMemo(
    () =>
      items
        .map((item) =>
          item.kind === 'path'
            ? `p:${item.crumb.rel}:${item.crumb.label}:${item.file}`
            : `s:${item.symbol.id}:${item.symbol.name}:${item.symbol.kind}`,
        )
        .join('\u0000'),
    [items],
  )

  useLayoutEffect(() => {
    const container = containerRef.current
    const hidden = hiddenRef.current
    if (!container || !hidden) return
    let disposed = false
    const measure = () => {
      if (disposed) return
      const measured = Array.from(
        hidden.querySelectorAll<HTMLElement>('[data-breadcrumb-measure-item]'),
      ).map((node) => node.getBoundingClientRect().width)
      const overflow = hidden.querySelector<HTMLElement>('[data-breadcrumb-measure-overflow]')
      // Every measured frame includes a separator and gap, but the first visible frame omits both.
      const frame = overflow?.getBoundingClientRect()
      const marker = overflow?.lastElementChild?.getBoundingClientRect()
      const leadingWidth = frame && marker ? marker.left - frame.left : 0
      const next: Metrics = {
        widths: measured,
        overflowWidth: frame?.width ?? 0,
        available: container.clientWidth + leadingWidth,
      }
      setMetrics((previous) => (sameMetrics(previous, next) ? previous : next))
    }
    measure()
    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(container)
      observer.observe(hidden)
    }
    window.addEventListener('resize', measure)
    void document.fonts?.ready.then(() => {
      if (!disposed) measure()
    })
    return () => {
      disposed = true
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [signature])

  // With a file path the file name is the anchor; an untitled buffer without a path pins the innermost
  // symbol instead and never keeps an outer symbol as a prefix.
  const pinned = crumbs.length > 0 ? crumbs.length - 1 : Math.max(0, items.length - 1)
  const firstIndex = crumbs.length > 0 ? 0 : Math.max(0, items.length - 1)
  const widths = metrics.widths.length === items.length ? metrics.widths : items.map(() => 0)
  const fit = useMemo(
    () =>
      fitTrailingItems({
        widths,
        available: metrics.available,
        overflowWidth: metrics.overflowWidth,
        firstIndex,
        pinned,
      }),
    [widths, metrics.available, metrics.overflowWidth, firstIndex, pinned],
  )

  const visible = useMemo(() => {
    const set = new Set<number>()
    if (!fit.showOverflow) {
      for (let i = 0; i < items.length; i += 1) set.add(i)
    } else {
      if (fit.prefix) set.add(0)
      if (fit.start > pinned) set.add(pinned)
      for (let i = fit.start; i < items.length; i += 1) set.add(i)
    }
    return set
  }, [fit, items.length, pinned])

  const hiddenIndices = useMemo(
    () => items.map((_, index) => index).filter((index) => !visible.has(index)),
    [items, visible],
  )
  const hiddenDirs = hiddenIndices.filter(
    (index) => items[index]?.kind === 'path' && index < pinned,
  )
  const hiddenSymbols = hiddenIndices.filter((index) => items[index]?.kind === 'symbol')

  useEffect(() => {
    if (!menu) return
    const index = crumbs.findIndex((crumb) => crumb.rel === menu.rel)
    if (index < 0 || !visible.has(index)) onOpenMenu(null)
  }, [menu, crumbs, visible, onOpenMenu])

  if (items.length === 0) return null

  const pinSeparately = fit.showOverflow && fit.start > pinned
  const hiddenPath = hiddenDirs
    .map((index) => (items[index] as Extract<TrailItem, { kind: 'path' }>).crumb.label)
    .join(' › ')
  const hiddenSymbolPath = hiddenSymbols
    .map((index) => (items[index] as Extract<TrailItem, { kind: 'symbol' }>).symbol.name)
    .join(' › ')
  const showHiddenPathLabel = t('titlebar.showHiddenPath', { path: hiddenPath })
  const hiddenSymbolsLabel = t('titlebar.hiddenSymbols', { path: hiddenSymbolPath })

  const openMenu = (crumb: TitleBreadcrumb, event: React.MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setMenuFor(crumb, rect)
  }

  function setMenuFor(crumb: TitleBreadcrumb, rect: DOMRect) {
    onOpenMenu(
      menu?.rel === crumb.rel
        ? null
        : { root, rel: crumb.rel, x: rect.left, y: rect.bottom + 6 },
    )
  }

  const rendered: React.ReactNode[] = []
  const renderItem = (item: TrailItem) => {
    if (item.kind === 'path') {
      return (
        <span key={item.key} className={frameClass(item)}>
          {rendered.length > 0 && separator}
          <button
            type="button"
            data-breadcrumb-trigger
            aria-haspopup="tree"
            aria-expanded={menu?.rel === item.crumb.rel}
            title={item.crumb.label}
            onClick={(event) => openMenu(item.crumb, event)}
            className={pathButtonClass(item.file)}
          >
            {item.crumb.label}
          </button>
        </span>
      )
    }
    return (
      <span key={item.key} className={frameClass(item)}>
        {rendered.length > 0 && separator}
        <button
          type="button"
          aria-label={t('titlebar.goToSymbol', { name: item.symbol.name })}
          title={item.symbol.name}
          onClick={() => useTabs.getState().jumpToLine(item.symbol.line, item.symbol.column)}
          className={symbolButtonClass()}
        >
          <SymbolGlyph kind={item.symbol.kind} size={12} />
          <span className="min-w-0 truncate">{item.symbol.name}</span>
        </button>
      </span>
    )
  }

  const renderOverflow = () => {
    if (hiddenDirs.length > 0) {
      return (
        <span key="overflow" className="flex shrink-0 items-center gap-1.5 pr-1.5">
          {rendered.length > 0 && separator}
          <button
            type="button"
            data-breadcrumb-overflow
            aria-label={showHiddenPathLabel}
            title={showHiddenPathLabel}
            onClick={() => {
              const first = hiddenDirs[0]
              if (first === undefined) return
              const item = items[first]
              if (item?.kind !== 'path') return
              onOpenMenu(null)
              onReveal(root, item.crumb.rel, true, { center: true })
            }}
            className="flex h-5 min-w-[24px] shrink-0 items-center justify-center rounded-[var(--r-row)] px-1 text-sm text-muted transition-colors duration-fast hover:bg-hover hover:text-fg aria-expanded:bg-row-selected aria-expanded:text-fg"
          >
            …
          </button>
        </span>
      )
    }
    return (
      <span key="overflow" className="flex shrink-0 items-center gap-1.5 pr-1.5">
        {rendered.length > 0 && separator}
        <span
          data-breadcrumb-overflow
          role="img"
          aria-label={hiddenSymbolsLabel}
          title={hiddenSymbolsLabel}
          className="flex h-5 min-w-[24px] shrink-0 items-center justify-center px-1 text-sm text-muted/70"
        >
          …
        </span>
      </span>
    )
  }

  if (!fit.showOverflow) {
    items.forEach((item) => rendered.push(renderItem(item)))
  } else {
    if (fit.prefix) rendered.push(renderItem(items[0]))
    if (pinSeparately) rendered.push(renderItem(items[pinned]))
    rendered.push(renderOverflow())
    for (let index = fit.start; index < items.length; index += 1) {
      rendered.push(renderItem(items[index]))
    }
  }

  return (
    <div
      ref={containerRef}
      data-breadcrumb-trail
      data-testid="title-breadcrumbs"
      className="relative flex min-w-0 flex-1 items-center overflow-hidden"
    >
      {rendered}
      <div
        ref={hiddenRef}
        aria-hidden="true"
        className="invisible pointer-events-none absolute left-0 top-0 flex w-max items-center whitespace-nowrap"
      >
        {items.map((item) => (
          <span
            key={item.key}
            data-breadcrumb-measure-item
            data-measure-text={item.kind === 'path' ? item.crumb.label : item.symbol.name}
            className={frameClass(item)}
          >
            {separator}
            {item.kind === 'path' ? (
              <span className={pathButtonClass(item.file)}>{item.crumb.label}</span>
            ) : (
              <span className={symbolButtonClass()}>
                <SymbolGlyph kind={item.symbol.kind} size={12} />
                <span className="min-w-0 truncate">{item.symbol.name}</span>
              </span>
            )}
          </span>
        ))}
        <span data-breadcrumb-measure-overflow data-measure-text="…" className="flex shrink-0 items-center gap-1.5 pr-1.5">
          {separator}
          <span className="flex h-5 min-w-[24px] shrink-0 items-center justify-center px-1 text-sm">
            …
          </span>
        </span>
      </div>
    </div>
  )
}
