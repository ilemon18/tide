import { shortcutLabel } from '../lib/useShortcut'
import { useSettings } from '../store/settings'
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useWorkspace } from '../store/workspace'
import { editorStateKey, useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useShallow } from 'zustand/react/shallow'
import { useFileIndex } from '../store/fileIndex'
import { fuzzyMatch } from '../lib/fuzzy'
import { MAX_RESULTS, quickOpenSearch, type QuickEntry as Entry } from '../lib/quickOpenSearch'
import { buildCommands, type Command } from '../lib/commands'
import { basename, dirname, joinRel } from '../lib/paths'
import { newWindow, openFolderDialog, openWorkspace, removeRoot, revealInExplorer } from '../lib/actions'
import { Icon } from './Icon'
import { FileIcon } from './FileIcon'
import { SymbolGlyph } from './SymbolGlyph'
import { getEditorState } from '../editor/stateCache'
import { resolveLang } from '../editor/languages'
import { outlineFor, flattenOutline, type FlatOutlineSymbol } from '../editor/outline'
import { relativeTime } from '../lib/format'
import { useT } from '../i18n'
import { QuickOverlay } from './overlay/Overlay'

const FavoriteFilesDialog = lazy(() => import('./FavoriteFilesDialog').then(module => ({ default: module.FavoriteFilesDialog })))

export function Overlays() {
  const overlay = useUi((s) => s.overlay)
  if (overlay === 'quickopen') return <QuickOpen />
  if (overlay === 'commands') return <CommandPalette />
  if (overlay === 'projects') return <ProjectsPanel />
  if (overlay === 'favorites') return <Suspense fallback={null}><FavoriteFilesDialog /></Suspense>
  return null
}

function stepIndex(current: number, delta: 1 | -1, length: number): number {
  if (length <= 0) return 0
  return (current + delta + length) % length
}

/** Parse `file:line` or `file:line:col` suffix while keeping pure `:line` goto mode separate. */
function parseFileLocation(raw: string): { fileQuery: string; line: number | null; col: number } {
  const trimmed = raw.trim()
  const match = /^(.+?):(\d{0,6})(?::(\d{0,6}))?$/.exec(trimmed)
  if (!match) return { fileQuery: raw, line: null, col: 1 }
  return {
    fileQuery: match[1],
    line: match[2] ? Math.max(1, Number(match[2])) : null,
    col: match[3] ? Math.max(1, Number(match[3])) : 1,
  }
}

function Shell({
  children,
  onClose,
  label,
}: {
  children: React.ReactNode
  onClose: () => void
  label: string
  width?: number
}) {
  return (
    <QuickOverlay label={label} dismissOnBackdrop onClose={onClose}>
      {children}
    </QuickOverlay>
  )
}

/** Parent portion of a symbol path (`A/B/C` -> `A/B`); empty for root symbols. */
function symbolParent(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut > 0 ? path.slice(0, cut) : ''
}

