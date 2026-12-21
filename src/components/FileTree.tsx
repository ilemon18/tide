import { ProjectMenu } from './ProjectMenu'
import { ProjectChrome } from './WorkspaceChrome'
import { openProjectDirectory } from '../lib/actions'
import { useShortcut } from '../lib/useShortcut'
import { registerCommandHandlers } from '../lib/commandRuntime'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useWorkspace, type DirState, type RootNode } from '../store/workspace'
import { useSettings } from '../store/settings'
import { useGit } from '../store/git'
import { useUi } from '../store/ui'
import type { GitStatus } from '../lib/ipc'
import { FileIcon } from './FileIcon'
import { Icon, type IconName } from './Icon'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { deleteEntryFlow, newEntry, revealEntry } from '../lib/actions'
import { useTabs } from '../store/tabs'
import { useAgent } from '../store/agent'
import { useSearch } from '../store/search'
import { useTerminal } from '../store/terminal'
import { useFolderChain } from '../store/folderChain'
import { openFolderDialog } from '../lib/actions'
import { beginFilePointerDrag, wasFileDragJustFinished } from '../lib/fileDragState'
import { basename, isUnder } from '../lib/paths'
import { revealInFileManagerKey } from '../lib/revealLabel'
import { t as translate, useLocale, useT } from '../i18n'
import { copyText } from '../lib/clipboard'
import {
  FILE_TREE_MOTION_CLOSE_MS,
  FILE_TREE_MOTION_EASE,
  FILE_TREE_MOTION_OPEN_MS,
  planTreeMotion,
  registerFileTreeMotionHost,
  runFileTreeMotion,
  useFileTreeMotion,
  type TreeMotionFrame,
} from '../lib/fileTreeMotion'

export const ROW_H = 24
const OVERSCAN = 10
const INDENT = 14
/** Wait this long after the last scroll event before resolving folder chains for the new viewport. */
const SCROLL_IDLE_MS = 120
/** Keep the overlay scrollbars visible for this long after the last user scroll input. */
const SCROLLBAR_IDLE_MS = 700
const SCROLLBAR_MIN_THUMB = 24
const SCROLLBAR_INSET = 3
/** Keep re-centring a reveal through late chain compaction, then hand control back to the user. */
const REVEAL_CENTER_SETTLE_MS = 450
const REVEAL_CENTER_MAX_MS = 2000
const REVEAL_HORIZONTAL_RETRIES = 3

/** Scroll offset that puts row `index` in the middle of the viewport, clamped to the list bounds. */
export function centeredTreeTop(index: number, viewportHeight: number, rowCount: number): number {
  const max = Math.max(0, rowCount * ROW_H - viewportHeight)
  const centered = index * ROW_H - (viewportHeight - ROW_H) / 2
  return Math.max(0, Math.min(max, centered))
}

/** Horizontal offset that centres a row label inside the tree pane, clamped to the scroll range. */
export function centeredTreeLeft(
  contentStart: number,
  contentWidth: number,
  viewportWidth: number,
  scrollWidth: number,
): number {
  const max = Math.max(0, scrollWidth - viewportWidth)
  const centered = contentStart + contentWidth / 2 - viewportWidth / 2
  return Math.max(0, Math.min(max, centered))
}

/** Stable identity of a row across folder-chain compaction (`start` stays the same). */
function rowAnchorKey(row: Row): string {
  return row.kind === 'node' ? `${row.root}:${row.start}` : row.key
}

/**
 * The sidebar shows one view at a time (explorer / search / git), so switching to search or the Git panel
 * unmounts the tree. Its offset, the highlighted row and the "already followed this file" marker are kept out
 * here, else coming back started at the top of the list with nothing marked as open.
 */
let remembered = { roots: '', top: 0, followed: '', selected: '' }

/** Git status colors in the file tree, same values as the GitPanel badges */
type MarkKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'conflicted'

const MARK_CLASS: Record<MarkKind, string> = {
  modified: 'text-warning',
  added: 'text-success',
  deleted: 'text-danger',
  renamed: 'text-accent',
  conflicted: 'text-danger',
}

/** Dot on a directory's right side: same semantic colors as the file name coloring */
const DOT_CLASS: Record<MarkKind, string> = {
  modified: 'bg-warning',
  added: 'bg-success',
  deleted: 'bg-danger',
  renamed: 'bg-accent',
  conflicted: 'bg-danger',
}

/** Files: added wins (an M after an A still shows green); directories: deleted / modified rank higher */
const FILE_RANK: Record<MarkKind, number> = {
  conflicted: 5,
  added: 4,
  modified: 3,
  deleted: 2,
  renamed: 1,
}

const DIR_RANK: Record<MarkKind, number> = {
  conflicted: 5,
  deleted: 4,
  modified: 3,
  added: 2,
  renamed: 1,
}

function markOfStatus(status: string): MarkKind | null {
  // A conflict is a two-letter XY (UU / AA / DU / ...), marked in red on its own
  if (status.length === 2) return 'conflicted'
  switch (status) {
    case 'M':
    case 'T':
      return 'modified'
    case 'A':
    case '?':
      return 'added'
    case 'D':
    case 'U':
      return 'deleted'
    case 'R':
    case 'C':
      return 'renamed'
    default:
      return null
  }
}

type GitMarks = {
  files: Map<string, MarkKind>
  dirs: Map<string, MarkKind>
}

function better(
  current: MarkKind | undefined,
  next: MarkKind,
  rank: Record<MarkKind, number>,
): MarkKind {
  if (!current) return next
  return rank[next] > rank[current] ? next : current
}

/** Flatten statuses once into "file -> mark" and "dir -> mark" so rows do not re-scan them */
function buildGitMarks(statuses: Record<string, GitStatus>): GitMarks {
  const files = new Map<string, MarkKind>()
  const dirs = new Map<string, MarkKind>()
  for (const [root, status] of Object.entries(statuses)) {
    if (!status?.isRepo) continue
    for (const file of [
      ...status.staged,
      ...status.changes,
      ...status.untracked,
      ...status.conflicts,
    ]) {
      const kind = markOfStatus(file.status)
      if (!kind) continue
      const key = `${root}:${file.path}`
      files.set(key, better(files.get(key), kind, FILE_RANK))
      // The file itself is already colored; only fill in its ancestor directories (incl. project root)
      const segments = file.path.split('/')
      segments.pop()
      for (let i = 0; i <= segments.length; i += 1) {
        const dirKey = `${root}:${segments.slice(0, i).join('/')}`
        dirs.set(dirKey, better(dirs.get(dirKey), kind, DIR_RANK))
      }
    }
  }
  return { files, dirs }
}

/** Strongest mark along a folder chain: a merged row must show that something inside it changed */
function chainMark(
  marks: GitMarks,
  root: string,
  start: string,
  end: string,
): MarkKind | undefined {
  let best: MarkKind | undefined
  const consider = (rel: string) => {
    const mark = marks.dirs.get(`${root}:${rel}`)
    if (mark && (!best || DIR_RANK[mark] > DIR_RANK[best])) best = mark
  }
  consider(start)
  if (end !== start) {
    let acc = start
    for (const segment of end.slice(start.length + 1).split('/')) {
      acc = `${acc}/${segment}`
      consider(acc)
    }
  }
  return best
}

type CapturedTreeRow = TreeMotionFrame & { clone: HTMLElement; left: number; width: number }
type PendingTreeMotion = { before: Map<string, CapturedTreeRow>; opening: boolean; rootKey: string }

type Row =
  | {
      kind: 'node'
      key: string
      root: string
      rel: string
      /** Rel as listed by the parent dir; differs from `rel` when a folder chain was merged */
      start: string
      name: string
      isDir: boolean
      isSymlink: boolean
      depth: number
      ignored: boolean
    }
  | { kind: 'more'; key: string; root: string; rel: string; depth: number; label: string }

/** `express/base` for a folder merged up to `base`; plain `express` when the chain ends there */
function compactName(name: string, rel: string, deepest: string): string {
  if (deepest.length <= rel.length) return name
  return `${name}/${deepest.slice(rel.length + 1)}`
}

