import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { useGit } from '../store/git'
import { useUi } from '../store/ui'
import { checkoutBranch, createBranch, fetchRemote } from '../lib/actions'
import { relativeTime, shortSha } from '../lib/format'
import { Icon } from './Icon'
import { IconButton } from './Button'
import { DialogBody } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { GitDialogs, type GitDialog } from './GitDialogs'
import type { GitBranch } from '../lib/ipc'
import { useT } from '../i18n'
import { copyText } from '../lib/clipboard'
import { jumpToGitCommit } from '../lib/gitGraphState'
import { useTabs } from '../store/tabs'
import { GitTrackingBadges } from './GitTrackingBadges'

/** Default limit per group; search always uses the complete cached branch list. */
const RECENT_LIMIT = 10
const SEARCH_LIMIT = 200
/** Typing settles here before the list filters; clearing and an exact Enter settle immediately. */
const BRANCH_SEARCH_DELAY_MS = 120

/** Current branch -> local branches (newest commit first) -> remote branches (newest commit first) */
export function sortBranches(list: GitBranch[]): GitBranch[] {
  return [...list].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1
    if (a.kind !== b.kind) return a.kind === 'local' ? -1 : 1
    return b.time - a.time
  })
}

export function selectRecentBranches(all: GitBranch[], limit = RECENT_LIMIT): GitBranch[] {
  return (['local', 'remote'] as const).flatMap((kind) => {
    const branches = all.filter((branch) => branch.kind === kind)
    // Pin the current local branch before limiting, even when its commit is old.
    const sorted = kind === 'local' ? sortBranches(branches) : branches.sort((a, b) => b.time - a.time)
    return sorted.slice(0, limit)
  })
}

export type BranchSearchEntry = {
  branch: GitBranch
  /** Lowercased name, computed once per branch list instead of once per keystroke. */
  name: string
  /** Last path segment, the common search target for `feature/foo` lookups. */
  leaf: string
}

/** Precompute per-branch lowercase names so filtering and ranking never normalize on every keystroke. */
export function buildBranchSearchIndex(all: GitBranch[]): BranchSearchEntry[] {
  return all.map((branch) => {
    const name = branch.name.toLowerCase()
    return { branch, name, leaf: name.split('/').pop() ?? name }
  })
}

function rankEntry(entry: BranchSearchEntry, q: string): number {
  if (entry.name === q) return 0
  if (entry.name.startsWith(q) || entry.leaf === q) return 1
  if (entry.name.includes(`/${q}`)) return 2
  return 3
}

/** Filter + rank an index built by `buildBranchSearchIndex`; locals stay before remotes. */
export function searchBranchIndex(index: BranchSearchEntry[], query: string): GitBranch[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const hits: { branch: GitBranch; rank: number }[] = []
  for (const entry of index) {
    if (entry.name.includes(q)) hits.push({ branch: entry.branch, rank: rankEntry(entry, q) })
  }
  hits.sort((a, b) => {
    if (a.branch.kind !== b.branch.kind) return a.branch.kind === 'local' ? -1 : 1
    return a.rank - b.rank
  })
  return hits.map((hit) => hit.branch)
}

export function searchBranches(all: GitBranch[], query: string): GitBranch[] {
  return searchBranchIndex(buildBranchSearchIndex(all), query)
}

export function branchesForMenu(branches: GitBranch[], localOnly = false): GitBranch[] {
  return sortBranches(localOnly ? branches.filter(branch => branch.kind === 'local') : branches)
}

type BranchContextLabels = {
  checkout: string
  checkoutAs: string
  copy: string
  viewCommit: string
  pull: string
  rename: string
  merge: string
  rebase: string
  delete: string
  forceDelete: string
}
type BranchContextActions = {
  checkout: () => void
  checkoutAs: () => void
  copy: () => void
  viewCommit: () => void
  pull: () => void
  rename: () => void
  merge: () => void
  rebase: () => void
  delete: () => void
  forceDelete: () => void
}