function QuickOpen() {
  const t = useT()
  const setOverlay = useUi((s) => s.setOverlay)
  const seed = useUi((s) => s.quickOpenSeed)
  const roots = useWorkspace((s) => s.roots)
  const openFile = useTabs((s) => s.openFile)
  const openAt = useTabs((s) => s.openAt)
  const jumpToLine = useTabs((s) => s.jumpToLine)
  const activeGroupId = useTabs((s) => s.activeGroupId)
  const groups = useTabs((s) => s.groups)
  const activeTab = useTabs((s) => s.tabs.find((item) => item.id === s.activeId) ?? null)

  const paths = useFileIndex(useShallow(s => roots.map(({ id }) => s.byRoot[id]?.files)))
  const ensureIndex = useFileIndex((s) => s.ensure)

  const [query, setQuery] = useState(seed)
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  /** `@` switches the same panel to the active file's symbols; `:42` still jumps to a line */
  const symbolMode = query.trimStart().startsWith('@')
  const symbolFilter = symbolMode ? query.trimStart().slice(1).trim() : ''

  /** `:42` or `:42:8` jumps to a line/column of the current file (⌃G is this entry point) */
  const gotoLocation = useMemo(() => {
    if (symbolMode) return null
    const match = /^:\s*(\d{1,6})(?::(\d{1,6}))?$/.exec(query.trim())
    if (!match) return null
    return { line: Number(match[1]), col: match[2] ? Number(match[2]) : 1 }
  }, [query, symbolMode])

  const fileLocation = useMemo(
    () => (symbolMode || gotoLocation !== null ? { fileQuery: query, line: null, col: 1 } : parseFileLocation(query)),
    [query, symbolMode, gotoLocation],
  )

  useEffect(() => {
    if (query.trimStart().startsWith('>')) setOverlay('commands')
  }, [query, setOverlay])

  const fileMode = !symbolMode && !gotoLocation && !query.trimStart().startsWith('>')
  const rootsKey = JSON.stringify(roots.map(({ id, name }) => [id, name]))
  useEffect(() => {
    if (!fileMode) return
    const refresh = () => {
      for (const root of roots) void ensureIndex(root.id)
    }
    refresh()
    // Hiding the window drops indexes even if the overlay stays mounted.
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootsKey, fileMode])

  const indexing = useFileIndex(s => fileMode && roots.some(({ id }) => {
    const cached = s.byRoot[id]
    return !cached || (cached.building && !cached.builtAt)
  }))
  const truncated = useFileIndex(s => fileMode && roots.some(root => s.byRoot[root.id]?.truncated))
  const search = useMemo(() => {
    if (!fileMode || indexing) return null
    return quickOpenSearch(roots.map(({ id, name }, i) => ({ id, name, files: paths[i] })), fileLocation.fileQuery)
    // Tree expansion and unrelated workspace updates must not restart a large scan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootsKey, paths, fileMode, indexing, fileLocation.fileQuery])
  const [finished, setFinished] = useState<{ token: symbol; entries: Entry[] } | null>(null)
  useEffect(() => {
    if (!search?.start) return
    const { token } = search
    return search.start(entries => setFinished({ token, entries }))
  }, [search])
  // Do not let a fast Enter select a result from the preceding query.
  const pending = !!search?.start && search.token !== finished?.token
  const results = search?.immediate ?? (search && !pending ? finished?.entries ?? [] : [])

  const activePath = activeTab ? (activeTab.external ? activeTab.name : activeTab.rel) : ''
  const activeState = useMemo(() => {
    if (!symbolMode || !activeTab || activeTab.kind !== 'file' || activeTab.preview) return null
    return getEditorState(editorStateKey(activeTab.id, activeGroupId, groups))
  }, [symbolMode, activeTab, activeGroupId, groups])

  const outline = useMemo(() => {
    if (!symbolMode || !activeState) return null
    return outlineFor(activeState, resolveLang(activePath)?.key ?? null)
  }, [symbolMode, activeState, activePath])

  const symbolRows = useMemo(() => (outline ? flattenOutline(outline.symbols) : []), [outline])

  const symbolResults = useMemo(() => {
    if (!symbolMode) return []
    if (!symbolFilter) return symbolRows.slice(0, MAX_RESULTS)
    const scored: { row: FlatOutlineSymbol; score: number }[] = []
    for (const row of symbolRows) {
      const hit = fuzzyMatch(symbolFilter, { path: row.path, name: row.symbol.name })
      if (hit) scored.push({ row, score: hit.score })
    }
    scored.sort((a, b) => b.score - a.score || a.row.symbol.line - b.row.symbol.line)
    return scored.slice(0, MAX_RESULTS).map((item) => item.row)
  }, [symbolMode, symbolRows, symbolFilter])

  const symbolEmptyText =
    !activeTab || activeTab.kind !== 'file' || activeTab.preview
      ? t('quickopen.symbolNoFile')
      : outline && !outline.supported
        ? t('quickopen.symbolUnsupported')
        : symbolFilter
          ? t('quickopen.symbolNoResults')
          : t('quickopen.symbolEmpty')

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const close = () => setOverlay(null)
  const choose = (entry: Entry) => {
    close()
    if (fileLocation.line !== null) {
      void openAt(entry.root, entry.path, fileLocation.line, fileLocation.col, undefined, { caret: true })
      return
    }
    void openFile(entry.root, entry.path, { revealInTree: false }).then(() => {
      revealInExplorer(entry.root, entry.path, false, { center: true })
    })
  }
  const goToLine = (line: number, col = 1) => {
    close()
    jumpToLine(line, col)
  }
  const goToSymbol = (row: FlatOutlineSymbol) => {
    close()
    jumpToLine(row.symbol.line, row.symbol.column)
  }

  return (
    <Shell label={t('quickopen.placeholder')} onClose={close}>
      <div className="flex shrink-0 items-center gap-2 px-4">
        <Icon name="search" size={15} className="text-muted" />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            const next = e.target.value
            if (next.trimStart().startsWith('>')) {
              setOverlay('commands')
              return
            }
            setQuery(next)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (symbolMode) {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setIndex((i) => stepIndex(i, 1, symbolResults.length))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setIndex((i) => stepIndex(i, -1, symbolResults.length))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                const hit = symbolResults[index]
                if (hit) goToSymbol(hit)
              }
              return
            }
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setIndex((i) => stepIndex(i, 1, results.length))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((i) => stepIndex(i, -1, results.length))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (gotoLocation !== null) {
                goToLine(gotoLocation.line, gotoLocation.col)
                return
              }
              const hit = results[index]
              if (hit) choose(hit)
            }
          }}
          placeholder={t('quickopen.placeholder')}
          className="h-11 flex-1 bg-transparent text-md outline-none placeholder:text-muted/60"
        />
        {indexing ? (
          <span className="text-xs text-muted">{t('quickopen.indexing')}</span>
        ) : null}
      </div>

      {!symbolMode && truncated ? (
        <div className="border-b border-line px-3 py-1 text-2xs text-warning">
          {t('quickopen.truncated')}
        </div>
      ) : null}

      <div ref={listRef} className="max-h-[52vh] overflow-y-auto py-1">
        {symbolMode ? (
          symbolResults.length === 0 ? (
            <div className="px-3 py-6 text-center text-sm text-muted">{symbolEmptyText}</div>
          ) : (
            symbolResults.map((row, i) => (
              <button
                key={row.symbol.id}
                data-active={i === index}
                onMouseEnter={() => setIndex(i)}
                onClick={() => goToSymbol(row)}
                className={`flex w-full items-center gap-2 py-[5px] pr-3 text-left text-sm ${
                  i === index ? 'picker-current bg-active text-fg' : 'text-fg/90'
                }`}
                style={{ paddingLeft: 12 + row.depth * 10 }}
              >
                <SymbolGlyph kind={row.symbol.kind} />
                <span className="truncate">{row.symbol.name}</span>
                {symbolParent(row.path) ? (
                  <span className="truncate text-xs text-muted">{symbolParent(row.path)}</span>
                ) : null}
                <span className="ml-auto shrink-0 text-2xs tabular-nums text-muted">
                  {row.symbol.line}
                </span>
              </button>
            ))
          )
        ) : gotoLocation !== null ? (
          <button
            data-active="true"
            onClick={() => goToLine(gotoLocation.line, gotoLocation.col)}
            className="flex w-full items-center gap-2 bg-active px-3 py-[5px] text-left text-sm text-fg"
          >
            <Icon name="arrow-down" size={14} className="shrink-0 text-accent" />
            <span className="truncate">{t('quickopen.gotoLine', { line: gotoLocation.line })}</span>
            <span className="ml-auto shrink-0 text-xs text-muted">{t('quickopen.enter')}</span>
          </button>
        ) : results.length === 0 ? (
          <div className="px-3 py-6 text-center text-sm text-muted">
            {indexing ? t('quickopen.building') : pending ? t('quickopen.searching') : t('quickopen.noResults')}
          </div>
        ) : (
          results.map((entry, i) => (
            <button
              key={`${entry.root}:${entry.path}`}
              data-active={i === index}
              onMouseEnter={() => setIndex(i)}
              onClick={() => choose(entry)}
              // Same row language as the search panel: the name keeps the room, the path trails it
              data-tip={joinRel(entry.root, entry.path)}
              className={`flex w-full items-center gap-2 px-3 py-[5px] text-left text-sm ${
                i === index ? 'picker-current bg-active text-fg' : 'text-fg/90'
              }`}
            >
              <FileIcon name={basename(entry.path)} size={15} />
              <span className="min-w-0 shrink truncate">{basename(entry.path)}</span>
              {dirname(entry.path) ? (
                <span className="min-w-0 max-w-[60%] shrink-[999] truncate text-xs text-muted">
                  {dirname(entry.path)}
                </span>
              ) : null}
              {roots.length > 1 ? (
                <span className="ml-auto shrink-0 rounded-full bg-panel-alt px-1.5 text-2xs text-muted">
                  {entry.rootName}
                </span>
              ) : null}
            </button>
          ))
        )}
      </div>
    </Shell>
  )
}

