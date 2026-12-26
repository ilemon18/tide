import { TideEmptyState } from './TideMark'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearch } from '../store/search'
import { useTabs } from '../store/tabs'
import { useWorkspace } from '../store/workspace'
import { SearchPanelShortcuts } from './SearchPanelShortcuts'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'
import { basename, dirname, distinguishingParents, joinRel } from '../lib/paths'
import { tp, useT } from '../i18n'
import type { SearchFile, SearchMatch } from '../lib/ipc'
import { useRafViewport } from './useRafViewport'

/** Search result rows are uniform; below this count the full list stays mounted for simple semantics. */
const RESULT_ROW_HEIGHT = 22
const RESULT_WINDOW_MIN = 120
const RESULT_OVERSCAN = 12

type ResultRow =
  | { kind: 'file'; file: SearchFile }
  | { kind: 'match'; file: SearchFile; match: SearchMatch; index: number }

function OptionButton({
  active,
  label,
  tip,
  onClick,
}: {
  active: boolean
  label: string
  tip: string
  onClick: () => void
}) {
  return (
    <button
      aria-pressed={active}
      data-tip={tip}
      aria-label={tip}
      onClick={onClick}
      className={`flex h-[20px] min-w-[20px] items-center justify-center rounded-[4px] px-1 text-xs ${
        active ? 'bg-accent/20 text-accent' : 'text-muted hover:bg-hover hover:text-fg'
      }`}
    >
      {label}
    </button>
  )
}

/** Funnel-icon toggle (for file filters; same size as the text buttons) */
function IconOptionButton({
  active,
  tip,
  onClick,
}: {
  active: boolean
  tip: string
  onClick: () => void
}) {
  return (
    <button
      aria-pressed={active}
      data-tip={tip}
      aria-label={tip}
      onClick={onClick}
      className={`flex h-[20px] w-[20px] items-center justify-center rounded-[4px] ${
        active ? 'bg-accent/20 text-accent' : 'text-muted hover:bg-hover hover:text-fg'
      }`}
    >
      <Icon name="filter" size={13} />
    </button>
  )
}