export function buildBranchContextItems(
  branch: GitBranch,
  busy: boolean,
  detached: boolean,
  labels: BranchContextLabels,
  actions: BranchContextActions,
): MenuItem[] {
  return [
    { label: labels.checkout, disabled: busy || branch.current, onClick: actions.checkout },
    { label: labels.checkoutAs, disabled: busy, onClick: actions.checkoutAs },
    { label: labels.copy, onClick: actions.copy },
    ...(branch.kind === 'remote' ? [{ label: labels.viewCommit, disabled: !branch.sha, onClick: actions.viewCommit }] : []),
    { label: labels.pull, tone: 'info', disabled: busy || branch.kind !== 'local' || !branch.upstream, onClick: actions.pull },
    { label: labels.rename, disabled: busy, onClick: actions.rename },
    { type: 'separator' },
    { label: labels.merge, tone: 'info', disabled: busy || branch.current || detached, onClick: actions.merge },
    { label: labels.rebase, tone: 'info', disabled: busy || branch.current || detached, onClick: actions.rebase },
    { type: 'separator' },
    { label: labels.delete, danger: true, disabled: busy || branch.current, onClick: actions.delete },
    ...(branch.kind === 'local' ? [{ label: labels.forceDelete, danger: true, disabled: busy || branch.current, onClick: actions.forceDelete }] : []),
  ]
}

type BranchRowProps = {
  branch: GitBranch
  index: number
  active: boolean
  onEnter: (index: number) => void
  onClick: (branch: GitBranch, detail: number) => void
  onOpenGraph: (branch: GitBranch) => void
  onDelete: (branch: GitBranch) => void
  onContextMenu: (branch: GitBranch, event: ReactMouseEvent) => void
  busy: boolean
}

