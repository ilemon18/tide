import { useEverywhereResults, type Scope, type Result } from './useEverywhereResults'
import { shortcutLabel } from '../lib/useShortcut'
import { useSettings } from '../store/settings'
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useWorkspace } from '../store/workspace'
import { editorStateKey, fileTabId, useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useShallow } from 'zustand/react/shallow'
import { useFileIndex } from '../store/fileIndex'
import { fuzzyMatch, prepareFuzzyScore } from '../lib/fuzzy'
import { compactParents, MAX_RESULTS, quickOpenDefaults, quickOpenSearch, quickOpenSources, type QuickEntry as Entry } from '../lib/quickOpenSearch'
import { buildCommands, type Command } from '../lib/commands'
import { basename, dirname, joinRel } from '../lib/paths'
import { newWindow, openFolderDialog, openWorkspace, removeRoot, revealInExplorer } from '../lib/actions'
import { Icon } from './Icon'
import { StatusIcon } from './StatusIcon'
import { CopyButton } from './CopyButton'
import { FileIcon } from './FileIcon'
import { SymbolGlyph } from './SymbolGlyph'
import { getEditorState } from '../editor/stateCache'
import { resolveLang } from '../editor/languages'
import { outlineFor, flattenOutline, type FlatOutlineSymbol } from '../editor/outline'
import { relativeTime } from '../lib/format'
import { useT } from '../i18n'
import { QuickOverlay } from './overlay/Overlay'

const FavoriteFilesDialog = lazy(() => import('./FavoriteFilesDialog').then(module => ({ default: module.FavoriteFilesDialog })))

const TimelineDialog = lazy(() => import('./TimelineDialog'))
const AgentWorkspaceDialog = lazy(() => import('./AgentWorkspaceDialog'))
const TerminalTools = lazy(() => import('./TerminalTools'))

function ProjectToolDialog() {
  const tool = useUi(s => s.projectTool)
  const authorized = useWorkspace(s => s.roots.some(r => r.id === tool?.root))
  const enabled = useSettings(s => s.agentEnabled)
  const browser = useSettings(s => s.browserEnabled)
  const close = () => useUi.getState().setOverlay(null)
  const allowed = tool && authorized && (tool.mode === 'history' || tool.mode === 'services' ||
    (enabled && (tool.mode !== 'inspect' || browser)))
  useEffect(() => { if (!allowed) close() },[allowed])
  if (!tool || !allowed) return null
  if (tool.mode === 'history') return <TimelineDialog key={tool.root} root={tool.root} rel={tool.rel} close={close} />
  if (tool.mode === 'services') return <TerminalTools key={tool.root} root={tool.root} agentEnabled={enabled} startup=""
    tool={{kind:'commands',services:true}} close={close} />
  return <AgentWorkspaceDialog key={tool.chatId} mode={tool.mode} root={tool.root} chatId={tool.chatId} close={close} />
}