export function SearchPanel({ focusSeq }: { focusSeq: number }) {
  const t = useT()
  const [historyRoot, setHistoryRoot] = useState<string | null>(null)
  const omitted = useSearch(s => s.omitted)
  const queryRef = useRef<HTMLInputElement>(null)
  const query = useSearch((s) => s.query)
  const replacement = useSearch((s) => s.replacement)
  const caseSensitive = useSearch((s) => s.caseSensitive)
  const regex = useSearch((s) => s.regex)
  const wholeWord = useSearch((s) => s.wholeWord)
  const include = useSearch((s) => s.include)
  const exclude = useSearch((s) => s.exclude)
  const showFilters = useSearch((s) => s.showFilters)
  const showReplace = useSearch((s) => s.showReplace)
  const results = useSearch((s) => s.results)
  const total = useSearch((s) => s.total)
  const truncated = useSearch((s) => s.truncated)
  const running = useSearch((s) => s.running)
  // The debounce window also counts as searching: old results are stale, so an empty list isn't the final answer
  const pending = useSearch((s) => s.pending)
  const searching = running || pending
  const searchError = useSearch(s => s.searchError)
  const expanded = useSearch((s) => s.expanded)

  const setQuery = useSearch((s) => s.setQuery)
  const setReplacement = useSearch((s) => s.setReplacement)
  const toggleOption = useSearch((s) => s.toggleOption)
  const setInclude = useSearch((s) => s.setInclude)
  const setExclude = useSearch((s) => s.setExclude)
  const toggleFilters = useSearch((s) => s.toggleFilters)
  const toggleReplace = useSearch((s) => s.toggleReplace)
  const toggleExpanded = useSearch((s) => s.toggleExpanded)
  const replaceAll = useSearch((s) => s.replaceAll)
  const replaceInFile = useSearch((s) => s.replaceInFile)
  const replaceMatchInFile = useSearch((s) => s.replaceMatchInFile)

  const roots = useWorkspace((s) => s.roots)
  const activeRootId = useWorkspace((s) => s.activeRootId)
  const openAt = useTabs((s) => s.openAt)

  // Search always targets the current project; folder restriction lives in the files-to-include box
  const project = roots.find((r) => r.id === activeRootId) ?? roots[0] ?? null

  // ⌘⇧F / the activity-bar search entry: put the caret in the query box (and select it) even when the panel is
  // already mounted, otherwise the shortcut only shows the list while typing still goes to the editor
  useEffect(() => {
    if (!focusSeq) return
    const id = requestAnimationFrame(() => {
      queryRef.current?.focus()
      queryRef.current?.select()
    })
    return () => cancelAnimationFrame(id)
  }, [focusSeq])

  const closeHistory = () => { setHistoryRoot(null); queryRef.current?.focus() }
  const historyOpen = !!project && historyRoot === project.id
  const listRef = useRef<HTMLDivElement>(null)
  const parents = useMemo(() => distinguishingParents(results.map(file => file.file)), [results])
  const resultRows = useMemo(() => {
    const rows: ResultRow[] = []
    for (const file of results) {
      rows.push({ kind: 'file', file })
      if (expanded[file.file] ?? true) {
        file.matches.forEach((match, index) => rows.push({ kind: 'match', file, match, index }))
      }
    }
    return rows
  }, [results, expanded])
  const { viewport } = useRafViewport(listRef, [resultRows])
  const windowed = resultRows.length > RESULT_WINDOW_MIN
  const listTop = Math.max(0, viewport.top)
  // Uniform rows need no per-match offset array when a result group expands or collapses.
  const first = Math.min(resultRows.length, Math.ceil(listTop / RESULT_ROW_HEIGHT))
  const start = windowed ? Math.max(0, first - RESULT_OVERSCAN) : 0
  const end = windowed
    ? Math.min(resultRows.length, Math.ceil((listTop + viewport.height) / RESULT_ROW_HEIGHT) + RESULT_OVERSCAN)
    : resultRows.length

  const [cursor, setCursor] = useState(-1)
  const previousRows = useRef(resultRows)
  useLayoutEffect(() => { setCursor(-1) }, [project?.id, query])
  useLayoutEffect(() => {
    const before = previousRows.current[cursor]
    const after = resultRows[cursor]
    previousRows.current = resultRows
    if (!before || !after || before.file.file !== after.file.file || before.kind !== after.kind ||
        (before.kind === 'match' && after.kind === 'match' &&
          (before.match.line !== after.match.line || before.match.column !== after.match.column ||
            before.match.preview !== after.match.preview || before.match.length !== after.match.length))) {
      setCursor(-1)
    }
  }, [resultRows, cursor])
  const moveTo = (index: number) => {
    const list = listRef.current
    if (!list || !resultRows.length) return
    const next = Math.max(0, Math.min(resultRows.length - 1, index))
    setCursor(next)
    list.focus({ preventScroll: true })
    const top = next * RESULT_ROW_HEIGHT
    if (top < list.scrollTop) list.scrollTop = top
    else if (top + RESULT_ROW_HEIGHT > list.scrollTop) list.scrollTop = top + RESULT_ROW_HEIGHT - list.clientHeight
  }
  const current = resultRows[cursor]
  const fileRow = (file: SearchFile, rowIndex: number) => {
    if (!project) return null
    const open = expanded[file.file] ?? true
    const name = basename(file.file)
    const dir = parents.get(file.file) ?? dirname(file.file)
    return (
      <div
        key={`file:${file.file}`}
        data-search-row="file"
        data-current={current?.kind === 'file' && current.file === file}
        aria-expanded={open}
        onClick={() => {
          setCursor(rowIndex)
          toggleExpanded(file.file)
        }}
        // The full path stays one hover away: the row only has room for the tail of the name
        data-tip={joinRel(project.id, file.file)}
        className="group flex h-[22px] cursor-pointer select-none items-center gap-1.5 px-2 text-sm row-hover"
      >
        <Icon
          name={open ? 'chevron-down' : 'chevron-right'}
          size={11}
          className="shrink-0 text-muted"
        />
        <FileIcon name={name} size={14} />
        {/* Name first and it keeps the room: the directory suffix shrinks far sooner */}
        <span className="min-w-0 shrink truncate text-fg/90">{name}</span>
        {dir ? (
          // Keeps a sliver of directory even next to a long name: the name truncates instead
          <span className="path-suffix min-w-[40px] max-w-[60%] shrink-[999] text-2xs text-muted">
            <span>{dir}</span>
          </span>
        ) : null}
        <button type="button" aria-label={t('search.omit', { file: file.file })}
          data-tip={t('search.omit', { file: file.file })} disabled={searching}
          onClick={event => { event.stopPropagation(); useSearch.getState().omitFile(file.file) }}
          className="ml-auto flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto opacity-0 hover:bg-hover hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100">
          <Icon name="close" size={12} />
        </button>
        {showReplace ? (
          <button
            data-tip={t('search.replaceFile')}
            aria-label={t('search.replaceFile')}
            onClick={(e) => {
              e.stopPropagation()
              void replaceInFile(file.file)
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-muted pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto opacity-0 transition-opacity duration-fast hover:bg-hover hover:text-fg group-hover:opacity-100 group-focus-within:opacity-100"
          >
            <Icon name="replace" size={12} />
          </button>
        ) : null}
        <span className="flex h-[15px] min-w-[15px] shrink-0 items-center justify-center rounded-[3px] bg-panel-alt px-1 text-2xs tabular-nums text-muted">
          {file.matches.length}
        </span>
      </div>
    )
  }

  const matchRow = (file: SearchFile, match: SearchMatch, index: number) => {
    if (!project) return null
    // Both sides give ranges in characters (not bytes), so indent / CJK / tabs never shift
    const previewStart = Math.max(0, match.previewStart)
    const length = Math.max(0, match.previewLength)
    const before = match.preview.slice(0, previewStart)
    const middle = match.preview.slice(previewStart, previewStart + length)
    const after = match.preview.slice(previewStart + length)
    const previewingReplace = showReplace && replacement.length > 0
    return (
      <div
        key={`match:${file.file}:${match.line}:${match.column}:${index}`}
        data-search-row="match"
        data-focus-path={joinRel(project.id, file.file)}
        data-current={current?.kind === 'match' && current.match === match}
        onClick={() =>
          void openAt(project.id, file.file, match.line, match.column, match.length)
        }
        // The preview sits under the file icon, so a match is indented by one gutter
        // and never by a nested tree step. The line number moved into the hover tip:
        // a numeric column here cost width the preview needs and pushed it right.
        // Not selectable: a selected row paints over the highlight and hides the match.
        data-tip={t('search.matchTip', { line: match.line, text: match.preview })}
        className="group flex h-[22px] cursor-pointer select-none items-center gap-2 pl-8 pr-2 text-xs row-hover"
      >
        <span className="min-w-0 flex-1 truncate text-muted">
          {before}
          <span
            className={`rounded-[2px] px-0.5 ${
              previewingReplace
                ? 'bg-danger/10 text-muted line-through decoration-danger/60'
                : 'bg-warning/25 font-medium text-fg'
            }`}
          >
            {middle}
          </span>
          {previewingReplace ? (
            <>
              <span className="mx-1 text-muted/50">→</span>
              <span className="rounded-[2px] bg-success/15 px-0.5 text-fg">
                {replacement}
              </span>
            </>
          ) : null}
          {after}
        </span>
        {showReplace ? (
          <button
            data-tip={t('search.replaceOne')}
            aria-label={t('search.replaceOne')}
            onClick={(e) => {
              e.stopPropagation()
              void replaceMatchInFile(file.file, match.line, match.column)
            }}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-muted pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto opacity-0 transition-opacity duration-fast hover:bg-hover hover:text-fg group-hover:opacity-100 group-focus-within:opacity-100"
          >
            <Icon name="replace" size={11} />
          </button>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-2 pb-1.5 pt-1">
        <div className="flex items-center gap-1">
          <button
            onClick={toggleReplace}
            aria-expanded={showReplace}
            aria-label={t('search.toggleReplace')}
            data-tip={t('search.toggleReplace')}
            className="flex h-[22px] w-[18px] shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg"
          >
            <Icon name={showReplace ? 'chevron-down' : 'chevron-right'} size={12} />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-1 rounded-[var(--r-field)] border border-line bg-bg px-1.5 focus-within:border-accent">
            <button type="button" disabled={!project} aria-expanded={historyOpen}
              className={`shrink-0 cursor-pointer rounded p-0.5 hover:bg-hover ${historyOpen ? 'text-accent' : 'text-muted'}`}
              aria-label={t('search.history')} data-tip={t('search.history')}
              onClick={() => setHistoryRoot(historyOpen ? null : project?.id ?? null)}>
              <Icon name="clock" size={13} />
            </button>
            <input
              ref={queryRef}
              value={query}
              onChange={(e) => { setHistoryRoot(null); setQuery(e.target.value) }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
                if (event.key === 'ArrowDown' && !historyOpen && !searching && !searchError && resultRows.length) {
                  event.preventDefault()
                  moveTo(0)
                } else if (event.key === 'Escape' && historyOpen) {
                  event.stopPropagation()
                  closeHistory()
                }
              }}
              aria-label={t('search.placeholder')}
              placeholder={t('search.placeholder')}
              spellCheck={false}
              className="h-[26px] min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted/60"
            />
            <OptionButton
              active={caseSensitive}
              label="Aa"
              tip={t('search.caseSensitive')}
              onClick={() => toggleOption('caseSensitive')}
            />
            <OptionButton
              active={wholeWord}
              label="ab"
              tip={t('search.wholeWord')}
              onClick={() => toggleOption('wholeWord')}
            />
            <OptionButton active={regex} label=".*" tip={t('search.regex')} onClick={() => toggleOption('regex')} />
            <IconOptionButton
              active={showFilters || Boolean(include || exclude)}
              tip={t('search.fileFilter')}
              onClick={toggleFilters}
            />
          </div>
        </div>

        {showFilters ? (
          <div className="mt-1 flex flex-col gap-1 pl-[22px]">
            <div className="flex min-w-0 items-center gap-1 rounded-[var(--r-field)] border border-line bg-bg px-1.5 focus-within:border-accent">
              <span className="shrink-0 text-2xs text-muted">{t('search.include')}</span>
              <input
                aria-label={t('search.include')}
                value={include}
                onChange={(e) => setInclude(e.target.value)}
                placeholder={t('search.includePlaceholder')}
                spellCheck={false}
                className="h-[24px] min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted/50"
              />
            </div>
            <div className="flex min-w-0 items-center gap-1 rounded-[var(--r-field)] border border-line bg-bg px-1.5 focus-within:border-accent">
              <span className="shrink-0 text-2xs text-muted">{t('search.exclude')}</span>
              <input
                aria-label={t('search.exclude')}
                value={exclude}
                onChange={(e) => setExclude(e.target.value)}
                placeholder={t('search.excludePlaceholder')}
                spellCheck={false}
                className="h-[24px] min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted/50"
              />
            </div>
          </div>
        ) : null}

        {historyOpen && project && <SearchPanelShortcuts key={project.id} root={project.id} close={closeHistory} />}
        {showReplace ? (
          <div className="mt-1 flex items-center gap-1 pl-[22px]">
            <div className="flex min-w-0 flex-1 items-center rounded-[var(--r-field)] border border-line bg-bg px-1.5 focus-within:border-accent">
              <input
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
                placeholder={t('search.replacePlaceholder')}
                spellCheck={false}
                className="h-[26px] min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted/60"
              />
            </div>
            <button
              onClick={() => void replaceAll()}
              disabled={total === 0 || searching || !!searchError}
              className="h-[26px] rounded-[var(--r-control)] border border-line px-2 text-xs text-muted enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-40"
            >
              {t('search.replaceAll')}
            </button>
          </div>
        ) : null}
      </div>

      {omitted.length > 0 && <button type="button" className="mx-2 mb-1 shrink-0 cursor-pointer truncate rounded bg-hover px-2 py-1 text-left text-xs text-accent"
        onClick={() => useSearch.getState().restoreFiles()}>{t('search.restore', { count: omitted.length })}</button>}
      {current && <span className="sr-only" role="status">
        {current.kind === 'file' ? current.file.file : t('search.matchTip', { line: current.match.line, text: current.match.preview })}
      </span>}
      <div ref={listRef} tabIndex={resultRows.length ? 0 : -1}
        role="group" aria-busy={searching}
        aria-label={current && project ? joinRel(project.id, current.file.file) : undefined}
        onKeyDown={event => {
          if (event.target !== event.currentTarget || event.nativeEvent.isComposing || event.keyCode === 229 || searchError || event.ctrlKey || event.altKey || event.metaKey || searching || !project) return
          const key = event.key
          if (key === 'ArrowDown' || key === 'ArrowUp') moveTo(cursor + (key === 'ArrowDown' ? 1 : -1))
          else if (key === 'Home' || key === 'End') moveTo(key === 'Home' ? 0 : resultRows.length - 1)
          else if (key === 'Escape') queryRef.current?.focus()
          else if (current && key === 'Enter' && current.kind === 'match') {
            const { file, match } = current
            void openAt(project.id, file.file, match.line, match.column, match.length)
          } else if (current && key === 'ArrowLeft' && current.kind === 'match') moveTo(cursor - current.index - 1)
          else if (current?.kind === 'file' && ['Enter', 'ArrowRight', 'ArrowLeft'].includes(key)) {
            const open = expanded[current.file.file] ?? true
            if (key === 'Enter' || open === (key === 'ArrowLeft')) toggleExpanded(current.file.file)
            else if (open && current.file.matches.length) moveTo(cursor + 1)
          } else return
          event.preventDefault()
          event.stopPropagation()
        }}
        className="sidebar-scroll min-h-0 flex-1 overflow-y-auto">
        {searching && !results.length && query.trim() ? (
          <div role="status" className="flex items-center justify-center gap-1.5 px-3 py-4 text-xs text-muted">
            <Icon name="spinner" size={12} className="animate-spin" />
            {t('search.searching')}
          </div>
        ) : null}

        {!searching && query.trim() && !project ? (
          <TideEmptyState className="h-full" label={t('git.openProjectFirst')} />
        ) : null}
        {!searching && project && searchError ? (
          <div role="alert" className="px-3 py-3 text-xs">
            <p className="select-text break-words text-danger">{searchError}</p>
            <button type="button" className="mt-2 text-accent hover:underline"
              onClick={() => void useSearch.getState().run()}>{t('common.retry')}</button>
          </div>
        ) : null}
        {!searching && project && !searchError && !omitted.length && results.length === 0 ? (
          <TideEmptyState className="h-full" label={query.trim() ? t('search.noResults') : undefined} />
        ) : null}

        {project && !searchError && resultRows.length > 0 ? (
          <div
            data-search-virtual-total
            className="relative"
            style={{ height: resultRows.length * RESULT_ROW_HEIGHT }}
          >
            <div style={{ position: 'absolute', top: start * RESULT_ROW_HEIGHT, left: 0, right: 0 }}>
              {resultRows.slice(start, end).map((row, offset) =>
                row.kind === 'file' ? fileRow(row.file, start + offset) : matchRow(row.file, row.match, row.index),
              )}
            </div>
          </div>
        ) : null}
      </div>

      {project && !searchError && results.length > 0 ? (
        <div className="flex h-[22px] shrink-0 items-center gap-2 border-t border-line px-2 text-2xs text-muted">
          <span className="min-w-0 truncate tabular-nums">
            {tp('search.results', results.length, { matches: total })}
          </span>
          {searching && <span role="status" className="ml-auto shrink-0" aria-label={t('search.searching')}>
            <Icon name="spinner" size={12} className="animate-spin" />
          </span>}
          {truncated ? <span className="text-warning">{t('search.truncated')}</span> : null}
        </div>
      ) : null}
    </div>
  )
}