function buildRows(
  roots: RootNode[],
  showHidden: boolean,
  compact: boolean,
  chains: Record<string, string>,
): Row[] {
  const rows: Row[] = []

  for (const node of roots) {
    // The project name shows in the sidebar header, so the tree keeps no root row
    if (node.collapsed) continue

    const walk = (rel: string, depth: number) => {
      const state: DirState | undefined = node.tree[rel]
      if (!state) return
      const entries = showHidden ? state.entries : state.entries.filter((e) => !e.name.startsWith('.'))
      for (const entry of entries) {
        // Compacted folders draw as one row: the row (and its expand/rename/context actions) targets the
        // deepest folder of the chain, so no intermediate row is emitted at all
        let target = entry.path
        if (compact && entry.isDir) {
          // Unknown chain: draw the plain folder for now, the caller resolves it for visible rows
          target = chains[`${node.id}:${entry.path}`] ?? entry.path
        }
        rows.push({
          kind: 'node',
          key: `${node.id}:${target}`,
          root: node.id,
          rel: target,
          start: entry.path,
          name: compact ? compactName(entry.name, entry.path, target) : entry.name,
          isDir: entry.isDir,
          isSymlink: entry.isSymlink,
          depth,
          ignored: entry.ignored,
        })
        if (entry.isDir && node.expanded[target]) walk(target, depth + 1)
      }
      if (state.hasMore) {
        rows.push({
          kind: 'more',
          key: `${node.id}:${rel}::more`,
          root: node.id,
          rel,
          depth,
          label: translate('explorer.loadMore', { loaded: state.entries.length, total: state.total }),
        })
      }
    }
    walk('', 0)
  }

  return rows
}