export function Overlays() {
  const overlay = useUi((s) => s.overlay)
  if (overlay === 'projectTool') return <Suspense fallback={null}><ProjectToolDialog /></Suspense>
  if (overlay === 'everywhere') return <QuickOpen key="everywhere" everywhere />
  if (overlay === 'quickopen') return <QuickOpen />
  if (overlay === 'notifications') return <NotificationCenter />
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

function QuickOpen({ everywhere: initial = false }: { everywhere?: boolean }) {
  const [everywhere, expand] = useState(initial)
  const [scope, setScope] = useState<Scope>('all')
  const [composing, setComposing] = useState(false)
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

  const favorites = useWorkspace(s => s.favoriteFiles)
  const openFiles = useTabs(useShallow(s => s.tabs.filter(tab => !tab.external && (tab.kind === 'file' || tab.kind === 'image'))))
  const openPaths = useMemo(() => new Set(openFiles.map(tab => tab.root + '\0' + tab.rel)), [openFiles])
  const paths = useFileIndex(useShallow(s => roots.map(({ id }) => s.byRoot[id]?.files)))
  const ensureIndex = useFileIndex((s) => s.ensure)

  const [selection] = useState(() => {
    if (activeTab?.kind !== 'file' || activeTab.preview || activeTab.external) return ''
    const state = getEditorState(editorStateKey(activeTab.id, activeGroupId, groups))
    const range = state?.selection.main
    if (!state || !range || range.empty || range.to - range.from > 256) return ''
    const value = state.sliceDoc(range.from, range.to).trim()
    return /[\r\n]/.test(value) ? '' : value
  })
  const [query, setQuery] = useState(everywhere ? selection : seed)
  const [index, setIndex] = useState(0)
  const [preferredFile, setPreferredFile] = useState<Entry | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  /** `@` switches the same panel to the active file's symbols; `:42` still jumps to a line */
  const symbolMode = everywhere ? scope === 'symbols' || (scope === 'all' && !!query.trim()) : query.trimStart().startsWith('@')
  const symbolFilter = everywhere ? query.trim() : symbolMode ? query.trimStart().slice(1).trim() : ''

  /** `:42` or `:42:8` jumps to a line/column of the current file (⌃G is this entry point) */
  const gotoLocation = useMemo(() => {
    if (symbolMode && !everywhere) return null
    const match = /^:\s*(\d{1,6})(?::(\d{1,6}))?$/.exec(query.trim())
    if (!match) return null
    return { line: Number(match[1]), col: match[2] ? Number(match[2]) : 1 }
  }, [query, symbolMode, everywhere])

  const fileLocation = useMemo(
    () => ((!everywhere && symbolMode) || gotoLocation !== null ? { fileQuery: query, line: null, col: 1 } : parseFileLocation(query)),
    [query, symbolMode, gotoLocation, everywhere],
  )

  useEffect(() => {
    if (!everywhere && query.trimStart().startsWith('>')) setOverlay('commands')
  }, [query, setOverlay, everywhere])

  const fileMode = everywhere ? !composing && (scope === 'files' || scope === 'all') : !symbolMode && !gotoLocation && !query.trimStart().startsWith('>')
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
  const errors = useFileIndex(useShallow(s => roots.map(root => s.byRoot[root.id]?.error)))
  const sources = useMemo(() => roots.map(({ id, name }, i) => ({ id, name, files: paths[i] ?? [] })),
    // Tree expansion and unrelated workspace updates must not restart a large scan.
    [rootsKey, paths])
  const defaults = useMemo(() => !fileMode || fileLocation.fileQuery.trim() ? [] :
    quickOpenDefaults(sources, openFiles, favorites),
    [fileMode, fileLocation.fileQuery, sources, openFiles, favorites])
  const searchable = useMemo(() => quickOpenSources(sources, openFiles), [sources, openFiles])
  const search = useMemo(() => {
    if (!fileMode || !fileLocation.fileQuery.trim()) return null
    return quickOpenSearch(searchable, fileLocation.fileQuery)
  }, [searchable, fileMode, fileLocation.fileQuery])
  const [finished, setFinished] = useState<{ token: symbol; entries: Entry[] } | null>(null)
  useEffect(() => {
    if (!search?.start) return
    const { token } = search
    return search.start(entries => setFinished({ token, entries }))
  }, [search])
  // Do not let a fast Enter select a result from the preceding query.
  const pending = !!search?.start && search.token !== finished?.token
  const results = search?.immediate ?? (search && !pending ? finished?.entries ?? [] : defaults)
  const lastList = useRef<{ roots: string; rows: Entry[] } | null>(null)
  useEffect(() => {
    if (!pending) lastList.current = fileMode ? { roots: rootsKey, rows: results } : null
  }, [pending, fileMode, rootsKey, results])
  const visibleRows = pending && lastList.current?.roots === rootsKey ? lastList.current.rows : results
  // Newly indexed paths can outrank the row the user just picked with the arrow keys.
  const activeIndex = preferredFile
    ? Math.max(0, results.findIndex(row => row.root === preferredFile.root && row.path === preferredFile.path))
    : 0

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

  useEffect(() => { setIndex(0); setPreferredFile(null) }, [query, rootsKey])
  useEffect(() => {
    if (pending) return
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index, activeIndex, pending, query])

  const close = () => setOverlay(null)
  const choose = (entry: Entry) => {
    close()
    if (fileLocation.line !== null) {
      void openAt(entry.root, entry.path, fileLocation.line, fileLocation.col, undefined, { caret: true })
      return
    }
    void openFile(entry.root, entry.path, { revealInTree: false }).then(() => {
      if (useTabs.getState().activeId !== fileTabId(entry.root, entry.path)) return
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

  if (everywhere) return <Everywhere
    query={query} change={setQuery} scope={scope} switchScope={setScope} composing={composing} compose={setComposing}
    files={results} choose={choose} pending={pending || indexing} errors={errors} truncated={truncated}
    symbols={symbolResults} goToSymbol={goToSymbol} emptySymbols={symbolEmptyText} close={close}
  />

  return (
    <Shell label={t('quickopen.placeholder')} onClose={close}>
      <div className="flex shrink-0 items-center gap-2 px-4">
        <Icon name="search" size={15} className="text-muted" />
        <input
          ref={inputRef}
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
              if (!pending) setPreferredFile(results[stepIndex(activeIndex, 1, results.length)] ?? null)
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              if (!pending) setPreferredFile(results[stepIndex(activeIndex, -1, results.length)] ?? null)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (gotoLocation !== null) {
                goToLine(gotoLocation.line, gotoLocation.col)
                return
              }
              const hit = results[activeIndex]
              if (hit) choose(hit)
            }
          }}
          placeholder={t('quickopen.placeholder')}
          className="h-11 min-w-0 flex-1 bg-transparent text-md outline-none placeholder:text-muted/60"
        />
        {pending ? <span role="status" className="text-xs text-muted">{t('quickopen.searching')}</span> : indexing ? (
          <span className="text-xs text-muted">{t('quickopen.indexing')}</span>
        ) : null}
        {fileMode && (
          <button className="shrink-0 rounded-[var(--r-control)] px-2 py-1 text-xs text-muted hover:bg-hover hover:text-fg"
            onClick={() => { if (!query) setQuery(selection); expand(true) }} data-tip={t('everywhere.title') + '  ⇧ ⇧'}>
            {t('everywhere.title')}
          </button>
        )}
      </div>

      {fileMode && errors.some(Boolean) && <div className="max-h-[20dvh] shrink-0 overflow-y-auto">
        {errors.map((error, i) => error && <div key={roots[i].id} role="status" className="flex items-center gap-2 px-4 py-1 text-xs">
          <span className="min-w-0 flex-1 select-text break-words text-warning">
            {t('quickopen.indexFailed', { project: roots[i].name, error })}
          </span>
          <button className="shrink-0 rounded px-2 py-1 text-accent hover:bg-hover" data-tip={roots[i].id}
            onClick={() => { inputRef.current?.focus(); void ensureIndex(roots[i].id) }}>{t('common.retry')}</button>
        </div>)}
      </div>}
      {truncated ? (
        <div className="border-b border-line px-3 py-1 text-2xs text-warning">
          {t('quickopen.truncated')}
        </div>
      ) : null}

      <div
        ref={listRef}
        aria-busy={pending || indexing}
        className={`min-h-0 grow max-h-[52vh] overflow-y-auto py-1 ${fileMode ? 'h-[min(420px,52dvh)]' : ''}`}
      >
        {symbolMode ? (
          symbolResults.length === 0 ? (
            <div className="grid h-full place-items-center px-3 py-6 text-center text-sm text-muted">{symbolEmptyText}</div>
          ) : (
            symbolResults.map((row, i) => (
              <button
                key={row.symbol.id}
                data-active={i === index}
                onMouseEnter={() => setIndex(i)}
                onClick={() => goToSymbol(row)}
                className={`flex w-full items-center gap-2 py-[5px] pr-3 text-left text-sm ${
                  i === index ? 'bg-active text-fg' : 'text-fg/90'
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
        ) : visibleRows.length === 0 ? (
          <div className="grid h-full place-items-center px-3 py-6 text-center text-sm text-muted">
            {indexing ? t('quickopen.building') : pending || errors.some(Boolean) ? null : t('quickopen.noResults')}
          </div>
        ) : (
          visibleRows.map((entry, i) => (
            <button
              key={`${entry.root}:${entry.path}`}
              data-active={!pending && i === activeIndex}
              onMouseMove={() => { if (!pending) setPreferredFile(entry) }}
              disabled={pending}
              onClick={() => { if (!pending) choose(entry) }}
              // Same row language as the search panel: the name keeps the room, the path trails it
              data-tip={joinRel(entry.root, entry.path)}
              className={`flex w-full items-center gap-2 px-3 py-[5px] text-left text-sm disabled:cursor-wait ${
                !pending && i === activeIndex ? 'bg-active text-fg' : 'text-fg/90'
              }`}
            >
              <FileIcon name={basename(entry.path)} size={15} />
              <span className="min-w-0 shrink truncate">{basename(entry.path)}</span>
              {openPaths.has(entry.root + '\0' + entry.path) &&
                <Icon name="check" size={12} className="shrink-0 text-accent" />}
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

function NotificationCenter() {
  const t = useT()
  const rows = useUi(s => s.notifications)
  const close = () => useUi.getState().setOverlay(null)
  return <Shell label={t('notifications.title')} onClose={close}>
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line-soft px-4">
      <Icon name="clock" size={15} className="text-accent" />
      <h2 className="flex-1 text-sm font-semibold">{t('notifications.title')}</h2>
      {rows.length > 0 && <button className="rounded-[var(--r-control)] px-2 py-1 text-xs text-muted hover:bg-hover hover:text-fg"
        onClick={() => useUi.getState().clearNotifications()}>{t('notifications.clear')}</button>}
      <button className="toolbar-icon" aria-label={t('common.close')} onClick={close}><Icon name="close" size={13} /></button>
    </div>
    <div className="grow max-h-[52vh] overflow-y-auto overscroll-contain px-2 py-1">
      {!rows.length && <p className="grid h-full place-items-center py-10 text-center text-sm text-muted">{t('notifications.empty')}</p>}
      {rows.map(row => <div key={row.id} className="flex items-start gap-2.5 border-b border-line-soft px-2 py-3 last:border-0">
        <StatusIcon tone={row.kind} size={15} className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="select-text whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{row.text}</div>
          <div className="mt-1 flex items-center gap-2 text-2xs text-muted">
            {relativeTime(row.at / 1000)}
            {row.count > 1 && <span className="rounded-full bg-hover px-1.5 tabular-nums">×{row.count}</span>}
            {row.retry && <button className="rounded px-1 text-xs text-accent hover:bg-hover" onClick={() => {
              close()
              if (!row.retry?.()) useUi.getState().toast(t('notifications.expired'), 'warning')
            }}>{t('common.retry')}</button>}
          </div>
        </div>
        <CopyButton text={row.text} label={t('agent.copy')} tip={t('agent.copy')} iconOnly iconSize={13} className="h-6 w-6" />
      </div>)}
    </div>
  </Shell>
}

// Keep identifiers only. Command closures capture the current selection and must expire on dismissal.
let recentCommands: string[] = []

function highlightTerms(title: string, query: string) {
  if (!query) return title
  const indices = new Set<number>()
  const chars = Array.from(title)
  for (const term of query.toLocaleLowerCase().split(/\s+/)) {
    let cursor = 0
    const matched: number[] = []
    for (const char of term) {
      while (cursor < chars.length && chars[cursor].toLocaleLowerCase() !== char) cursor++
      if (cursor === chars.length) break
      matched.push(cursor++)
    }
    if (matched.length === Array.from(term).length) matched.forEach(index => indices.add(index))
  }
  return chars.map((char, index) => indices.has(index)
    ? <span key={index} className="font-semibold text-accent">{char}</span> : char)
}

function usePaletteCommands(query: string) {
  const t = useT()
  const capturedCommands = useMemo<Command[]>(() => {
    const rank = (id: string) => recentCommands.indexOf(id) < 0 ? recentCommands.length : recentCommands.indexOf(id)
    return buildCommands().sort((a, b) => rank(a.id) - rank(b.id))
  }, [])
  const shortcutPreset = useSettings(state => state.shortcutPreset)
  const shortcutOverrides = useSettings(state => state.shortcutOverrides)
  const commands = useMemo(() => capturedCommands.map(command => ({ ...command, shortcut: shortcutLabel(command.id) })), [capturedCommands, shortcutOverrides, shortcutPreset])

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

  return results
}

function CommandPalette() {
  const t = useT()
  const setOverlay = useUi((s) => s.setOverlay)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const results = usePaletteCommands(query)
  const q = query.trim()

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const close = () => setOverlay(null)
  const run = (command: Command) => {
    close()
    runPaletteCommand(command)
  }

  return (
    <Shell label={t('commands.placeholder')} onClose={close}>
      <div className="flex shrink-0 items-center gap-2 px-4">
        <Icon name="command" size={15} className="text-muted" />
        <input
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

      <div ref={listRef} className="grow max-h-[56vh] overflow-y-auto py-1">
        {results.map((cmd, i) => (
          <button
            key={cmd.id}
            aria-label={`${t(cmd.groupKey)} ${t(cmd.titleKey)}`}
            data-active={i === index}
            onMouseEnter={() => setIndex(i)}
            onClick={() => run(cmd)}
            className={`flex w-full items-center gap-3 px-3 py-[6px] text-left text-sm ${
              i === index ? 'bg-active text-fg' : 'text-fg/90'
            }`}
          >
            <span className="w-[96px] shrink-0 truncate text-2xs font-medium text-muted">
              {t(cmd.groupKey)}
            </span>
            <span className="truncate">{highlightTerms(t(cmd.titleKey), q)}</span>
            {!q && recentCommands.includes(cmd.id) && <Icon name="clock" size={11} className="shrink-0 text-muted" />}
            {cmd.shortcut ? (
              <span className="ml-auto shrink-0 text-xs text-muted">{cmd.shortcut}</span>
            ) : null}
          </button>
        ))}
        {results.length === 0 ? (
          <div className="grid h-full place-items-center px-3 py-6 text-center text-sm text-muted">{t('commands.noResults')}</div>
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
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const match = prepareFuzzyScore(query.replaceAll('\\', '/'))
  const matches = (path: string, name: string) => match(path.replaceAll('\\', '/'), name) !== null
  const openItems = roots.filter(r => matches(r.id, r.name))
    .map((r) => ({ id: r.id, name: r.name, path: r.id, open: true }))
  const recentItems = recent
    .filter((r) => !roots.some((root) => root.id === r.path) && matches(r.path, r.name))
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
  }, [index, query])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      if (e.target !== inputRef.current && e.target !== window) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setIndex((i) => stepIndex(i, 1, items.length))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setIndex((i) => stepIndex(i, -1, items.length))
      } else if (e.key === 'Enter') {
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
        <input ref={inputRef} value={query} aria-label={t('projects.search')} placeholder={t('projects.search')}
          autoComplete="off" autoCapitalize="none" spellCheck={false}
          className="h-7 min-w-0 flex-1 bg-transparent text-md outline-none placeholder:text-muted/60"
          onChange={event => { setQuery(event.target.value); setIndex(0) }} />
        {query && <button className="toolbar-icon" aria-label={t('commands.search.clear')} data-tip={t('commands.search.clear')}
          onClick={() => { setQuery(''); setIndex(0); inputRef.current?.focus() }}>
          <Icon name="close" size={12} />
        </button>}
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

      <div ref={listRef} className="grow max-h-[52vh] overflow-y-auto py-1">
        {items.length === 0 ? (
          <div role="status" className="grid h-full place-items-center px-3 py-6 text-center text-sm text-muted">{query.trim() ? t('search.noResults') : t('projects.empty')}</div>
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
            onMouseMove={() => setIndex(i)}
            onClick={() => choose(item)}
            className={`group flex cursor-pointer items-center gap-2 px-3 py-[6px] text-sm ${
              i === index ? 'bg-active text-fg' : 'text-fg/90'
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
              onMouseMove={() => setIndex(globalIndex)}
              onClick={() => choose(item)}
              className={`group flex cursor-pointer items-center gap-2 px-3 py-[6px] text-sm ${
                globalIndex === index ? 'bg-active text-fg' : 'text-fg/90'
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

function runPaletteCommand(command: Command) {
  recentCommands = [command.id, ...recentCommands.filter(id => id !== command.id)].slice(0, 12)
  void command.run()
}

function resultTitle(row: Result & { kind: Scope }, query: string) {
  if (row.match) {
    const { start, length } = row.match
    if (!length) return row.title
    return <>{row.title.slice(0, start)}<span className="font-semibold text-accent">
      {row.title.slice(start, start + length)}</span>{row.title.slice(start + length)}</>
  }
  if (row.kind === 'commands') return highlightTerms(row.title, query)
  if (row.kind === 'files' || row.kind === 'symbols') {
    const search = row.kind === 'files' ? parseFileLocation(query).fileQuery : query
    return highlightTerms(row.title, search.split(/\s+/).map(basename).filter(Boolean).join(' '))
  }
  return row.title
}

function Everywhere({ query, change, scope, switchScope, composing, compose, files, choose, pending,
  errors, truncated, symbols, goToSymbol, emptySymbols, close }: {
  query: string
  change: (query: string) => void
  scope: Scope
  switchScope: (scope: Scope) => void
  composing: boolean
  compose: (value: boolean) => void
  files: Entry[]
  choose: (entry: Entry) => void
  pending: boolean
  errors: (string | undefined)[]
  truncated: boolean
  symbols: FlatOutlineSymbol[]
  goToSymbol: (row: FlatOutlineSymbol) => void
  emptySymbols: string
  close: () => void
}) {
  const t = useT()
  const root = useWorkspace(s => s.roots.find(r => r.id === s.activeRootId) ?? s.roots[0])
  const git = useSettings(s => s.gitEnabled) && root?.isGitRepo
  const chats = useSettings(s => s.agentEnabled && s.agentHistoryEnabled)
  const scopes: Scope[] = ['all', 'files', 'symbols', 'commands']
  if (root) scopes.push('text')
  if (git) scopes.push('git')
  if (root && chats) scopes.push('chats')
  const q = query.trim()
  const all = scope === 'all'
  const include = (kind: Scope) => all || scope === kind
  const project = (kind: Scope) => !composing && include(kind) && scopes.includes(kind) ? root?.id ?? '' : ''
  const text = useEverywhereResults('text', project('text'), root?.lifetime, q, scope)
  const commits = useEverywhereResults('git', project('git'), root?.lifetime, q, scope)
  const history = useEverywhereResults('chats', project('chats'), root?.lifetime, q, scope)
  const commands = usePaletteCommands(include('commands') && !composing ? q : '')
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const filters = useRef<HTMLDivElement>(null)
  const [selected, select] = useState('')
  useEffect(() => { input.current?.select() }, [])
  const activate = (kind: Scope) => {
    select('')
    switchScope(kind)
    input.current?.focus()
  }
  useEffect(() => {
    if (!scopes.includes(scope)) switchScope('all')
    filters.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [scope, root?.id, git, chats])
  const busy = pending || text.pending || commits.pending || history.pending
  const rows: (Result & { key: string; kind: Scope; first: boolean })[] = []
  function group(kind: Scope, items: Result[]) {
    if (!include(kind) || composing) return
    items.slice(0, all ? 4 : undefined).forEach((item, i) => {
      rows.push({ ...item, kind, key: kind + ':' + item.id, first: i === 0 })
    })
  }
  const displayedFiles = useMemo(() => all ? files.slice(0, 4) : files, [files, all])
  const parents = useMemo(() => compactParents(displayedFiles), [displayedFiles])
  group('files', displayedFiles.map((file, i) => ({
    id: JSON.stringify([file.root, file.path]), title: basename(file.path), detail: parents[i],
    tooltip: joinRel(file.root, file.path),
    icon: <FileIcon name={basename(file.path)} size={15} />, run: () => choose(file),
  })))
  group('symbols', symbols.map(row => ({
    id: String(row.symbol.id), title: row.symbol.name, detail: [symbolParent(row.path), row.symbol.line].filter(Boolean).join(' · '),
    icon: <SymbolGlyph kind={row.symbol.kind} />, run: () => goToSymbol(row),
  })))
  if (include('commands')) group('commands', commands.filter(c => c.id !== 'view.everywhere' && (!all || q || recentCommands.includes(c.id)))
    .map(command => ({
      id: command.id, title: t(command.titleKey), detail: command.shortcut || t(command.groupKey),
      icon: <Icon name="command" size={14} />, run: () => runPaletteCommand(command),
    })))
  group('text', text.rows)
  group('git', commits.rows)
  group('chats', history.rows)
  const index = selected ? rows.findIndex(row => row.key === selected) : 0
  useEffect(() => {
    if (index < 0 && !busy) select('')
  }, [index, busy])
  // A late file match must not turn a quick Enter into a command invocation.
  const active = pending && !selected && rows[index]?.kind === 'commands' ? undefined : rows[index]
  useEffect(() => {
    if (index <= 0 && list.current) list.current.scrollTop = 0
    else list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index, scope, query])
  const run = (row: (typeof rows)[number]) => {
    if (!row || composing) return
    if (row.kind !== 'files' && row.kind !== 'symbols') close()
    void row.run()
  }
  const notices = [text.error, commits.error, history.error,
    ...(include('files') ? errors : []), truncated && t('quickopen.truncated')].filter(Boolean)
  return <Shell label={t('everywhere.title')} onClose={close}>
    <div className="flex shrink-0 items-center gap-2 px-4">
      <Icon name="search" size={16} className="text-muted" />
      <input ref={input} role="combobox" aria-expanded="true" aria-controls="everywhere-results"
        aria-activedescendant={active ? 'everywhere-' + index : undefined}
        aria-label={t('everywhere.title')} placeholder={t('everywhere.title')}
        className="h-11 min-w-0 flex-1 bg-transparent text-md outline-none placeholder:text-muted/60"
        value={query} onChange={event => {
          select('')
          const value = event.target.value
          const prefix = value[0]
          const target = prefix === '>' ? 'commands' : prefix === '@' ? 'symbols' : prefix === '#' ? 'text' : null
          if (all && target && scopes.includes(target) && !composing &&
              !(event.nativeEvent as InputEvent).isComposing) {
            activate(target)
            change(value.slice(1))
          } else change(value)
        }}
        onCompositionStart={() => compose(true)} onCompositionEnd={() => compose(false)}
        onKeyDown={event => {
          if (composing || event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Backspace' && !query && !all && !event.repeat) {
            event.preventDefault()
            activate('all')
          } else if (event.key === 'Tab') {
            event.preventDefault()
            activate(scopes[stepIndex(scopes.indexOf(scope), event.shiftKey ? -1 : 1, scopes.length)])
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            select(rows[stepIndex(index, event.key === 'ArrowDown' ? 1 : -1, rows.length)]?.key ?? '')
          } else if (event.key === 'Enter') {
            event.preventDefault()
            if (active && !event.repeat) run(active)
          }
        }} />
      {busy ? <span role="status" className="text-xs text-muted">{t('quickopen.searching')}</span> :
        <kbd className="rounded bg-panel-alt px-1.5 py-0.5 text-2xs text-muted">{t('everywhere.tab')}</kbd>}
    </div>
    <div ref={filters} className="flex shrink-0 gap-1 overflow-x-auto border-b border-line-soft px-3 pb-2">
      {scopes.map(kind => <button key={kind} tabIndex={-1} aria-pressed={scope === kind}
        onMouseDown={event => event.preventDefault()} onClick={() => activate(kind)}
        className={`shrink-0 rounded-[var(--r-control)] px-2.5 py-1 text-xs ${scope === kind
          ? 'bg-active font-semibold text-fg' : 'text-muted hover:bg-hover hover:text-fg'}`}>
        {t(`everywhere.${kind}`)}
      </button>)}
    </div>
    <div ref={list} id="everywhere-results" role="listbox" aria-label={t(`everywhere.${scope}`)}
      className="min-h-0 h-[min(420px,52dvh)] overflow-y-auto overscroll-contain py-1">
      {rows.map((row, i) => <div key={row.key} role="presentation">
        {all && row.first && <button type="button" tabIndex={-1}
          onMouseDown={event => event.preventDefault()} onClick={() => activate(row.kind)}
          className="flex w-full items-center gap-1 px-4 pb-1 pt-2 text-2xs font-semibold text-muted hover:text-accent">
          {t(`everywhere.${row.kind}`)}<Icon name="chevron-right" size={10} />
        </button>}
        <button role="option" id={'everywhere-' + i} aria-selected={active === row} tabIndex={-1}
          aria-label={[t(`everywhere.${row.kind}`), row.title, row.detail].filter(Boolean).join(' · ')}
          onMouseDown={event => event.preventDefault()} onMouseMove={() => select(row.key)} onClick={() => run(row)}
          data-tip={row.tooltip ?? [row.title, row.detail].filter(Boolean).join(' · ')}
          className={`flex w-full items-center gap-2 px-4 py-1.5 text-left text-sm ${active === row ? 'bg-active text-fg' : 'text-fg/90'}`}>
          <span className="shrink-0 text-muted">{row.icon ?? <Icon name={row.kind === 'git' ? 'git-graph' : row.kind === 'chats' ? 'agent' : 'search'} size={14} />}</span>
          <span className="min-w-0 truncate">{resultTitle(row, q)}</span>
          <span className="ml-auto max-w-[45%] shrink-0 truncate text-xs text-muted">{row.detail}</span>
        </button>
      </div>)}
      {notices.map((notice, i) => <div key={i} className="px-4 py-2 text-xs text-muted">{notice}</div>)}
      {!rows.length && !busy && !notices.length && !composing &&
        <div className="grid h-full place-items-center text-sm text-muted">
          {scope === 'symbols' ? emptySymbols : t(q ? 'quickopen.noResults' : 'everywhere.hint')}
        </div>}
    </div>
  </Shell>
}