function CommandPalette() {
  const t = useT()
  const setOverlay = useUi((s) => s.setOverlay)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const capturedCommands = useMemo<Command[]>(() => buildCommands(), [])
  const shortcutOverrides = useSettings(state => state.shortcutOverrides)
  const commands = useMemo(() => capturedCommands.map(command => ({ ...command, shortcut: shortcutLabel(command.id) })), [capturedCommands, shortcutOverrides])

  // No result caching: there are few commands, and a cache would have to track locale changes (titles change)
  const q = query.trim()
  const results = !q
    ? commands
    : commands
        .map((c) => {
          const title = t(c.titleKey)
          const group = t(c.groupKey)
          const hit =
            fuzzyMatch(q, { path: `${group} ${title}`, name: title }) ??
            fuzzyMatch(q, { path: c.id, name: c.id })
          return hit ? { command: c, score: hit.score } : null
        })
        .filter((item): item is { command: typeof commands[number]; score: number } => item !== null)
        .sort((a, b) => b.score - a.score)
        .map((item) => item.command)

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const close = () => setOverlay(null)
  const run = (command: Command) => {
    close()
    void command.run()
  }

  return (
    <Shell label={t('commands.placeholder')} onClose={close}>
      <div className="flex shrink-0 items-center gap-2 px-4">
        <Icon name="command" size={15} className="text-muted" />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setIndex((i) => stepIndex(i, 1, results.length))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((i) => stepIndex(i, -1, results.length))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              const cmd = results[index]
              if (cmd) run(cmd)
            }
          }}
          placeholder={t('commands.placeholder')}
          className="h-11 flex-1 bg-transparent text-md outline-none placeholder:text-muted/60"
        />
      </div>

      <div ref={listRef} className="max-h-[56vh] overflow-y-auto py-1">
        {results.map((cmd, i) => (
          <button
            key={cmd.id}
            data-active={i === index}
            onMouseEnter={() => setIndex(i)}
            onClick={() => run(cmd)}
            className={`flex w-full items-center gap-3 px-3 py-[6px] text-left text-sm ${
              i === index ? 'picker-current bg-active text-fg' : 'text-fg/90'
            }`}
          >
            <span className="w-[96px] shrink-0 truncate text-2xs font-medium text-muted">
              {t(cmd.groupKey)}
            </span>
            <span className="truncate">{t(cmd.titleKey)}</span>
            {cmd.shortcut ? (
              <span className="ml-auto shrink-0 text-xs text-muted">{cmd.shortcut}</span>
            ) : null}
          </button>
        ))}
        {results.length === 0 ? (
          <div className="px-3 py-6 text-center text-sm text-muted">{t('commands.noResults')}</div>
        ) : null}
      </div>
    </Shell>
  )
}