export function FileTree() {
  const agentKeys = useShortcut('agent.ask')
  const treeMotion = useFileTreeMotion()
  const renameKeys = useShortcut('tree.rename')
  const deleteKeys = useShortcut('tree.delete')
  const t = useT()
  const locale = useLocale()
  const roots = useWorkspace((s) => s.roots)
  const showHidden = useSettings((s) => s.showHidden)
  const compactFolders = useSettings((s) => s.compactFolders)
  const agentEnabled = useSettings((s) => s.agentEnabled)
  const chains = useFolderChain((s) => s.chains)
  const chainRevision = useFolderChain((s) => s.revision)
  // Keep the last settled chain snapshot while the scrollbar is moving. Applying async chain
  // results mid-scroll changes row count under the thumb, which makes it flicker and snap back.
  const [settledChains, setSettledChains] = useState(chains)
  const [scrollIdle, setScrollIdle] = useState(true)
  const toggleDir = useWorkspace((s) => s.toggleDir)
  const loadMore = useWorkspace((s) => s.loadMore)
  const toggleRootCollapsed = useWorkspace((s) => s.toggleRootCollapsed)
  const moveEntry = useWorkspace((s) => s.moveEntry)
  const treeReveal = useWorkspace((s) => s.treeReveal)
  const openFile = useTabs((s) => s.openFile)
  const activeTab = useTabs((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)

  const [selected, setSelected] = useState<string | null>(remembered.selected || null)
  const [renaming, setRenaming] = useState<{ root: string; rel: string } | null>(null)
  const [menu, setMenu] = useState<{
    x: number
    y: number
    root: string
    rel: string
    isDir: boolean
    isSymlink: boolean
  } | null>(null)
  const [scrollTop, setScrollTop] = useState(remembered.top)
  /** Bumped by a centered reveal so re-revealing the already-selected file still scrolls. */
  const [revealTick, setRevealTick] = useState(0)
  const [viewportH, setViewportH] = useState(600)
  const rootKey = useMemo(() => roots.map((root) => root.id).join('|'), [roots])

  const containerRef = useRef<HTMLDivElement>(null)
  const motionOverlayRef = useRef<HTMLDivElement>(null)
  const motionAnimations = useRef<Animation[]>([])
  const pendingTreeMotion = useRef<PendingTreeMotion | null>(null)
  const motionToken = useRef(0)
  const motionRequest = useRef(0)
  const alive = useRef(true)
  const [motionTick, setMotionTick] = useState(0)
  const scrollbarsRef = useRef<HTMLDivElement>(null)
  const scrollbarYRef = useRef<HTMLDivElement>(null)
  const scrollbarXRef = useRef<HTMLDivElement>(null)
  const handledReveal = useRef(0)
  const pendingCenter = useRef<{ key: string; root: string; upper?: boolean } | null>(null)
  const centerSettleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const centerDeadlineTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const centerFrame = useRef<number | null>(null)
  /** The file the list was last scrolled to: survives the view switch, so coming back does not re-follow */
  const followed = useRef(remembered.followed)
  /** The first run of "scroll the selection into view" must not move the list: the restored offset wins */
  const skipSelectScroll = useRef(true)
  const activeRoot = activeTab?.root ?? null
  const activeRel =
    activeTab && activeTab.kind !== 'welcome' && activeTab.kind !== 'settings' ? activeTab.rel : null
  const activeKey = activeRoot && activeRel ? `${activeRoot}:${activeRel}` : null
  // Freeze the chain snapshot only while scrolling; once idle, use the live cache so rows committed
  // together with freshly primed chains never paint the uncompacted folder first.
  const rowChains = scrollIdle ? chains : settledChains
  const rows = useMemo(
    () => buildRows(roots, showHidden, compactFolders, rowChains),
    [roots, showHidden, compactFolders, rowChains, locale],
  )
  const statuses = useGit((s) => s.statuses)
  const marks = useMemo(() => buildGitMarks(statuses), [statuses])
  const scrollFrame = useRef<number | null>(null)
  const scrollIdleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrollbarHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Whether the current scroll activity came from the user, not a reveal or restored offset. */
  const userScrolling = useRef(false)
  const scrolling = useRef(false)
  const latestScrollTop = useRef(remembered.top)
  const rowsRef = useRef(rows)
  const paintedRows = useRef({ rows, rootKey })
  const settledChainsRef = useRef(settledChains)
  const chainsRef = useRef(chains)
  const pendingScrollAnchor = useRef<{
    key: string
    offset: number
    atBottom: boolean
  } | null>(null)
  /** The selection whose automatic reveal has already been handled, so row rebuilds stay put. */
  const followedSelection = useRef<string | null>(null)
  rowsRef.current = rows
  settledChainsRef.current = settledChains
  chainsRef.current = chains

  const cancelTreeMotion = useCallback(() => {
    motionToken.current += 1
    motionRequest.current += 1
    pendingTreeMotion.current = null
    for (const animation of motionAnimations.current) {
      try { animation.cancel() } catch { /* already finished */ }
    }
    motionAnimations.current = []
    motionOverlayRef.current?.replaceChildren()
  }, [])

  const captureTreeMotion = useCallback(() => {
    const pane = containerRef.current
    const overlay = motionOverlayRef.current
    if (!pane || !overlay) return new Map<string, CapturedTreeRow>()
    const overlayRect = overlay.getBoundingClientRect()
    const captured = new Map<string, CapturedTreeRow>()
    for (const element of pane.querySelectorAll<HTMLElement>('.tree-row[data-tree-row-key]')) {
      const key = element.dataset.treeRowKey
      if (!key) continue
      const rect = element.getBoundingClientRect()
      const clone = element.cloneNode(true) as HTMLElement
      clone.querySelectorAll<HTMLElement>('[id]').forEach((node) => node.removeAttribute('id'))
      clone.setAttribute('aria-hidden', 'true')
      captured.set(key, {
        top: rect.top - overlayRect.top,
        left: rect.left - overlayRect.left,
        width: rect.width,
        clone,
      })
    }
    return captured
  }, [])

  /** Keep a press bound to its original row while FLIP transforms are moving rows under the pointer. */
  const releaseRowPointerCapture = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }, [])

  const findTreeChevron = useCallback((root: string, rel: string) => {
    const pane = containerRef.current
    if (!pane) return null
    for (const row of pane.querySelectorAll<HTMLElement>('[data-tree-row-root]')) {
      if (row.dataset.treeRowRoot === root && row.dataset.treeRowRel === rel) {
        return row.querySelector<HTMLElement>('.tree-chevron')
      }
    }
    return null
  }, [])

  const toggleDirAnimated = useCallback((root: string, rel: string) => {
    if (!treeMotion) {
      void toggleDir(root, rel)
      return
    }
    cancelTreeMotion()
    const request = motionRequest.current
    const before = captureTreeMotion()
    const node = useWorkspace.getState().roots.find((item) => item.id === root)
    const opening = !node?.expanded[rel]
    const chevron = findTreeChevron(root, rel)
    if (chevron && typeof chevron.animate === 'function') {
      motionAnimations.current.push(chevron.animate(opening
        ? [{ transform: 'rotate(0deg)' }, { transform: 'rotate(90deg)' }]
        : [{ transform: 'rotate(90deg)' }, { transform: 'rotate(0deg)' }],
      { duration: opening ? FILE_TREE_MOTION_OPEN_MS : FILE_TREE_MOTION_CLOSE_MS, easing: FILE_TREE_MOTION_EASE }))
    }
    pendingTreeMotion.current = { before, opening, rootKey }
    const finish = () => {
      if (alive.current && motionRequest.current === request) setMotionTick((value) => value + 1)
    }
    const result = toggleDir(root, rel)
    if (result && typeof result.then === 'function') void result.then(finish, finish)
    else finish()
  }, [cancelTreeMotion, captureTreeMotion, findTreeChevron, rootKey, toggleDir, treeMotion])

  /** Reset the single fade timer; the same timer also expires wheel intent when no scroll event follows. */
  const scheduleScrollbarHide = useCallback((overlay: HTMLDivElement) => {
    if (scrollbarHideTimer.current !== null) clearTimeout(scrollbarHideTimer.current)
    scrollbarHideTimer.current = setTimeout(() => {
      scrollbarHideTimer.current = null
      userScrolling.current = false
      overlay.dataset.active = 'false'
    }, SCROLLBAR_IDLE_MS)
  }, [])

  /** Paint the overlay geometry directly: these values change every scroll frame and must not re-render rows. */
  const paintScrollbars = useCallback((reveal: boolean) => {
    const el = containerRef.current
    const overlay = scrollbarsRef.current
    const thumbY = scrollbarYRef.current
    const thumbX = scrollbarXRef.current
    if (!el || !overlay || !thumbY || !thumbX) return

    const maxY = Math.max(0, el.scrollHeight - el.clientHeight)
    const maxX = Math.max(0, el.scrollWidth - el.clientWidth)
    const hasY = maxY > 0
    const hasX = maxX > 0
    overlay.dataset.axisY = String(hasY)
    overlay.dataset.axisX = String(hasX)

    const trackY = Math.max(0, el.clientHeight - SCROLLBAR_INSET * 2)
    if (hasY) {
      const height = Math.min(
        trackY,
        Math.max(SCROLLBAR_MIN_THUMB, (trackY * el.clientHeight) / el.scrollHeight),
      )
      const top = SCROLLBAR_INSET + Math.min(1, Math.max(0, el.scrollTop / maxY)) * (trackY - height)
      thumbY.style.height = `${height}px`
      thumbY.style.top = `${top}px`
    } else {
      thumbY.style.height = '0px'
    }

    const trackX = Math.max(0, el.clientWidth - SCROLLBAR_INSET * 2)
    if (hasX) {
      const width = Math.min(
        trackX,
        Math.max(SCROLLBAR_MIN_THUMB, (trackX * el.clientWidth) / el.scrollWidth),
      )
      const left = SCROLLBAR_INSET + Math.min(1, Math.max(0, el.scrollLeft / maxX)) * (trackX - width)
      thumbX.style.width = `${width}px`
      thumbX.style.left = `${left}px`
    } else {
      thumbX.style.width = '0px'
    }

    if (!reveal) return
    overlay.dataset.active = 'true'
    scheduleScrollbarHide(overlay)
  }, [scheduleScrollbarHide])

  /** Mark the next scroll events as user-driven so only they reveal the overlay. */
  const markUserScrolling = useCallback(() => {
    userScrolling.current = true
    const overlay = scrollbarsRef.current
    if (overlay) scheduleScrollbarHide(overlay)
  }, [scheduleScrollbarHide])

  /** Keep the exact offset in refs and update the virtual window at most once per frame. */
  const syncScrollTop = useCallback((top: number, immediate = false) => {
    remembered.top = top
    latestScrollTop.current = top
    const renderTop = Math.floor(top / ROW_H) * ROW_H
    if (immediate) {
      paintScrollbars(userScrolling.current)
      setScrollTop((previous) => (previous === renderTop ? previous : renderTop))
      return
    }
    if (scrollFrame.current !== null) return
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null
      paintScrollbars(userScrolling.current)
      const next = Math.floor(latestScrollTop.current / ROW_H) * ROW_H
      setScrollTop((previous) => (previous === next ? previous : next))
    })
  }, [paintScrollbars])

  const scrollTreeTo = useCallback(
    (el: HTMLDivElement, top: number) => {
      el.scrollTop = top
      syncScrollTop(el.scrollTop, true)
    },
    [syncScrollTop],
  )

  const cancelPendingCenter = useCallback(() => {
    pendingCenter.current = null
    if (centerSettleTimer.current !== null) {
      clearTimeout(centerSettleTimer.current)
      centerSettleTimer.current = null
    }
    if (centerDeadlineTimer.current !== null) {
      clearTimeout(centerDeadlineTimer.current)
      centerDeadlineTimer.current = null
    }
    if (centerFrame.current !== null) {
      cancelAnimationFrame(centerFrame.current)
      centerFrame.current = null
    }
  }, [])

  const beginPendingCenter = useCallback((key: string, root: string, upper = false) => {
    cancelPendingCenter()
    pendingCenter.current = { key, root, upper }
    centerDeadlineTimer.current = setTimeout(cancelPendingCenter, REVEAL_CENTER_MAX_MS)
  }, [cancelPendingCenter])

  /** Measure after the virtual row mounts, then move only the horizontal viewport. */
  const centerRevealHorizontally = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    if (centerFrame.current !== null) cancelAnimationFrame(centerFrame.current)
    let retries = 0
    const run = () => {
      centerFrame.current = null
      if (!pendingCenter.current) return
      const row = el.querySelector<HTMLElement>('.tree-row[data-selected="true"]')
      const label = row?.querySelector<HTMLElement>('[data-tree-label]')
      if (!row || !label) {
        if (retries < REVEAL_HORIZONTAL_RETRIES) {
          retries += 1
          centerFrame.current = requestAnimationFrame(run)
        }
        return
      }
      const pane = el.getBoundingClientRect()
      const rect = label.getBoundingClientRect()
      const contentStart = rect.left - pane.left + el.scrollLeft
      el.scrollLeft = centeredTreeLeft(contentStart, rect.width, el.clientWidth, el.scrollWidth)
    }
    centerFrame.current = requestAnimationFrame(run)
  }, [])

  /** Apply a newer chain snapshot only after a user scroll has gone quiet. */
  const applySettledChains = useCallback((next: Record<string, string>) => {
    if (next === settledChainsRef.current) return
    const el = containerRef.current
    const currentRows = rowsRef.current
    if (el && currentRows.length > 0) {
      const index = Math.min(
        currentRows.length - 1,
        Math.max(0, Math.floor(el.scrollTop / ROW_H)),
      )
      const max = Math.max(0, currentRows.length * ROW_H - el.clientHeight)
      pendingScrollAnchor.current = {
        key: rowAnchorKey(currentRows[index]),
        offset: Math.max(0, Math.min(ROW_H - 1, el.scrollTop - index * ROW_H)),
        atBottom: max > 0 && el.scrollTop >= max - 1,
      }
    }
    setSettledChains(next)
  }, [])

  const markScrolling = useCallback(() => {
    // Rows may be using the live chain cache while idle. Freeze that exact snapshot before the
    // scrolling branch starts reading settledChains, so a programmatic anchor cannot briefly
    // restore a chain snapshot that is older than the rows on screen.
    if (!scrolling.current) setSettledChains(chainsRef.current)
    scrolling.current = true
    setScrollIdle(false)
    if (scrollIdleTimer.current !== null) clearTimeout(scrollIdleTimer.current)
    scrollIdleTimer.current = setTimeout(() => {
      scrollIdleTimer.current = null
      scrolling.current = false
      setScrollIdle(true)
      applySettledChains(chainsRef.current)
    }, SCROLL_IDLE_MS)
  }, [applySettledChains])

  /**
   * Rows paint their own background, so a row's minimum width must match the pane, never a percentage the
   * engine resolves against the inner list box (a short row stopped well short of the pane's right edge,
   * while long names overflowed it). Publish the pane's scrollable width in px so every row keeps its tint
   * across the whole X axis, scrolled or not.
   */
  const publishRowFillWidth = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    const width = Math.max(el.clientWidth, el.scrollWidth)
    if (width > 0) el.style.setProperty('--tree-row-fill', `${width}px`)
  }, [])

  // Row content changes with expansion, chains and the hidden filter; republish once the rows settle.
  useLayoutEffect(() => {
    publishRowFillWidth()
  }, [rows, rootKey, publishRowFillWidth])

  // The list can shrink under a scrolled viewport (folder compaction merging rows, collapsing, a refresh
  // replacing the tree). Keep the same logical row under the viewport; only a shrinking list stays pinned to
  // the bottom. A growing list must extend downward from the current anchor, else opening a folder at the
  // bottom pulls every row above it upward. Clamp before paint so a shrink cannot leave a blank gap.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const max = Math.max(0, rows.length * ROW_H - el.clientHeight)
    const previous = paintedRows.current
    const grew = rows.length > previous.rows.length
    paintedRows.current = { rows, rootKey }
    let anchor = pendingScrollAnchor.current
    pendingScrollAnchor.current = null
    if (!anchor && previous.rootKey === rootKey && previous.rows !== rows && previous.rows.length > 0) {
      const top = latestScrollTop.current
      const index = Math.min(previous.rows.length - 1, Math.max(0, Math.floor(top / ROW_H)))
      const oldMax = Math.max(0, previous.rows.length * ROW_H - el.clientHeight)
      anchor = {
        key: rowAnchorKey(previous.rows[index]),
        offset: Math.max(0, Math.min(ROW_H - 1, top - index * ROW_H)),
        atBottom: oldMax > 0 && top >= oldMax - 1,
      }
    }
    if (anchor && rows.length > 0) {
      pendingScrollAnchor.current = null
      if (anchor.atBottom && !grew) {
        scrollTreeTo(el, max)
        return
      }
      const index = rows.findIndex((row) => rowAnchorKey(row) === anchor.key)
      if (index !== -1) {
        scrollTreeTo(el, Math.min(max, index * ROW_H + anchor.offset))
        return
      }
    }
    if (el.scrollTop > max) el.scrollTop = max
    syncScrollTop(el.scrollTop, true)
  }, [rows, rootKey, viewportH, scrollTreeTo, syncScrollTop])

  useLayoutEffect(() => {
    const pending = pendingTreeMotion.current
    if (!pending) return
    pendingTreeMotion.current = null
    if (pending.rootKey !== rootKey) return
    const pane = containerRef.current
    const overlay = motionOverlayRef.current
    if (!pane || !overlay) return
    const overlayRect = overlay.getBoundingClientRect()
    const afterElements = new Map<string, HTMLElement>()
    const after = new Map<string, TreeMotionFrame>()
    for (const element of pane.querySelectorAll<HTMLElement>('.tree-row[data-tree-row-key]')) {
      const key = element.dataset.treeRowKey
      if (!key) continue
      afterElements.set(key, element)
      after.set(key, { top: element.getBoundingClientRect().top - overlayRect.top })
    }
    const plan = planTreeMotion(pending.before, after)
    const duration = pending.opening ? FILE_TREE_MOTION_OPEN_MS : FILE_TREE_MOTION_CLOSE_MS
    const animations: Animation[] = [...motionAnimations.current]
    const animate = (element: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      if (typeof element.animate !== 'function') return
      animations.push(element.animate(keyframes, options))
    }
    for (const { key, deltaY } of plan.moved) {
      const element = afterElements.get(key)
      if (!element) continue
      animate(element, [
        { transform: `translateY(${deltaY}px)` },
        { transform: 'translateY(0)' },
      ], { duration, easing: FILE_TREE_MOTION_EASE })
    }
    const enteredStart = pending.opening ? -6 : 6
    for (const key of plan.entered) {
      const element = afterElements.get(key)
      if (!element) continue
      const opacity = Number.parseFloat(getComputedStyle(element).opacity) || 1
      animate(element, [
        { opacity: 0, transform: `translateY(${enteredStart}px)` },
        { opacity, transform: 'translateY(0)' },
      ], { duration, easing: FILE_TREE_MOTION_EASE })
    }
    for (const key of plan.exited) {
      const captured = pending.before.get(key)
      if (!captured || typeof captured.clone.animate !== 'function') continue
      const clone = captured.clone
      clone.style.position = 'absolute'
      clone.style.top = `${captured.top}px`
      clone.style.left = `${captured.left}px`
      clone.style.width = `${captured.width}px`
      clone.style.minWidth = '0'
      clone.style.margin = '0'
      clone.style.pointerEvents = 'none'
      clone.style.transformOrigin = 'center'
      overlay.append(clone)
      const opacity = Number.parseFloat(getComputedStyle(clone).opacity) || 1
      animate(clone, [
        { opacity, transform: 'translateY(0)' },
        { opacity: 0, transform: `translateY(${pending.opening ? 6 : -6}px)` },
      ], { duration, easing: FILE_TREE_MOTION_EASE })
    }
    if (animations.length === 0) {
      overlay.replaceChildren()
      return
    }
    motionAnimations.current = animations
    const token = ++motionToken.current
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (token !== motionToken.current) return
      motionAnimations.current = []
      overlay.replaceChildren()
    })
  }, [motionTick])

  useEffect(() => {
    if (!treeMotion) cancelTreeMotion()
  }, [cancelTreeMotion, treeMotion])

  useEffect(() => registerFileTreeMotionHost((run, opening) => {
    if (!treeMotion) {
      run()
      return
    }
    cancelTreeMotion()
    const request = motionRequest.current
    const before = captureTreeMotion()
    pendingTreeMotion.current = { before, opening, rootKey }
    run()
    if (alive.current && motionRequest.current === request) setMotionTick((value) => value + 1)
  }), [cancelTreeMotion, captureTreeMotion, rootKey, treeMotion])

  useLayoutEffect(() => {
    if (motionAnimations.current.length > 0 && !pendingTreeMotion.current) cancelTreeMotion()
  }, [cancelTreeMotion, rows])

  // Chain results depend on whether hidden entries count: drop them when the setting flips
  const prevShowHidden = useRef(showHidden)
  useEffect(() => {
    if (prevShowHidden.current === showHidden) return
    prevShowHidden.current = showHidden
    const store = useFolderChain.getState()
    for (const root of useWorkspace.getState().roots) store.invalidate(root.id)
  }, [showHidden])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      cancelTreeMotion()
      setViewportH(el.clientHeight)
      publishRowFillWidth()
      // A resize changes the track length; repaint geometry but keep the existing fade timer.
      if (scrollbarsRef.current?.dataset.active === 'true') paintScrollbars(false)
    })
    ro.observe(el)
    setViewportH(el.clientHeight)
    publishRowFillWidth()
    return () => ro.disconnect()
  }, [cancelTreeMotion, paintScrollbars, publishRowFillWidth])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      cancelTreeMotion()
      if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current)
      if (scrollIdleTimer.current !== null) clearTimeout(scrollIdleTimer.current)
      if (scrollbarHideTimer.current !== null) clearTimeout(scrollbarHideTimer.current)
      if (centerSettleTimer.current !== null) clearTimeout(centerSettleTimer.current)
      if (centerDeadlineTimer.current !== null) clearTimeout(centerDeadlineTimer.current)
      if (centerFrame.current !== null) cancelAnimationFrame(centerFrame.current)
    }
  }, [cancelTreeMotion])

  // Coming back from search / Git: put the list where the user left it, before the first paint (a later
  // effect would draw the top of the tree for one frame and then jump). A different project has different
  // rows, so its offset is not reused.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const sameProject = remembered.roots === rootKey
    if (!sameProject) {
      remembered = { roots: rootKey, top: 0, followed: '', selected: '' }
      followed.current = ''
      setScrollTop(0)
      setSelected(null)
    }
    // The row of the file that is open in the editor stays marked (VSCode does this): after a view switch the
    // tree otherwise looked as if nothing was open. A remembered row that still exists wins over it.
    const kept = sameProject && remembered.selected && rows.some((row) => row.key === remembered.selected)
    if (!kept && activeKey && rows.some((row) => row.key === activeKey)) setSelected(activeKey)
    if (!sameProject || remembered.top <= 0) return
    const max = Math.max(0, rows.length * ROW_H - el.clientHeight)
    const top = Math.min(remembered.top, max)
    scrollTreeTo(el, top)
    // Mount only: later row rebuilds must not yank the list back here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Breadcrumb click / tab double-click: page through every ancestor until the target is drawable,
  // then select it. A single first-page read leaves deep targets missing from `rows`.
  useEffect(() => {
    if (!treeReveal || treeReveal.nonce === handledReveal.current) return
    handledReveal.current = treeReveal.nonce
    const { root, rel, isDir, nonce, center, upper } = treeReveal
    const ws = useWorkspace.getState()
    const node = ws.roots.find((r) => r.id === root)
    if (!node) {
      ws.clearTreeReveal(nonce)
      return
    }
    if (node.collapsed) ws.toggleRootCollapsed(root)

    void (async () => {
      let result = { found: false, fallbackRel: null as string | null }
      try {
        result = await ws.revealPath(root, rel, isDir)
      } catch {
        // Fall through to the not-found fallback; never leave a handled reveal stuck.
      }
      // If something else was clicked meanwhile, the old request must not override the new selection
      if (useWorkspace.getState().treeReveal?.nonce !== nonce) return
      const targetRel = result.found ? rel : result.fallbackRel
      const key = targetRel ? `${root}:${targetRel}` : null
      if (!result.found && rel) {
        useUi.getState().toast(t('error.io.notFound', { path: rel }), 'error')
      }
      if ((center || upper) && key) {
        beginPendingCenter(key, root, upper)
        setRevealTick((value) => value + 1)
      } else {
        cancelPendingCenter()
      }
      setSelected(key)
      ws.clearTreeReveal(nonce)
    })()
  }, [beginPendingCenter, cancelPendingCenter, t, treeReveal])

  // A selection can point inside a merged folder chain (breadcrumb click on a middle folder): fold it onto
  // the row that is actually drawn, so the highlight and the scroll-into-view keep working. Only merged rows
  // count, otherwise a selection hidden by a collapsed parent would jump to that parent.
  useEffect(() => {
    if (!compactFolders || !selected || rows.some((row) => row.key === selected)) return
    let best: { root: string; rel: string } | null = null
    for (const row of rows) {
      if (row.kind !== 'node' || !row.isDir || row.start === row.rel) continue
      const prefix = `${row.root}:`
      if (!selected.startsWith(prefix)) continue
      const selRel = selected.slice(prefix.length)
      if (!isUnder(selRel, row.rel)) continue
      if (!best || row.rel.length > best.rel.length) best = { root: row.root, rel: row.rel }
    }
    if (best) setSelected(`${best.root}:${best.rel}`)
  }, [compactFolders, selected, rows])

  // Clamp the window to real rows: a stale offset (list shrank under the cursor) would otherwise place
  // virtual rows past the new content height, and absolutely positioned rows inflate the scroll area —
  // the pane then scrolls far past the last entry with a thumb that suggests far more content
  const maxScroll = Math.max(0, rows.length * ROW_H - viewportH)
  const windowTop = Math.min(scrollTop, maxScroll)
  const start = Math.max(0, Math.floor(windowTop / ROW_H) - OVERSCAN)
  const end = Math.min(rows.length, Math.ceil((windowTop + viewportH) / ROW_H) + OVERSCAN)
  const visible = rows.slice(start, end)

  // Folder chains are resolved only for the rows on screen: an "expand all" tree can hold hundreds of
  // folders, and each probe costs one round-trip even though it never leaves the disk cache
  useEffect(() => {
    if (!compactFolders || !scrollIdle) return
    const store = useFolderChain.getState()
    for (const row of visible) {
      if (row.kind !== 'node' || !row.isDir) continue
      store.resolve(row.root, row.start, showHidden)
    }
  }, [visible, chains, chainRevision, compactFolders, scrollIdle, showHidden])

  // Loaded empty trees stay blank; collapsed and unread roots retain their actionable/loading hints.
  const allCollapsed = roots.length > 0 && roots.every((root) => root.collapsed)
  const rootLoaded = roots.every((root) => root.collapsed || Boolean(root.tree['']))

  // Scroll the selected row into place before paint: in useEffect it would draw one frame at the old
  // Keep the highlighted row for the next mount (the sidebar unmounts when search / Git is shown)
  useEffect(() => {
    remembered.selected = selected ?? ''
  }, [selected])

  // position first and then jump, which looks like a scroll animation
  useLayoutEffect(() => {
    if (!selected) {
      followedSelection.current = null
      return
    }
    if (followedSelection.current === selected) return
    // First run after mounting: the list was just put back where the user left it, and scrolling to the
    // restored selection would throw that away
    if (skipSelectScroll.current) {
      skipSelectScroll.current = false
      followedSelection.current = selected
      return
    }
    const index = rows.findIndex((r) => r.key === selected)
    if (index === -1) return
    const el = containerRef.current
    if (!el) return
    followedSelection.current = selected
    const top = index * ROW_H
    if (top < el.scrollTop) scrollTreeTo(el, top)
    else if (top + ROW_H > el.scrollTop + el.clientHeight) {
      scrollTreeTo(el, top + ROW_H - el.clientHeight)
    }
  }, [selected, rows, scrollTreeTo])

  // With many files open the tree is often scrolled away from the current one: bring the active file back into
  // view. Expansion is left untouched on purpose — only the scroll moves, and once a file was followed the user
  // keeps control (a row rebuild must not yank the view again)
  useLayoutEffect(() => {
    if (!activeKey || !activeRoot || !activeRel) { followed.current = ''; return }
    if (activeKey === followed.current) return

    const el = containerRef.current
    if (!el) return
    const viewTop = el.scrollTop
    const viewBottom = viewTop + el.clientHeight
    const isVisible = (index: number) =>
      index >= 0 && index * ROW_H < viewBottom && (index + 1) * ROW_H > viewTop

    // The file's own row is the target. This used to scroll to the deepest folder row above the file instead,
    // which is often far above the viewport (a merged chain row like `src`, or the folder the user just
    // scrolled into): clicking a file that was already on screen yanked the list upwards and read as
    // "the tree jumped back to the top".
    let index = rows.findIndex(
      (row) => row.kind === 'node' && !row.isDir && row.root === activeRoot && row.rel === activeRel,
    )
    if (index === -1) {
      // File row not drawn (collapsed parent / merged chain): fall back to the deepest folder row holding it
      let bestLen = -1
      rows.forEach((row, i) => {
        if (row.kind !== 'node' || !row.isDir || row.root !== activeRoot) return
        if (!isUnder(activeRel, row.rel) || row.rel.length <= bestLen) return
        bestLen = row.rel.length
        index = i
      })
    }
    // Nothing drawn for this file yet: retry when the rows change
    if (index === -1) return

    followed.current = activeKey
    remembered.followed = activeKey
    // Already on screen: leave the list exactly where the user left it
    if (isVisible(index)) return

    const top = index * ROW_H
    const bottom = top + ROW_H
    if (top < viewTop) scrollTreeTo(el, top)
    else if (bottom > viewBottom) scrollTreeTo(el, bottom - el.clientHeight)
  }, [activeKey, activeRel, activeRoot, rows, scrollTreeTo])

  // Centered reveal: runs after the plain "selection into view" effect, so it wins the scroll.
  // Keep the request alive briefly: chain compaction can replace rows after the first paint, and the
  // target then needs to be centred again. A scroll, pointer gesture or key press releases it early.
  useLayoutEffect(() => {
    const target = pendingCenter.current
    if (!target || !selected) return
    if (!selected.startsWith(`${target.root}:`)) return
    const index = rows.findIndex((row) => row.key === selected)
    if (index === -1) return
    const el = containerRef.current
    if (!el) return
    const top = target.upper
      ? Math.max(0, Math.min(index * ROW_H - el.clientHeight / 4, rows.length * ROW_H - el.clientHeight))
      : centeredTreeTop(index, el.clientHeight, rows.length)
    scrollTreeTo(el, top)
    if (!target.upper) centerRevealHorizontally()
    if (centerSettleTimer.current !== null) clearTimeout(centerSettleTimer.current)
    centerSettleTimer.current = setTimeout(cancelPendingCenter, REVEAL_CENTER_SETTLE_MS)
  }, [cancelPendingCenter, centerRevealHorizontally, revealTick, rows, scrollTreeTo, selected])

  const openRow = (row: Row) => {
    if (row.kind === 'more') {
      cancelTreeMotion()
      void loadMore(row.root, row.rel)
      return
    }
    if (row.isSymlink) {
      cancelTreeMotion()
      useUi.getState().toast(t('error.fs.symlinkUnsupported'), 'error')
      return
    }
    if (row.isDir) toggleDirAnimated(row.root, row.rel)
    else {
      cancelTreeMotion()
      void openFile(row.root, row.rel)
    }
  }

  const searchInFolder = (root: string, rel: string, mode: 'replace' | 'add' = 'replace') => {
    // Search only scans the active project: switch to the clicked folder's project first, then put the
    // folder path in the files-to-include box (VS Code's Find in Folder) instead of a separate scope tag.
    const sameProject = useWorkspace.getState().activeRootId === root
    useWorkspace.getState().setActiveRoot(root)
    // Include entries are project-relative: adding from another project would reinterpret the old entries
    // under the new root, so a cross-project add starts a fresh folder list instead.
    if (mode === 'add' && sameProject) useSearch.getState().searchInFolder(rel, 'add')
    else useSearch.getState().searchInFolder(rel)
    useUi.getState().setActivityView('search')
  }

  const commandStateRef = useRef<{
    row: Row | undefined
    renaming: { root: string; rel: string } | null
    openRow: (row: Row) => void
  }>({ row: undefined, renaming: null, openRow })
  commandStateRef.current = {
    row: rows.find((item) => item.key === selected),
    renaming,
    openRow,
  }

  useEffect(() => {
    const available = () => Boolean(commandStateRef.current.row && !commandStateRef.current.renaming)
    const nodeAvailable = () =>
      Boolean(commandStateRef.current.row?.kind === 'node' && !commandStateRef.current.renaming)
    return registerCommandHandlers({
      'tree.rename': {
        available: nodeAvailable,
        run: () => {
          const row = commandStateRef.current.row
          if (row?.kind === 'node') setRenaming({ root: row.root, rel: row.rel })
        },
      },
      'tree.delete': {
        available: nodeAvailable,
        run: () => {
          const row = commandStateRef.current.row
          if (row?.kind === 'node') return deleteEntryFlow(row.root, row.rel)
        },
      },
      'tree.open': {
        available: () =>
          available() && Boolean(containerRef.current?.contains(document.activeElement)),
        run: () => {
          const row = commandStateRef.current.row
          if (row) commandStateRef.current.openRow(row)
        },
      },
    })
  }, [])

  const onKeyDown = (e: React.KeyboardEvent) => {
    // The rename input owns its own keys; arrow keys there must not move or scroll the tree.
    if ((e.target as HTMLElement).closest('input, textarea')) return
    cancelPendingCenter()
    const index = rows.findIndex((r) => r.key === selected)
    const row = index >= 0 ? rows[index] : null

    // ⌘/Ctrl + arrows page the viewport without touching the selection; assignment (not scrollBy) keeps
    // repeated presses immediate and lets the folder-chain idle resolution follow the native scroll event.
    if ((e.metaKey || e.ctrlKey) && /^Arrow(Up|Down|Left|Right)$/.test(e.key)) {
      e.preventDefault()
      const el = containerRef.current
      if (!el) return
      const pageY = Math.max(ROW_H, Math.round(el.clientHeight * 0.9))
      const pageX = Math.max(ROW_H, Math.round(el.clientWidth * 0.35))
      const maxY = Math.max(0, el.scrollHeight - el.clientHeight)
      const maxX = Math.max(0, el.scrollWidth - el.clientWidth)
      if (e.key === 'ArrowDown') el.scrollTop = Math.min(maxY, el.scrollTop + pageY)
      else if (e.key === 'ArrowUp') el.scrollTop = Math.max(0, el.scrollTop - pageY)
      else if (e.key === 'ArrowRight') el.scrollLeft = Math.min(maxX, el.scrollLeft + pageX)
      else el.scrollLeft = Math.max(0, el.scrollLeft - pageX)
      markUserScrolling()
      syncScrollTop(el.scrollTop, true)
      markScrolling()
      return
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      const next = rows[Math.min(rows.length - 1, index + 1)]
      if (next) setSelected(next.key)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      const prev = rows[Math.max(0, index - 1)]
      if (prev) setSelected(prev.key)
      return
    }
    if (e.key === 'ArrowRight' && row) {
      e.preventDefault()
      if (row.kind === 'node' && row.isDir) {
        const node = roots.find((r) => r.id === row.root)
        if (node && !node.expanded[row.rel]) toggleDirAnimated(row.root, row.rel)
        else {
          const child = rows[index + 1]
          if (child) setSelected(child.key)
        }
      }
      return
    }
    if (e.key === 'ArrowLeft' && row) {
      e.preventDefault()
      if (row.kind === 'node') {
        const node = roots.find((r) => r.id === row.root)
        if (row.isDir && node?.expanded[row.rel]) toggleDirAnimated(row.root, row.rel)
        else {
          const parent = rows
            .slice(0, index)
            .reverse()
            .find(
              (r) =>
                r.kind === 'node' &&
                r.root === row.root &&
                row.rel.startsWith(r.rel + '/'),
            )
          if (parent) setSelected(parent.key)
        }
      }
      return
    }
    // Enter follows Finder: it renames the selection (whole name selected),
    // while opening is left to ⌘↵ (tree.open), single click and double click.
    if (e.key === 'Enter' && row) {
      e.preventDefault()
      if (row.kind === 'node') setRenaming({ root: row.root, rel: row.rel })
      else openRow(row)
      return
    }

  }

  if (roots.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-sm text-muted">{t('explorer.empty')}</p>
        <button
          onClick={() => void openFolderDialog()}
          className="rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg"
        >
          {t('explorer.openFolder')}
        </button>
      </div>
    )
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        data-shortcut-tree
        ref={containerRef}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          cancelPendingCenter()
          // Do not cancel a running FLIP before the row's click is committed. Pressing blank space
          // still stops motion immediately; an accepted row action cancels after click dispatch.
          if (!(e.target as HTMLElement).closest('.tree-row')) cancelTreeMotion()
        }}
        onWheel={() => {
          cancelPendingCenter()
          cancelTreeMotion()
          markUserScrolling()
        }}
        onScroll={(e) => {
          cancelTreeMotion()
          const top = e.currentTarget.scrollTop
          // A vertical scroll that we did not request wins over a pending reveal.
          if (pendingCenter.current && Math.abs(top - latestScrollTop.current) > 0.5) cancelPendingCenter()
          // A user scroll wins over a pending reveal/follow that could not find its row yet.
          if (activeKey && followed.current !== activeKey) followed.current = activeKey
          if (selected && followedSelection.current !== selected) followedSelection.current = selected
          markScrolling()
          syncScrollTop(top)
        }}
        className="tree-pane min-h-0 flex-1 overflow-x-auto overflow-y-auto outline-none"
      >
        <div style={{ height: rows.length * ROW_H, position: 'relative' }}>
          {visible.map((row, i) => {
            const top = (start + i) * ROW_H
            const mark =
              row.kind === 'node'
                ? row.isDir
                  ? chainMark(marks, row.root, row.start, row.rel)
                  : marks.files.get(`${row.root}:${row.rel}`)
                : undefined
            // A merged row's name is the whole chain (`com/lm/base`), so the icon and the rename box follow
            // the deepest folder's own name
            const baseName = row.kind === 'node' ? basename(row.rel) : row.label

            const isOpen = row.kind === 'node' && row.isDir && Boolean(roots.find((r) => r.id === row.root)?.expanded[row.rel])
            // 6px of the old horizontal inset moved into the padding: the row itself now spans the full
            // X axis while the indentation and label keep their previous position.
            const paddingLeft = 6 + 4 + (row.kind === 'more' ? row.depth + 1 : row.depth) * INDENT + 12

            return (
              <div
                key={rowAnchorKey(row)}
                style={{
                  position: 'absolute',
                  top,
                  // Selection spans the scrollable width with a small end inset, so short rows stop before
                  // the pane edge while long names still extend the content width for horizontal scrolling.
                  left: 0,
                  width: 'max-content',
                  // --tree-row-fill is the pane's scrollable width in px (see publishRowFillWidth)
                  minWidth: 'var(--tree-row-fill, 100%)',
                  height: ROW_H,
                  paddingLeft,
                }}
                data-selected={selected === row.key}
                data-tree-row-key={rowAnchorKey(row)}
                data-tree-row-root={row.kind === 'node' ? row.root : undefined}
                data-tree-row-rel={row.kind === 'node' ? row.rel : undefined}
                /* Folder rows accept a dragged file / folder (move): resolved by lib/fileDragState via elementFromPoint */
                data-drop-dir={row.kind === 'node' && row.isDir ? 'true' : undefined}
                data-drop-root={row.kind === 'node' && row.isDir ? row.root : undefined}
                data-drop-rel={row.kind === 'node' && row.isDir ? row.rel : undefined}
                onPointerDown={(e) => {
                  const target = e.target as HTMLElement
                  // A moving virtual row must keep the browser's click target until pointerup. Capture
                  // only primary presses outside real controls so rename inputs keep their own selection.
                  if (e.button === 0 && !target.closest('button, input')) {
                    e.currentTarget.setPointerCapture?.(e.pointerId)
                  }
                  // Rows can be dragged: a file opens in a pane / moves into a folder, a folder only moves
                  if (row.kind !== 'node') return
                  // Do not start a drag from the expand arrow or the rename input
                  if (target.closest('button, input, [data-tree-chevron]')) return
                  setSelected(row.key)
                  beginFilePointerDrag(
                    e,
                    {
                      root: row.root,
                      rel: row.rel,
                      name: row.name,
                      isDir: row.isDir,
                      isSymlink: row.isSymlink,
                    },
                    {
                      // Released over a folder row: move the file there instead of opening it
                      onDropDir: (target) => {
                        void moveEntry(row.root, row.rel, target.rel).then((to) => {
                          if (to) useTabs.getState().onRenamed(row.root, row.rel, to)
                        })
                      },
                    },
                  )
                }}
                onPointerUp={releaseRowPointerCapture}
                onPointerCancel={releaseRowPointerCapture}
                onLostPointerCapture={releaseRowPointerCapture}
                onClick={(e) => {
                  // Files keep their first-click/double-click promotion split. Directories toggle on
                  // every click, including a quick second click that immediately reverses the first.
                  if (e.detail > 1 && (row.kind !== 'node' || !row.isDir || row.isSymlink)) return
                  // The last gesture was a drag: do not open the row again on release
                  if (wasFileDragJustFinished()) return
                  setSelected(row.key)
                  openRow(row)
                }}
                onDoubleClick={() => {
                  if (row.kind !== 'node' || row.isDir || row.isSymlink) return
                  const store = useTabs.getState()
                  const open = store.tabs.find(
                    (tab) => tab.kind === 'file' && !tab.external && tab.root === row.root && tab.rel === row.rel,
                  )
                  if (open) store.promoteTab(open.id)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  if (row.kind !== 'node') return
                  setSelected(row.key)
                  setMenu({
                    x: e.clientX,
                    y: e.clientY,
                    root: row.root,
                    rel: row.rel,
                    isDir: row.isDir,
                    isSymlink: row.isSymlink,
                  })
                }}
                className={`tree-row group relative flex cursor-pointer items-center gap-1.5 pr-2 text-sm ${
                  selected === row.key ? 'text-fg' : 'text-fg/90'
                } ${row.kind === 'more' ? 'text-muted' : ''} ${
                  row.kind === 'node' && row.ignored ? 'opacity-45' : ''
                }`}
              >
                {row.kind === 'node' ? (
                  row.isDir ? (
                    <span data-tree-chevron="true" data-open={isOpen} className="flex shrink-0 items-center">
                      <Icon
                        name="chevron-right"
                        size={13}
                        className="tree-chevron text-muted"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelected(row.key)
                          toggleDirAnimated(row.root, row.rel)
                        }}
                      />
                    </span>
                  ) : (
                    <span className="w-[13px] shrink-0" />
                  )
                ) : (
                  <Icon name="refresh" size={12} className="shrink-0 text-muted" />
                )}

                {row.kind === 'node' ? (
                  // Directory rows pass the full rel: folder chains (".agents/skills") resolve their
                  // icon per segment, so a compacted chain keeps the icon of its top-most directory
                  <FileIcon name={row.isDir ? row.rel : baseName} isDir={row.isDir} isOpen={isOpen} size={16} />
                ) : null}

                {renaming && row.kind === 'node' && renaming.root === row.root && renaming.rel === row.rel ? (
                  <RenameInput
                    initial={baseName}
                    onDone={(value) => {
                      const target = renaming
                      setRenaming(null)
                      if (value && value !== baseName && target) {
                        void useWorkspace
                          .getState()
                          .renameEntry(target.root, target.rel, value)
                          .then((to) => {
                            if (to) {
                              useTabs.getState().onRenamed(target.root, target.rel, to)
                              setSelected(`${target.root}:${to}`)
                              containerRef.current?.focus()
                            }
                          })
                      }
                    }}
                  />
                ) : (
                  <span
                    data-tree-label="true"
                    className={`whitespace-nowrap ${row.kind === 'node' && row.isDir ? 'font-medium' : ''} ${
                      mark ? MARK_CLASS[mark] : ''
                    }`}
                  >
                    {row.kind === 'more' ? row.label : row.name}
                  </span>
                )}

                {row.kind === 'node' && row.isDir && mark ? (
                  // Rows span the full scrollable width for their tint, so keep the dot sticky at the
                  // visible right edge instead of letting a long row elsewhere push it off-screen.
                  <span
                    data-tree-mark="true"
                    style={{ position: 'sticky', right: 8 }}
                    className="tree-row-mark ml-auto flex shrink-0 items-center self-stretch"
                  >
                    <span
                      className={`h-[6px] w-[6px] shrink-0 rounded-full ${DOT_CLASS[mark]}`}
                      aria-hidden="true"
                    />
                  </span>
                ) : null}

                </div>
            )
          })}
        </div>

        {rows.length === 0 && (allCollapsed || !rootLoaded) ? (
          <div className="px-4 py-6 text-center text-xs text-muted">
            {allCollapsed ? (
              <button
                type="button"
                onClick={() => {
                  for (const root of roots) if (root.collapsed) toggleRootCollapsed(root.id)
                }}
                className="rounded-[var(--r-row)] px-2 py-1 transition-colors duration-fast hover:bg-hover hover:text-fg"
              >
                {t('explorer.collapsed')}
              </button>
            ) : (
              t('explorer.reading')
            )}
          </div>
        ) : null}
      </div>

      <div
        ref={motionOverlayRef}
        className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
        aria-hidden="true"
      />

      <div
        ref={scrollbarsRef}
        className="tree-scrollbars"
        data-active="false"
        data-axis-x="false"
        data-axis-y="false"
        aria-hidden="true"
      >
        <div ref={scrollbarYRef} className="tree-scrollbar-y" />
        <div ref={scrollbarXRef} className="tree-scrollbar-x" />
      </div>

      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={
            [
                  ...(agentEnabled && !menu.isSymlink
                    ? [
                        {
                          label: t('commands.agent.ask'),
                          shortcut: agentKeys || undefined,
                          onClick: () =>
                            useAgent.getState().newChat(menu.root, [
                              { rel: menu.rel || '.', isDir: menu.isDir },
                            ]),
                        },
                      ]
                    : []),
                  ...(menu.isDir ? [{
                    label: t('explorer.openTerminalHere'),
                    onClick: () => useTerminal.getState().open(menu.root, menu.rel),
                  }] : []),
                  ...((agentEnabled && !menu.isSymlink) || menu.isDir ? [{ type: 'separator' as const }] : []),
                  ...(menu.isDir
                    ? ([
                        { label: t('explorer.newFile'), onClick: () => void newEntry(menu.root, menu.rel, 'file') },
                        { label: t('explorer.newFolder'), onClick: () => void newEntry(menu.root, menu.rel, 'dir') },
                        { type: 'separator' },
                        { label: t('explorer.searchInFolder'), onClick: () => searchInFolder(menu.root, menu.rel) },
                        { label: t('explorer.addToFolderSearch'), onClick: () => searchInFolder(menu.root, menu.rel, 'add') },
                        { type: 'separator' },
                      ] as MenuItem[])
                    : []),
                  { label: t('explorer.rename'), shortcut: renameKeys, onClick: () => setRenaming({ root: menu.root, rel: menu.rel }) },
                  { label: t('common.delete'), shortcut: deleteKeys, danger: true, onClick: () => void deleteEntryFlow(menu.root, menu.rel) },
                  { type: 'separator' },
                  { label: t(revealInFileManagerKey()), onClick: () => void revealEntry(menu.root, menu.rel) },
                  {
                    label: t('explorer.copyRelativePath'),
                    onClick: () => void copyText(menu.rel, t('explorer.copyRelativePath')),
                  },
                  {
                    label: t('explorer.copyAbsolutePath'),
                    onClick: () =>
                      void copyText(
                        `${menu.root.replace(/\/+$/, '')}/${menu.rel}`,
                        t('explorer.copyAbsolutePath'),
                      ),
                  },
                  {
                    label: t('explorer.copyName'),
                    onClick: () => void copyText(basename(menu.rel), t('explorer.copyName')),
                  },
                ] as MenuItem[]
          }
        />
      ) : null}
    </div>
  )
}