/** Memoized row: hover and arrow keys only repaint the rows whose highlight changed. */
const BranchRow = memo(function BranchRow({
  branch,
  index,
  active,
  onEnter,
  onClick,
  onOpenGraph,
  onDelete,
  onContextMenu,
  busy,
}: BranchRowProps) {
  const t = useT()
  const canDelete = branch.kind === 'local' && !branch.current
  return (
    <div
      className={`group relative flex items-center ${active ? 'bg-active' : ''}`}
      onMouseEnter={() => onEnter(index)}
    >
      <button
        type="button"
        data-active={active}
        onClick={event => onClick(branch, event.detail)}
        onContextMenu={event => onContextMenu(branch, event)}
        className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap px-3 py-[6px] text-left"
        data-tip={`${branch.name}${branch.subject ? `\n${branch.subject}` : ''}`}
      >
        <Icon
          name="git"
          size={13}
          className={branch.current ? 'shrink-0 text-accent' : 'shrink-0 text-muted'}
        />
        <span className="min-w-0 shrink-0 max-w-[46%] truncate text-sm text-fg">
          {branch.name}
        </span>
        <span className="min-w-0 flex-1 truncate text-2xs text-muted/60">
          {branch.subject || branch.sha}
        </span>
        <GitTrackingBadges ahead={branch.ahead} behind={branch.behind} />
        {branch.time ? (
          <span className="shrink-0 text-2xs text-muted/45">
            {shortSha(branch.sha)} · {relativeTime(branch.time)}
          </span>
        ) : null}
        {branch.current ? <Icon name="check" size={11} className="shrink-0 text-accent" /> : null}
      </button>
      <div
        className={`absolute inset-y-0 right-0 flex items-center gap-0.5 px-1 pointer-events-none opacity-0 transition-opacity duration-fast group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 ${active ? 'bg-active' : 'bg-popup'}`}
      >
        <button
          type="button"
          disabled={!branch.sha}
          aria-label={t('git.graph.viewCommit')}
          data-tip={t('git.graph.viewCommit')}
          onClick={event => { event.stopPropagation(); onOpenGraph(branch) }}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Icon name="git-graph" size={13} />
        </button>
        {canDelete ? (
          <button
            type="button"
            disabled={busy}
            aria-label={t('git.deleteBranch')}
            data-tip={t('git.deleteBranch')}
            onClick={event => { event.stopPropagation(); onDelete(branch) }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon name="trash" size={13} />
          </button>
        ) : null}
      </div>
    </div>
  )
})

type RowActions = {
  click: (branch: GitBranch, detail: number) => void
  graph: (branch: GitBranch) => void
  delete: (branch: GitBranch) => void
  context: (branch: GitBranch, x: number, y: number) => void
}

/** Branch dropdown in the status bar's bottom-left: filter + checkout + fetch remote (VS Code style) */
export function BranchMenu() {
  const t = useT()
  const menu = useUi((s) => s.branchMenu)
  const close = useUi((s) => s.closeBranchMenu)
  const data = useGit((s) => (menu ? s.branches[menu.root] : undefined))
  const loading = useGit((s) => (menu ? s.branchesLoading[menu.root] : false))
  const stale = useGit((s) => (menu ? (s.branchesAt[menu.root] ?? 1) === 0 : false))
  const busy = useGit((s) => s.busy)

  // `input` tracks the field on every keystroke; `settled` is what filters the list.
  const [input, setInput] = useState('')
  const [settled, setSettled] = useState('')
  const [composing, setComposing] = useState(false)
  const [index, setIndex] = useState(0)
  const [creating, setCreating] = useState(false)
  const [context, setContext] = useState<{ x: number; y: number; branch: GitBranch } | null>(null)
  const [dialog, setDialog] = useState<GitDialog | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const hadNestedRef = useRef(false)
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {})
  const composingRef = useRef(false)
  const rowActionsRef = useRef<RowActions>({ click: () => {}, graph: () => {}, delete: () => {}, context: () => {} })

  const root = menu?.root ?? null

  useEffect(() => {
    if (!menu) return
    setContext(null); setDialog(null)
    setInput(''); setSettled(''); setComposing(false)
    composingRef.current = false
    setIndex(0)
  }, [menu])

  // Terminal / agent / watcher invalidate the cache while the menu is open: reload it in place.
  // One effect owns loading: a stale open forces exactly once, then the TTL short-circuits the
  // follow-up render instead of launching git again.
  useEffect(() => {
    if (!menu) return
    void useGit.getState().loadBranches(menu.root, stale)
  }, [menu, stale])

  // Typing settles after a short delay; IME candidate composition never filters mid-string.
  useEffect(() => {
    if (!menu) return
    if (!input.trim()) { setSettled(''); return }
    if (composing || input === settled) return
    const timer = window.setTimeout(() => setSettled(input), BRANCH_SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [menu, composing, input, settled])

  const all = useMemo(() => (data ? branchesForMenu(data.branches, menu?.localOnly) : []), [data, menu?.localOnly])
  const searchIndex = useMemo(() => buildBranchSearchIndex(all), [all])

  const recentItems = useMemo(() => selectRecentBranches(all), [all])

  const searched = useMemo(() => {
    if (!settled.trim()) return null
    return searchBranchIndex(searchIndex, settled)
  }, [searchIndex, settled])

  const shown = useMemo(
    () => (searched ? searched.slice(0, SEARCH_LIMIT) : recentItems),
    [searched, recentItems],
  )
  // Cursor-style: an idle picker pins "create branch" above the list; typing swaps to the
  // create-with-this-name row after the results.
  const showCreateRow = !searched && !!data
  const createRowOffset = showCreateRow ? 1 : 0
  const groups = useMemo(() => {
    const local = shown.filter((branch) => branch.kind === 'local')
    const remote = shown.filter((branch) => branch.kind === 'remote')
    return [
      { kind: 'local' as const, items: local, offset: createRowOffset },
      { kind: 'remote' as const, items: remote, offset: local.length + createRowOffset },
    ]
  }, [shown, createRowOffset])
  const truncated = searched ? searched.length > SEARCH_LIMIT : false

  // Allow creating a typed name that does not already exist, after all results.
  const createName = settled.trim()
  const canCreate =
    !!searched && createName !== '' && !all.some((b) => b.name === createName)
  const total = shown.length + (canCreate ? 1 : 0) + createRowOffset
  // Derived instead of an effect: the highlight stays in range without an extra commit after each change.
  const activeIndex = Math.min(index, Math.max(0, total - 1))

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, shown, canCreate, showCreateRow])

  useEffect(() => {
    const nested = Boolean(context || dialog)
    if (hadNestedRef.current && !nested && menu) {
      inputRef.current?.focus()
    }
    hadNestedRef.current = nested
  }, [context, dialog, menu])

  const openGraph = (branch: GitBranch) => {
    if (!root || !branch.sha) return
    jumpToGitCommit(root, branch.sha, { ref: { name: branch.name, kind: branch.kind } })
    useTabs.getState().openGitGraph(root)
  }

  const checkout = async (branch: GitBranch) => {
    if (!root) return
    if (branch.current) { close(); return }
    if (busy !== null) return
    if (branch.kind === 'remote' && !(await useUi.getState().confirm({ title: t('git.checkoutBranch'), message: branch.name }))) return
    close()
    void checkoutBranch(root, branch.name, branch.kind)
  }

  const activate = (branch: GitBranch) => {
    void checkout(branch)
  }

  const handleBranchClick = (branch: GitBranch, detail: number) => {
    // The second click of a double-click is ignored so one pick never checks out twice.
    if (detail > 1) return
    activate(branch)
  }

  const runCreate = () => {
    if (!root || !canCreate || creating || busy !== null) return
    setCreating(true)
    void createBranch(root, createName).then((ok) => {
      setCreating(false)
      // Keep the dialog open on failure so the user can retry with another name
      if (ok) close()
    })
  }

  // Stable row callbacks keep memoized rows from repainting on every parent render.
  const handleRowEnter = useCallback((rowIndex: number) => setIndex(rowIndex), [])
  const handleRowClick = useCallback((branch: GitBranch, detail: number) => rowActionsRef.current.click(branch, detail), [])
  const handleRowGraph = useCallback((branch: GitBranch) => rowActionsRef.current.graph(branch), [])
  const handleRowDelete = useCallback((branch: GitBranch) => rowActionsRef.current.delete(branch), [])
  const handleRowContext = useCallback((branch: GitBranch, event: ReactMouseEvent) => {
    event.preventDefault()
    rowActionsRef.current.context(branch, event.clientX, event.clientY)
  }, [])
  rowActionsRef.current = {
    click: handleBranchClick,
    graph: openGraph,
    delete: (branch) => { if (root) setDialog({ kind: 'delete', root, current: data?.current ?? '', branch }) },
    context: (branch, x, y) => setContext({ x, y, branch }),
  }

  // One listener for the menu's lifetime: it reads the latest navigation state through a ref, so
  // every keystroke no longer tears the listener down and re-adds it.
  useEffect(() => {
    if (!menu || context || dialog) return
    const listener = (e: KeyboardEvent) => keyHandlerRef.current(e)
    window.addEventListener('keydown', listener, true)
    return () => window.removeEventListener('keydown', listener, true)
  }, [menu, context, dialog])

  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (composingRef.current || e.isComposing || e.keyCode === 229) return
    // Debounced input is not the list on screen yet: settle it before any navigation or action.
    const pending = input.trim() !== settled.trim()
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (pending) {
        setSettled(input)
        setIndex(1)
      } else {
        setIndex(Math.max(0, Math.min(total - 1, activeIndex + 1)))
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (pending) {
        setSettled(input)
        setIndex(0)
      } else {
        setIndex(Math.max(0, activeIndex - 1))
      }
    } else if (e.key === 'Enter') {
      if (e.target instanceof HTMLElement && e.target.closest('button')) return
      e.preventDefault()
      if (pending) {
        const name = input.trim()
        const exact = name ? all.find(branch => branch.name === name) : undefined
        // Only an exact name runs on unseen results; otherwise just reveal them so Enter never
        // checks out a fuzzy match the user has not seen yet.
        setSettled(input)
        setIndex(0)
        if (exact) activate(exact)
        return
      }
      if (showCreateRow && activeIndex === 0) {
        if (root) setDialog({ kind: 'create', root, current: data?.current ?? '' })
      } else if (activeIndex - createRowOffset >= shown.length) {
        if (canCreate) runCreate()
      } else {
        const item = shown[activeIndex - createRowOffset]
        if (item) activate(item)
      }
    } else if (e.key === 'ArrowRight') {
      const matches = pending ? searchBranchIndex(searchIndex, input) : shown
      const selectedIndex = pending ? index : activeIndex - createRowOffset
      const branch = matches[selectedIndex]
      if (branch?.sha) {
        e.preventDefault()
        openGraph(branch)
      }
    }
  }

  if (!menu || !root) return null

  const branchItems = (branch: GitBranch): MenuItem[] => {
    const disabled = busy !== null
    const form = (kind: 'rename' | 'delete' | 'merge' | 'rebase' | 'checkoutAs', force = false) => setDialog({ kind, root, current: data?.current ?? '', branch, force })
    return buildBranchContextItems(branch, disabled, Boolean(data?.detached), {
      checkout: t('git.checkoutBranch'),
      checkoutAs: t('git.checkoutAs'),
      copy: t('git.copyBranchName'),
      viewCommit: t('git.graph.viewCommit'),
      pull: t('git.graph.pullLabel'),
      rename: t('git.renameBranch'),
      merge: t('git.mergeBranch'),
      rebase: t('git.rebaseBranch'),
      delete: t('git.deleteBranch'),
      forceDelete: t('git.forceDeleteBranch'),
    }, {
      checkout: () => void checkout(branch),
      checkoutAs: () => form('checkoutAs'),
      copy: () => void copyText(branch.name, t('git.copyBranchName')),
      viewCommit: () => openGraph(branch),
      pull: () => void useGit.getState().pullBranch(root, { name: branch.name, kind: branch.kind }),
      rename: () => form('rename'),
      merge: () => form('merge'),
      rebase: () => form('rebase'),
      delete: () => form('delete'),
      forceDelete: () => form('delete', true),
    })
  }
  return (
    <ModalOverlay size="form" height="list" label={t('branch.searchPlaceholder')} initialFocusRef={inputRef} dismissOnBackdrop onRequestClose={reason => composing && reason === 'escape' ? false : undefined} onClose={() => { setContext(null); close() }}>
      <DialogBody padded={false} className="flex min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-1.5 px-4 py-2">
          <Icon name="search" size={14} className="text-muted" />
          <input
            ref={inputRef}
            autoFocus
            value={input}
            onChange={(e) => { setInput(e.target.value); setIndex(0) }}
            onCompositionStart={() => {
              composingRef.current = true
              setComposing(true)
            }}
            onCompositionEnd={(e) => {
              const value = e.currentTarget.value
              composingRef.current = false
              setInput(value)
              setSettled(value)
              setComposing(false)
              setIndex(0)
            }}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={t('branch.searchPlaceholder')}
            className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted/60"
          />
          {loading && data ? <Icon name="spinner" size={12} className="shrink-0 animate-spin text-muted" /> : null}
          {data?.detached ? (
            <span className="shrink-0 rounded-full bg-panel-alt px-1.5 text-2xs text-warning">
              detached
            </span>
          ) : null}
          <IconButton
            size="sm"
            label={t('status.fetchTip')}
            data-tip={t('status.fetchTip')}
            disabled={busy !== null}
            onClick={() => void fetchRemote(root)}
          >
            <Icon
              name={busy === 'fetch' ? 'spinner' : 'refresh'}
              size={14}
              className={busy === 'fetch' ? 'animate-spin' : ''}
            />
          </IconButton>
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-1">
          {loading && !data ? (
            <div className="px-3 py-8 text-center text-sm text-muted">{t('branch.loading')}</div>
          ) : null}

          {shown.length === 0 && data && !canCreate ? (
            <div className="px-3 py-8 text-center text-sm text-muted">
              {searched ? t('branch.noMatch') : t('branch.empty')}
            </div>
          ) : null}

          {showCreateRow ? (
            // Pinned above the groups (Cursor-style): opens the create-branch dialog with a name input
            <button
              type="button"
              data-active={activeIndex === 0}
              onMouseEnter={() => setIndex(0)}
              onClick={() => setDialog({ kind: 'create', root, current: data?.current ?? '' })}
              disabled={busy !== null}
              className={`flex w-full items-center gap-2 whitespace-nowrap px-3 py-[6px] text-left disabled:opacity-60 ${
                activeIndex === 0 ? 'bg-active' : ''
              }`}
              data-tip={t('branch.newBranchTip')}
            >
              <Icon name="plus" size={13} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1 truncate text-sm text-accent">
                {t('branch.newBranch')}
              </span>
              <span className="shrink-0 text-2xs text-muted/45">{t('branch.fromHead')}</span>
            </button>
          ) : null}

          {groups.map((group) => group.items.length > 0 ? (
            // Group headings are visual only and are excluded from the keyboard index.
            <section key={group.kind} aria-label={t(group.kind === 'local' ? 'branch.local' : 'branch.remote')}>
              <h3 className="px-3 pb-1 pt-2 text-2xs font-medium text-muted">
                {t(group.kind === 'local' ? 'branch.local' : 'branch.remote')}
              </h3>
              {group.items.map((branch, groupIndex) => {
                const i = group.offset + groupIndex
                return (
                  <BranchRow
                    key={`${branch.kind}:${branch.name}`}
                    branch={branch}
                    index={i}
                    active={i === activeIndex}
                    onEnter={handleRowEnter}
                    onClick={handleRowClick}
                    onOpenGraph={handleRowGraph}
                    onDelete={handleRowDelete}
                    onContextMenu={handleRowContext}
                    busy={busy !== null}
                  />
                )
              })}
            </section>
          ) : null)}

          {canCreate ? (
            <button
              type="button"
              data-active={activeIndex === shown.length + createRowOffset}
              onMouseEnter={() => setIndex(shown.length + createRowOffset)}
              onClick={runCreate}
              disabled={creating || busy !== null}
              className={`flex w-full items-center gap-2 whitespace-nowrap px-3 py-[6px] text-left disabled:opacity-60 ${
                activeIndex === shown.length + createRowOffset ? 'bg-active' : ''
              }`}
              data-tip={t('branch.createTip', { name: createName })}
            >
              <Icon
                name={creating ? 'spinner' : 'plus'}
                size={13}
                className={`shrink-0 text-accent ${creating ? 'animate-spin' : ''}`}
              />
              <span className="min-w-0 flex-1 truncate text-sm text-accent">
                {t('branch.create', { name: createName })}
              </span>
              <span className="shrink-0 text-2xs text-muted/45">{t('branch.fromHead')}</span>
            </button>
          ) : null}

          {truncated ? (
            <div className="px-3 py-2 text-center text-2xs text-muted/50">
              {t('branch.truncated', { count: SEARCH_LIMIT })}
            </div>
          ) : null}
        </div>
      </DialogBody>
      {context ? <ContextMenu {...context} items={branchItems(context.branch)} onClose={() => setContext(null)} /> : null}
      {dialog ? <GitDialogs key={`${dialog.kind}:${'branch' in dialog ? dialog.branch.name : ''}`} dialog={dialog} onClose={() => setDialog(null)} /> : null}
    </ModalOverlay>
  )
}