/** Dock icon double-click / ⌘⇧O: switch project in this window, or open another window for a different project */
function ProjectsPanel() {
  const t = useT()
  const setOverlay = useUi((s) => s.setOverlay)
  const roots = useWorkspace((s) => s.roots)
  const recent = useWorkspace((s) => s.recent)
  const setActiveRoot = useWorkspace((s) => s.setActiveRoot)
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const openItems = roots.map((r) => ({ id: r.id, name: r.name, path: r.id, open: true }))
  const recentItems = recent
    .filter((r) => !roots.some((root) => root.id === r.path))
    .map((r) => ({ id: r.path, name: r.name, path: r.path, open: false }))
  const items = [...openItems, ...recentItems]

  const close = () => setOverlay(null)

  const choose = (item: { id: string; path: string; open: boolean }) => {
    close()
    if (item.open) useWorkspace.getState().setActiveRoot(item.id)
    else void openWorkspace(item.path)
  }

  useEffect(() => {
    setIndex((i) => (items.length === 0 ? 0 : Math.min(i, items.length - 1)))
  }, [items.length])

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setIndex((i) => stepIndex(i, 1, items.length))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setIndex((i) => stepIndex(i, -1, items.length))
      } else if (e.key === 'Enter') {
        // A focused row action owns Enter, even if the pointer highlights another project.
        if (e.target instanceof HTMLButtonElement && listRef.current?.contains(e.target)) return
        e.preventDefault()
        const item = items[index]
        if (item) choose(item)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, index])

  return (
    <Shell label={t('projects.title')} onClose={close}>
      <div className="flex shrink-0 items-center gap-2 px-4 py-2">
        <Icon name="files" size={15} className="text-muted" />
        <span className="flex-1 text-sm font-medium">{t('projects.title')}</span>
        <button
          onClick={() => {
            close()
            void openFolderDialog()
          }}
          className="flex items-center gap-1 rounded border border-line px-2 py-1 text-xs text-muted hover:bg-hover hover:text-fg"
        >
          <Icon name="folder-plus" size={12} />
          {t('projects.openFolder')}
        </button>
      </div>

      <div ref={listRef} className="max-h-[52vh] overflow-y-auto py-1">
        {items.length === 0 ? (
          <div className="px-3 py-6 text-center text-sm text-muted">{t('projects.empty')}</div>
        ) : null}

        {openItems.length > 0 ? (
          <div className="px-3 pb-1 pt-1.5 text-2xs font-medium text-muted/70">
            {t('projects.opened')}
          </div>
        ) : null}
        {openItems.map((item, i) => (
          <div
            key={item.id}
            data-active={i === index}
            onMouseEnter={() => setIndex(i)}
            onClick={() => choose(item)}
            className={`group flex cursor-pointer items-center gap-2 px-3 py-[6px] text-sm ${
              i === index ? 'picker-current bg-active text-fg' : 'text-fg/90'
            }`}
          >
            <Icon name="folder-open" size={14} className="shrink-0 text-accent" />
            <span className="truncate">{item.name}</span>
            <span className="truncate text-2xs text-muted">{item.path}</span>
            <button
              onClick={(e) => {
                e.stopPropagation()
                void removeRoot(item.id)
              }}
              aria-label={t('projects.closeTip')}
              data-tip={t('projects.closeTip')}
              className="ml-auto pointer-events-none flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-danger opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
            >
              <Icon name="close" size={11} />
            </button>
          </div>
        ))}

        {recentItems.length > 0 ? (
          <div className="px-3 pb-1 pt-2 text-2xs font-medium text-muted/70">
            {t('projects.recent')}
          </div>
        ) : null}
        {recentItems.map((item, i) => {
          const globalIndex = openItems.length + i
          return (
            <div
              key={item.id}
              data-active={globalIndex === index}
              onMouseEnter={() => setIndex(globalIndex)}
              onClick={() => choose(item)}
              className={`group flex cursor-pointer items-center gap-2 px-3 py-[6px] text-sm ${
                globalIndex === index ? 'picker-current bg-active text-fg' : 'text-fg/90'
              }`}
            >
              <FileIcon name={item.name} isDir isOpen={false} size={14} />
              <span className="truncate">{item.name}</span>
              <span className="truncate text-2xs text-muted">{item.path}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  close()
                  void newWindow(item.path)
                }}
                aria-label={t('projects.openInNewWindowTip')}
                data-tip={t('projects.openInNewWindowTip')}
                className="ml-auto pointer-events-none flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
              >
                <Icon name="window" size={12} />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  useWorkspace.getState().removeRecent(item.path)
                }}
                aria-label={t('projects.removeRecentTip')}
                data-tip={t('projects.removeRecentTip')}
                className="pointer-events-none flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-danger opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
              >
                <Icon name="close" size={11} />
              </button>
            </div>
          )
        })}
      </div>
    </Shell>
  )
}

export { relativeTime }