function RenameInput({ initial, onDone }: { initial: string; onDone: (value: string | null) => void }) {
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  const submittedRef = useRef(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    // Select the whole name for both files and directories: renaming usually replaces it entirely,
    // and stopping before the extension would leave a ".ts" tail in the box.
    el.select()
  }, [initial])

  const finish = (next: string | null) => {
    if (submittedRef.current) return
    submittedRef.current = true
    onDone(next)
  }

  return (
    <input
      ref={ref}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish(value.trim())}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Enter') {
          e.preventDefault()
          finish(value.trim())
        } else if (e.key === 'Escape') {
          e.preventDefault()
          finish(null)
        }
      }}
      className="min-w-[100px] flex-1 rounded-[4px] border border-accent bg-bg px-1 py-[1px] text-sm outline-none"
    />
  )
}

/** Active project identity for the navigation rail slot, centered on the activity-bar icon axis below. */
export function ProjectBadge() {
  const roots = useWorkspace((s) => s.roots)
  const activeRootId = useWorkspace((s) => s.activeRootId)
  const root = roots.find((r) => r.id === activeRootId) ?? roots[0] ?? null
  return root ? <ProjectChrome root={root} /> : null
}

/** Project identity plus Explorer-only header actions. */
export function ExplorerHeader({ showExplorerActions = true }: { showExplorerActions?: boolean }) {
  const t = useT()
  const roots = useWorkspace((s) => s.roots)
  const activeRootId = useWorkspace((s) => s.activeRootId)
  const refreshTree = useWorkspace((s) => s.refreshTree)
  const collapseAll = useWorkspace((s) => s.collapseAll)
  const expandAll = useWorkspace((s) => s.expandAll)
  const toggleRootCollapsed = useWorkspace((s) => s.toggleRootCollapsed)
  const showHidden = useSettings((s) => s.showHidden)
  const [expanding, setExpanding] = useState(false)
  const [projectMenu, setProjectMenu] = useState<{ root: string; x: number; y: number } | null>(null)
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number } | null>(null)
  const headerChevronRef = useRef<HTMLSpanElement>(null)
  const root = roots.find((r) => r.id === activeRootId) ?? roots[0] ?? null
  const treeMotion = useFileTreeMotion()

  useEffect(() => {
    if (!showExplorerActions) setHeaderMenu(null)
  }, [showExplorerActions])

  // With any subdirectory expanded we treat the tree as expanded and switch the button to "collapse all"
  const expandedCount = root
    ? Object.keys(root.expanded).filter((key) => key && root.expanded[key]).length
    : 0
  const isExpanded = Boolean(root && !root.collapsed && expandedCount > 0)

  const toggleAll = async () => {
    if (!root || expanding) return
    if (isExpanded) {
      collapseAll()
      return
    }
    setExpanding(true)
    try {
      await expandAll(root.id, showHidden)
    } finally {
      setExpanding(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {projectMenu ? <ProjectMenu {...projectMenu} onClose={() => setProjectMenu(null)} /> : null}
      {showExplorerActions && headerMenu ? (
        <ContextMenu
          x={headerMenu.x}
          y={headerMenu.y}
          onClose={() => setHeaderMenu(null)}
          items={[
            { label: t('explorer.refreshTip'), icon: 'refresh', onClick: () => void refreshTree() },
            {
              label: isExpanded ? t('explorer.collapseAll') : t('explorer.expandAll'),
              icon: isExpanded ? 'collapse' : 'expand',
              onClick: () => void toggleAll(),
              disabled: expanding,
            },
          ]}
        />
      ) : null}
      {/* Project name: the tree's root row is gone, so this doubles as the whole tree's collapse toggle */}
      <button
        type="button"
        onClick={() => {
          if (!root) return
          const chevron = headerChevronRef.current?.querySelector<SVGElement>('.tree-chevron')
          if (treeMotion && typeof chevron?.animate === 'function') {
            const opening = root.collapsed
            chevron.animate(opening
              ? [{ transform: 'rotate(0deg)' }, { transform: 'rotate(90deg)' }]
              : [{ transform: 'rotate(90deg)' }, { transform: 'rotate(0deg)' }],
            { duration: opening ? FILE_TREE_MOTION_OPEN_MS : FILE_TREE_MOTION_CLOSE_MS, easing: FILE_TREE_MOTION_EASE })
          }
          runFileTreeMotion(() => toggleRootCollapsed(root.id), root.collapsed)
        }}
        onDoubleClick={() => { if (root) void openProjectDirectory(root.id) }}
        onContextMenu={event => { event.preventDefault(); setHeaderMenu(null); if (root) setProjectMenu({ root: root.id, x: event.clientX, y: event.clientY }) }}
        data-tip={root?.id ?? t('app.project')}
        data-tip-side="bottom"
        aria-label={t('explorer.toggleProjectAria')}
        className="flex min-w-0 items-center gap-1 rounded-[var(--r-control)] px-1.5 py-1 text-left text-sm font-medium text-fg/90 transition-colors duration-fast hover:bg-hover hover:text-fg"
      >
        <span data-explorer-project-label className="min-w-0 truncate">{root?.name ?? t('explorer.noProject')}</span>
        {root ? (
          <span ref={headerChevronRef} data-tree-chevron="true" data-open={!root.collapsed} className="flex shrink-0 items-center">
            <Icon name="chevron-right" size={12} className="tree-chevron shrink-0 text-muted" />
          </span>
        ) : null}
      </button>

      {showExplorerActions ? (
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <HeaderButton icon="plus" tip={t('explorer.newFileTip')} onClick={() => void newEntry(root?.id ?? null, '', 'file')} disabled={!root} />
          <HeaderButton
            icon="folder-plus"
            tip={t('explorer.newFolderTip')}
            onClick={() => void newEntry(root?.id ?? null, '', 'dir')}
            disabled={!root}
          />
          <HeaderButton
            icon="folder-open"
            tip={t('project.openDirectory')}
            onClick={() => { if (root) void openProjectDirectory(root.id) }}
            disabled={!root}
          />
          <HeaderButton
            icon="more"
            tip={t('explorer.moreActions')}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              setProjectMenu(null)
              setHeaderMenu({ x: rect.right - 190, y: rect.bottom + 4 })
            }}
            disabled={!root}
          />
        </div>
      ) : null}
    </div>
  )
}

export function HeaderButton({
  icon,
  tip,
  onClick,
  disabled,
  className,
}: {
  icon: IconName
  tip: string
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      data-tip={tip}
      data-tip-side="bottom"
      aria-label={tip}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-6 w-6 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent ${className ?? ''}`}
    >
      <Icon name={icon} size={16} />
    </button>
  )
}
