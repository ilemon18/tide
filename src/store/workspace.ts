import { create } from 'zustand'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { api, errorText, type DeleteMode, type DirEntryInfo, type DirPage, type FavoriteFile, type RecentWorkspace, type Session, type StartTarget } from '../lib/ipc'
import { errorCode } from '../lib/ipc'
import { basename, dirname, isUnder, joinRel, parentChain } from '../lib/paths'
import { useUi } from './ui'
import { useFileIndex } from './fileIndex'
import { useFolderChain } from './folderChain'
import { useSettings } from './settings'
import { budget, feature } from '../lib/memoryBudget'
import { t } from '../i18n'

/** Whether this window is the main one: only main restores the startup session */
function detectPrimaryWindow(): boolean {
  try {
    const label = getCurrentWindow().label
    // No label (vite in a browser / old build): treat it as the main window
    return !label || label === 'main'
  } catch {
    return true
  }
}

export const IS_PRIMARY_WINDOW = detectPrimaryWindow()

const PAGE_SIZE = 200
/** Reveal may skip many pages at once: use the backend's maximum page size to cut round-trips. */
const REVEAL_PAGE_SIZE = 500
/** Guard for "expand all": beyond this depth a large repository is not read whole. Counts are budgeted. */
const MAX_EXPAND_DEPTH = 8
/** Heavy dirs not expanded automatically even without a .gitignore */
const HEAVY_DIRS = new Set([
  '.git',
  'node_modules',
  'target',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  '.turbo',
  '.cache',
  'Pods',
  '.idea',
])

export type DirState = {
  entries: DirEntryInfo[]
  total: number
  hasMore: boolean
  loading: boolean
}

export type RootNode = {
  lifetime?: symbol
  id: string
  name: string
  isGitRepo: boolean
  tree: Record<string, DirState>
  expanded: Record<string, boolean>
  collapsed: boolean
}

/** Target the explorer must expand and select after a breadcrumb click */
export type TreeReveal = {
  root: string
  /** Relative path; '' means the project root node */
  rel: string
  isDir: boolean
  nonce: number
  /** Centre the revealed row in the tree viewport instead of only scrolling it into view */
  center?: boolean
  upper?: boolean
}

export type RevealPathResult = {
  /** The target row is now present in the loaded tree */
  found: boolean
  /** Deepest ancestor that is present; used when the target was deleted or is unreadable */
  fallbackRel: string | null
}

let nextRevealNonce = 1

type WorkspaceStore = {
  roots: RootNode[]
  activeRootId: string | null
  recent: RecentWorkspace[]
  favoriteFiles: FavoriteFile[]
  lastWorkspace: string | null
  loading: boolean
  /** Explorer reveal request (breadcrumb click) */
  treeReveal: TreeReveal | null

  initSession: (launch?: Promise<StartTarget | null>) => Promise<Session | undefined>
  openFolder: (path: string) => Promise<RootNode | null>
  openFolders: (paths: string[]) => Promise<void>
  closeWorkspace: () => Promise<void>
  removeRoot: (rootId: string) => Promise<void>
  /** Remove a recent entry (does not affect already open projects) */
  removeRecent: (path: string) => Promise<void>
  addFavoriteFiles: (paths: string[]) => Promise<void>
  removeFavoriteFile: (path: string) => Promise<void>
  deleteFavoriteFile: (path: string) => Promise<boolean>
  setActiveRoot: (rootId: string) => void
  toggleRootCollapsed: (rootId: string) => void
  /** Sync repo state (git init / rm -rf .git in a terminal). Returns whether it changed so the caller can reload branches. */
  setGitRepo: (rootId: string, isGitRepo: boolean) => boolean
  requestTreeReveal: (target: Omit<TreeReveal, 'nonce'>) => void
  clearTreeReveal: (nonce: number) => void

  toggleDir: (root: string, rel: string) => Promise<void>
  expandDir: (root: string, rel: string) => Promise<void>
  /**
   * Expand a whole directory chain at once (opening / revealing a file). Fetch in parallel, commit state once:
   * awaiting level by level pops dirs out one after another like a stuttering animation.
   */
  expandChain: (root: string, rels: string[], options?: { silent?: boolean }) => Promise<void>
  /**
   * Load every ancestor page needed to draw `rel`, then expand the chain in one commit. Unlike
   * `expandChain`, this keeps paging until the next path component is found, so a row after the first
   * directory page is still revealable.
   */
  revealPath: (root: string, rel: string, isDir: boolean) => Promise<RevealPathResult>
  loadMore: (root: string, rel: string) => Promise<void>
  /** quiet: background refresh (watcher), no toast on failure, only drop dead dirs from the cache */
  refreshDir: (root: string, rel: string, options?: { quiet?: boolean }) => Promise<void>
  refreshTree: (root?: string, options?: { quiet?: boolean }) => Promise<void>
  refreshDirs: (root: string, rels: string[], options?: { quiet?: boolean }) => Promise<void>
  collapseAll: () => void
  /** Expand all dirs (bounded by dir count / depth, skips .gitignore and heavy dirs) */
  expandAll: (rootId: string, showHidden: boolean) => Promise<void>
  /** Write the layout (roots, expanded folders) now: on quit / hide, so the next start paints the same tree */
  flushSession: () => void

  createEntry: (root: string, dir: string, name: string, kind: 'file' | 'dir') => Promise<string | null>
  renameEntry: (root: string, rel: string, nextName: string) => Promise<string | null>
  /** Drag a file / folder into another folder; returns the new rel, or null when nothing moved */
  moveEntry: (root: string, from: string, toDir: string) => Promise<string | null>
  deleteEntry: (root: string, rel: string, mode: DeleteMode) => Promise<boolean>
  pruneCaches: (options?: { collapse?: boolean; keepRoot?: string; keepRel?: string }) => void
}

/** Concurrency-limited batch run: opening many dirs must not flood IPC at once */
async function mapLimit<T>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor]
      cursor += 1
      await run(item)
    }
  })
  await Promise.all(workers)
}

/**
 * Resolve folder chains for directories in a newly loaded level before its rows are committed. Without
 * this the tree paints the plain folder and merges the chain a frame later (a visible flicker when
 * "Compact empty folders" is on). Refreshes skip this and keep the stale snapshot instead of waiting.
 */
async function primeFolderChains(
  root: string,
  states: DirState[],
  limit = budget.treeChainPrime(),
  hidden?: boolean,
) {
  const settings = useSettings.getState()
  const { compactFolders } = settings
  if (!compactFolders) return
  const showHidden = hidden ?? settings.showHidden

  const rels: string[] = []
  for (const state of states) {
    for (const entry of state.entries) {
      if (rels.length >= limit) break
      if (!entry.isDir || entry.isSymlink) continue
      if (!showHidden && entry.name.startsWith('.')) continue
      rels.push(entry.path)
    }
    if (rels.length >= limit) break
  }
  if (rels.length > 0) await useFolderChain.getState().prime(root, rels, showHidden)
}

function splitRecent(list: RecentWorkspace[], path: string, name: string): RecentWorkspace[] {
  const next = [{ path, name, openedAt: Date.now() }, ...list.filter((r) => r.path !== path)]
  return next.slice(0, 16)
}

/**
 * Keep entries only for the root and expanded dirs. Expanded ones must stay: dropping their cache makes
 * children vanish after collapse and re-expand.
 */
function pruneTree(node: RootNode): RootNode {
  const keys = Object.keys(node.tree)
  if (keys.length <= budget.treeCachedDirs()) return node
  const next: Record<string, DirState> = {}
  for (const rel of keys) {
    if (rel === '' || node.expanded[rel]) next[rel] = node.tree[rel]
  }
  return { ...node, tree: next }
}

export function emptyRoot(id: string, name: string, isGitRepo: boolean): RootNode {
  return { lifetime: Symbol(id), id, name, isGitRepo, tree: {}, expanded: { '': true }, collapsed: false }
}

export const useWorkspace = create<WorkspaceStore>((set, get) => {
  const patchRoot = (rootId: string, patch: (node: RootNode) => RootNode) => {
    const roots = get().roots
    let changed = false
    const next = roots.map((node) => {
      if (node.id !== rootId) return node
      const updated = patch(node)
      if (updated === node) return node
      changed = true
      return pruneTree(updated)
    })
    if (changed) set({ roots: next })
  }

  const directoryVersions = new Map<string, number>()
  const scheduleGitRefresh = (root: string) => {
    if (!get().roots.some((node) => node.id === root && node.isGitRepo)) return
    void import('./git')
      .then(({ useGit }) => useGit.getState().scheduleRefresh(root))
      .catch(() => {})
  }
  const directoryVersion = (root: string, rel: string) => {
    const parents = ['', ...rel.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))]
    return parents.map(path => directoryVersions.get(`${root}:${path}`) ?? 0).join(':')
  }
  const invalidateReads = (root: string, rel = '') => {
    const key = `${root}:${rel}`
    directoryVersions.set(key, (directoryVersions.get(key) ?? 0) + 1)
  }
  type RefreshJob = { pending: Map<string, boolean>; done: Promise<void> }
  const refreshJobs = new Map<string, RefreshJob>()
  const cancelRefresh = (root: string) => { refreshJobs.delete(root); invalidateReads(root) }
  const sameDir = (a: DirState | undefined, b: DirState) =>
    a !== undefined && a.total === b.total && a.hasMore === b.hasMore && a.loading === b.loading &&
    a.entries.length === b.entries.length && a.entries.every((entry, i) => {
      const other = b.entries[i]
      return entry.name === other.name && entry.path === other.path && entry.isDir === other.isDir &&
        entry.isSymlink === other.isSymlink && entry.ignored === other.ignored &&
        entry.size === other.size && entry.mtime === other.mtime
    })

  const stateFromPage = (entries: DirEntryInfo[], page: DirPage): DirState => ({
    entries,
    total: page.total,
    hasMore: page.hasMore,
    loading: false,
  })

  /**
   * Read a directory until `child` is in its loaded prefix. A reveal can target a row thousands of entries
   * down; expandChain only reads the first page, which leaves the row undrawable. If a cached prefix is
   * stale and reaching its end did not find the child, re-read from offset 0 once before giving up.
   */
  const readDirThroughChild = async (
    root: string,
    rel: string,
    child: string | null,
    before: DirState | undefined,
  ): Promise<DirState | null> => {
    const contains = (entries: DirEntryInfo[]) =>
      child !== null && entries.some((entry) => entry.path === child)

    // Already loaded, or a directory reveal only needs its first page and the cache has one.
    if (before && (child === null || contains(before.entries))) return before

    let entries: DirEntryInfo[] = before ? [...before.entries] : []
    let total = before?.total ?? 0
    let hasMore = before?.hasMore ?? true

    const readNext = async () => {
      const page = await api.readDir(root, rel, entries.length, REVEAL_PAGE_SIZE)
      entries.push(...page.entries)
      total = page.total
      hasMore = page.hasMore
      return page
    }

    if (!before) {
      const page = await api.readDir(root, rel, 0, REVEAL_PAGE_SIZE)
      entries = page.entries.slice()
      total = page.total
      hasMore = page.hasMore
      if (child === null || contains(entries)) return stateFromPage(entries, page)
    }

    while (child !== null && hasMore) {
      const page = await readNext()
      if (page.entries.length === 0) break
      if (contains(entries)) return stateFromPage(entries, page)
    }
    if (child === null) return stateFromPage(entries, { entries, total, hasMore, truncated: false })

    // A cached prefix can be stale (new / renamed entry). Re-read the whole listing from the start once.
    if (before) {
      entries = []
      total = 0
      hasMore = true
      let page = await api.readDir(root, rel, 0, REVEAL_PAGE_SIZE)
      entries = page.entries.slice()
      total = page.total
      hasMore = page.hasMore
      while (hasMore) {
        if (contains(entries)) return stateFromPage(entries, page)
        const next = await readNext()
        page = next
        if (next.entries.length === 0) break
      }
      if (contains(entries)) return stateFromPage(entries, page)
    }

    return stateFromPage(entries, { entries, total, hasMore, truncated: false })
  }

  const runRefresh = async (root: string, job: RefreshJob) => {
    const current = () => refreshJobs.get(root) === job && get().roots.some((node) => node.id === root)
    try {
      while (current() && job.pending.size > 0) {
        const requests = [...job.pending]
        job.pending.clear()
        const node = get().roots.find((item) => item.id === root)!
        type Result = { rel: string; version: string; before?: DirState; state?: DirState; missing?: boolean }
        const results: Result[] = []
        await mapLimit(requests, 6, async ([rel, quiet]) => {
          const before = node.tree[rel]
          const version = directoryVersion(root, rel)
          try {
            // Reload every previously visible page, respecting the backend's per-page cap.
            const wanted = Math.max(PAGE_SIZE, before?.entries.length ?? 0)
            const entries: DirEntryInfo[] = []
            let total = 0
            let hasMore = false
            do {
              const page = await api.readDir(root, rel, entries.length, PAGE_SIZE)
              entries.push(...page.entries)
              total = page.total
              hasMore = page.hasMore
              if (page.entries.length === 0) break
            } while (hasMore && entries.length < wanted && current() && !job.pending.has(rel))
            results.push({ rel, version, before, state: { entries, total, hasMore, loading: false } })
          } catch (e) {
            if (!current() || job.pending.has(rel)) return
            if (errorCode(e) === 'io.notFound') results.push({ rel, version, before, missing: true })
            if (!quiet) useUi.getState().toast(errorText(e), 'error')
          }
        })
        if (!current()) break
        const fresh: DirState[] = []
        for (const result of results) {
          if (!result.state || result.missing || result.before) continue
          if (result.rel !== '' && !node.expanded[result.rel]) continue
          if (job.pending.has(result.rel)) continue
          if (directoryVersion(root, result.rel) !== result.version) continue
          fresh.push(result.state)
        }
        await primeFolderChains(root, fresh)
        if (!current()) break
        const missing: string[] = []
        patchRoot(root, (latest) => {
          let tree = latest.tree
          let expanded = latest.expanded
          for (const result of results) {
            const { rel, before, state } = result
            if (directoryVersion(root, rel) !== result.version) continue
            if (latest.expanded !== node.expanded && !latest.expanded[rel]) continue
            if (job.pending.has(rel)) continue // A newer event owns this directory.
            if (latest.tree[rel] !== before) {
              // A collapse may have evicted this cache; never resurrect it. Pagination/expansion wins,
              // but schedule a fresh read so a concurrent filesystem notification is not lost.
              if (latest.tree[rel]) job.pending.set(rel, true)
              continue
            }
            if (!before && rel !== '' && !latest.expanded[rel]) continue
            if (result.missing) {
              if (tree === latest.tree) tree = { ...tree }
              if (expanded === latest.expanded) expanded = { ...expanded }
              for (const dir of Object.keys(tree)) if (rel === '' || dir === rel || dir.startsWith(`${rel}/`)) delete tree[dir]
              for (const dir of Object.keys(expanded)) if (rel === '' || dir === rel || dir.startsWith(`${rel}/`)) delete expanded[dir]
              missing.push(rel)
            } else if (state && !results.some((other) => other.missing && !job.pending.has(other.rel) &&
              latest.tree[other.rel] === other.before && (other.rel === '' || rel.startsWith(`${other.rel}/`))) &&
              !sameDir(tree[rel], state)) {
              if (tree === latest.tree) tree = { ...tree }
              tree[rel] = state
            }
          }
          return tree === latest.tree && expanded === latest.expanded ? latest : { ...latest, tree, expanded }
        })
        for (const rel of missing) useFolderChain.getState().forget(root, rel)
      }
    } finally {
      if (refreshJobs.get(root) === job) refreshJobs.delete(root)
    }
  }

  const saveSession = () => {
    // One project per window. Every project window may write the project-layout session, so the last
    // focused project survives even when the main window was closed first. The editor and chat lists
    // belong to separate per-project files. The backend ignores recent entries here.
    const { roots, recent, activeRootId } = get()
    // Which folders are open, per root: the explorer comes back in its previous shape. Bounded, since each
    // entry costs a directory read on the next start
    const expanded: Record<string, string[]> = {}
    for (const root of roots) {
      expanded[root.id] = Object.keys(root.expanded)
        .filter((rel) => rel !== '')
        .slice(0, budget.treeSavedExpanded())
    }
    api
      .saveSession({
        recent,
        lastWorkspace: roots[0]?.id ?? null,
        roots: roots.map((r) => r.id),
        activeRoot: activeRootId,
        expanded,
      })
      .catch(() => {})
  }

  return {
    roots: [],
    activeRootId: null,
    recent: [],
    favoriteFiles: [],
    lastWorkspace: null,
    loading: false,
    treeReveal: null,

    initSession: async (launch) => {
      try {
        const session = await api.loadSession()
        set({ recent: session.recent ?? [], favoriteFiles: session.favoriteFiles ?? [], lastWorkspace: session.lastWorkspace ?? null })
        // A new window starts empty; only the main window restores the last project
        if (!IS_PRIMARY_WINDOW) return
        // A folder dropped on the Dock icon at launch beats the saved session: open it first so a
        // cold start is one window, not the restored project beside a second project window.
        // Leave Dock opens queued for the normal drain when the CLI owns the main window.
        const explicitRoot = (await launch)?.roots.length
        let startupRoots: string[] = []
        try {
          if (!explicitRoot) startupRoots = await api.takePendingOpenWorkspaces()
        } catch {
          /* older backend or no queued drop */
        }
        // Update restarts preserve the main project even if a secondary window saved last.
        // A null entry represents an editor window without a project.
        const windows = await api.takeUpdateWindows().catch(() => [])
        if (startupRoots.length > 0) {
          const opened = await get().openFolder(startupRoots[0])
          for (const path of startupRoots.slice(1)) {
            try {
              await api.newWindow(path)
            } catch (error) {
              useUi.getState().toast(errorText(error), 'error')
            }
          }
          if (opened) return session
        }
        if (windows.length > 0) {
          const [main, ...others] = windows
          if (main && !explicitRoot) await get().openFolder(main)
          for (const [index, path] of others.entries()) {
            try {
              await api.newWindow(path, path === null, index + 1)
            } catch (error) {
              useUi.getState().toast(errorText(error), 'error')
            }
          }
          return session
        }
        if (explicitRoot) return session
        const roots = session.roots ?? []
        if (roots.length > 0) {
          // Old sessions may hold several roots: prefer activeRoot, else the last one
          const target =
            session.activeRoot && roots.includes(session.activeRoot)
              ? session.activeRoot
              : roots[roots.length - 1]
          await get().openFolder(target)
        }
        return session
      } catch {
        /* No session file on first launch */
      }
    },

    openFolder: async (path) => {
      const existing = get().roots.find((r) => r.id === path)
      if (existing) {
        set({ activeRootId: existing.id })
        // Reopening the same project also moves it to the top of the recent list
        void api
          .rememberRecent(existing.id, existing.name)
          .then((recent) => set({ recent }))
          .catch(() => {})
        return existing
      }
      set({ loading: true })
      try {
        const info = await api.openFolder(path)
        // The session file and Git Actions settings have independent locks. Never overwrite
        // a newer recent-list event from another window with a late IPC response.
        const previousRecent = get().recent
        const remember = api.rememberRecent(info.root, info.name)
          .catch(() => splitRecent(previousRecent, info.root, info.name))
          .then(recent => {
            if (get().recent === previousRecent) set({ recent })
          })
        if (info.isGitRepo) {
          // Migrate path-keyed Actions settings while the original root is still known, so a later
          // folder rename keeps its project environment and trigger bindings.
          try {
            await api.gitActionProjectKey(info.root)
          } catch (error) {
            useUi.getState().toast(errorText(error), 'warning')
          }
        }
        // Single-project mode: a new dir replaces the old root, release its backend grant first
        const oldRootIds: string[] = []
        for (const old of get().roots) {
          if (old.id !== info.root) {
            oldRootIds.push(old.id)
            cancelRefresh(old.id)
            await api.closeFolder(old.id).catch(() => {})
            cancelRefresh(old.id)
            useFolderChain.getState().forget(old.id)
          }
        }
        const node = emptyRoot(info.root, info.name, info.isGitRepo)
        set({
          roots: [node],
          activeRootId: info.root,
          loading: false,
        })
        // Drop the other projects' search indexes on switch, to save memory
        for (const old of oldRootIds) useFileIndex.getState().forget(old)
        // Building the ⌘P index walks the whole tree and keeps every path in memory, so it waits for the
        // first ⌘P instead of riding along with opening a project. Lightweight mode never prebuilds.
        if (feature.eagerFileIndex()) void useFileIndex.getState().ensure(info.root)
        saveSession()
        await Promise.all([get().refreshDir(info.root, ''), remember])
        return node
      } catch (e) {
        set({ loading: false })
        // The project is already open in another window (backend brought it forward): no error dialog
        if (errorCode(e) !== 'workspace.openInOtherWindow') {
          useUi.getState().toast(errorText(e), 'error')
        }
        return null
      }
    },

    openFolders: async (paths) => {
      // Single-project mode keeps only the first dir, others should open in a new window
      if (paths.length === 0) return
      if (paths.length > 1) {
        useUi.getState().toast(t('toast.oneProjectPerWindow'), 'info')
      }
      await get().openFolder(paths[0])
    },

    closeWorkspace: async () => {
      const ids = get().roots.map((r) => r.id)
      for (const id of ids) {
        cancelRefresh(id)
        await api.closeFolder(id).catch(() => {})
        cancelRefresh(id)
        useFileIndex.getState().forget(id)
        useFolderChain.getState().forget(id)
      }
      set({ roots: [], activeRootId: null })
      saveSession()
    },

    removeRoot: async (rootId) => {
      cancelRefresh(rootId)
      await api.closeFolder(rootId).catch(() => {})
      cancelRefresh(rootId)
      useFileIndex.getState().forget(rootId)
      useFolderChain.getState().forget(rootId)
      const roots = get().roots.filter((r) => r.id !== rootId)
      set({
        roots,
        activeRootId: get().activeRootId === rootId ? (roots[0]?.id ?? null) : get().activeRootId,
      })
      saveSession()
    },

    removeRecent: async (path) => {
      const prev = get().recent
      const next = prev.filter((r) => r.path !== path)
      if (next.length === prev.length) return
      set({ recent: next })
      try {
        const list = await api.removeRecent(path)
        set({ recent: list })
      } catch (e) {
        // Roll back on backend write failure, so UI and disk stay consistent
        set({ recent: prev })
        useUi.getState().toast(errorText(e), 'error')
      }
    },

    addFavoriteFiles: async (paths) => {
      if (paths.length === 0) return
      const favoriteFiles = await api.addFavoriteFiles(paths)
      set({ favoriteFiles })
    },

    removeFavoriteFile: async (path) => {
      try {
        const favoriteFiles = await api.removeFavoriteFile(path)
        set({ favoriteFiles })
      } catch (e) {
        useUi.getState().toast(errorText(e), 'error')
      }
    },

    deleteFavoriteFile: async (path) => {
      try {
        const favoriteFiles = await api.deleteFavoriteFile(path)
        set({ favoriteFiles })
        return true
      } catch (e) {
        useUi.getState().toast(errorText(e), 'error')
        return false
      }
    },

    setActiveRoot: (rootId) => {
      if (!get().roots.some((r) => r.id === rootId)) return
      if (get().activeRootId === rootId) return
      set({ activeRootId: rootId })
      saveSession()
    },

    toggleRootCollapsed: (rootId) => {
      patchRoot(rootId, (node) => ({ ...node, collapsed: !node.collapsed }))
    },

    setGitRepo: (rootId, isGitRepo) => {
      const node = get().roots.find((r) => r.id === rootId)
      if (!node || node.isGitRepo === isGitRepo) return false
      patchRoot(rootId, (n) => ({ ...n, isGitRepo }))
      // .gitignore starts / stops applying here: rebuild the ⌘P index and recompute every ignored mark
      // in the tree (else entries that were greyed out stay grey)
      useFileIndex.getState().invalidate(rootId)
      void get().refreshTree(rootId, { quiet: true })
      return true
    },

    requestTreeReveal: (target) => {
      set({ treeReveal: { ...target, nonce: nextRevealNonce++ } })
    },

    clearTreeReveal: (nonce) => {
      if (get().treeReveal?.nonce === nonce) set({ treeReveal: null })
    },

    toggleDir: async (root, rel) => {
      const node = get().roots.find((r) => r.id === root)
      if (!node) return
      const expanded = { ...node.expanded }
      if (expanded[rel]) {
        invalidateReads(root, rel)
        delete expanded[rel]
        // Collapsing drops child dir caches and their expanded marks, else re-expanding the parent shows
        // children as "expanded" with no entries
        const tree = { ...node.tree }
        if (tree[rel]?.loading) tree[rel] = { ...tree[rel], loading: false }
        for (const key of Object.keys(tree)) {
          if (key !== rel && key.startsWith(rel === '' ? '' : rel + '/')) delete tree[key]
        }
        for (const key of Object.keys(expanded)) {
          if (key && key.startsWith(rel === '' ? '' : rel + '/')) delete expanded[key]
        }
        patchRoot(root, (n) => ({ ...n, expanded, tree }))
        return
      }
      expanded[rel] = true
      patchRoot(root, (n) => ({ ...n, expanded }))
      if (!get().roots.find((r) => r.id === root)?.tree[rel]) {
        await get().refreshDir(root, rel)
      }
    },

    expandDir: async (root, rel) => {
      const node = get().roots.find((r) => r.id === root)
      if (!node) return
      // Already expanded with a cache hit: reveal calls this on every file open,
      // short-circuiting avoids rebuilding roots and re-rendering the whole tree
      if (node.expanded[rel] && node.tree[rel]) return
      patchRoot(root, (n) => ({ ...n, expanded: { ...n.expanded, [rel]: true } }))
      if (!node.tree[rel]) await get().refreshDir(root, rel)
    },

    expandChain: async (root, rels, options) => {
      const node = get().roots.find((r) => r.id === root)
      if (!node) return
      // Expanded with a cache hit means nothing to do: reveal runs on every file open,
      // rebuilding roots for it would re-render the whole tree
      const pending = rels.filter((rel) => !node.expanded[rel] || !node.tree[rel])
      if (pending.length === 0) return

      const versions = new Map(pending.map(rel => [rel, directoryVersion(root, rel)]))
      const missing = pending.filter((rel) => !node.tree[rel])
      // Fetch all missing dirs in parallel first (so 2+ levels don't await IPC level by level)
      const loaded: [string, DirState][] = []
      await mapLimit(missing, 4, async (rel) => {
        try {
          const page = await api.readDir(root, rel, 0, PAGE_SIZE)
          loaded.push([
            rel,
            { entries: page.entries, total: page.total, hasMore: page.hasMore, loading: false },
          ])
        } catch (e) {
          // One level unreadable (deleted / no permission): report it like step-by-step expansion, don't block others.
          // Silent on startup restore: a folder deleted while Tide was closed is not worth a toast.
          if (!options?.silent) useUi.getState().toast(errorText(e), 'error')
        }
      })
      if (loaded.length > 0) {
        // The restored file sits in the deepest level: prime that viewport first, then shallower ancestors.
        const deepestFirst = [...loaded].sort((a, b) => b[0].split('/').length - a[0].split('/').length)
        await primeFolderChains(root, deepestFirst.map(([, state]) => state))
      }
      // A new workspace lifetime, collapse, or cache replacement invalidates these reads.
      patchRoot(root, (n) => {
        if (n.lifetime !== node.lifetime) return n
        const expanded = { ...n.expanded }
        for (const rel of pending) {
          if (directoryVersion(root, rel) === versions.get(rel) && n.tree[rel] === node.tree[rel] && (n.tree[rel] || loaded.some(([path]) => path === rel))) expanded[rel] = true
        }
        const tree = { ...n.tree }
        for (const [rel, state] of loaded) if (directoryVersion(root, rel) === versions.get(rel) && n.tree[rel] === node.tree[rel]) tree[rel] = state
        return { ...n, expanded, tree }
      })
    },

    revealPath: async (root, rel, isDir) => {
      const node = get().roots.find((r) => r.id === root)
      if (!node) return { found: false, fallbackRel: null }
      if (!rel) return { found: true, fallbackRel: null }

      const chain = parentChain(rel)
      // A directory target expands itself; a file target expands only its parent.
      const dirs = isDir ? chain : chain.slice(0, -1)
      const requests = dirs.map((dir, index) => ({
        rel: dir,
        child: index + 1 < chain.length ? chain[index + 1] : null,
      }))
      const versions = new Map(requests.map(({ rel: dir }) => [dir, directoryVersion(root, dir)]))
      const loaded = new Map<string, DirState>()

      await mapLimit(requests, 4, async ({ rel: dir, child }) => {
        try {
          const state = await readDirThroughChild(root, dir, child, node.tree[dir])
          if (state) loaded.set(dir, state)
        } catch {
          // FileTree reports an unrevealable target with the existing not-found copy. One unreadable
          // directory must not discard pages already loaded for its siblings.
        }
      })

      // Commit every level together: row-by-row expansion visibly pops in on a deep chain.
      let result: RevealPathResult = { found: false, fallbackRel: null }
      patchRoot(root, (n) => {
        if (n.lifetime !== node.lifetime) return n
        const expanded = { ...n.expanded }
        const tree = { ...n.tree }
        const valid = new Set<string>()
        let changed = false
        for (const { rel: dir } of requests) {
          if (directoryVersion(root, dir) !== versions.get(dir) || n.tree[dir] !== node.tree[dir]) continue
          if (n.tree[dir] || loaded.has(dir)) {
            if (!expanded[dir]) {
              expanded[dir] = true
              changed = true
            }
            valid.add(dir)
          }
        }
        for (const [dir, state] of loaded) {
          if (directoryVersion(root, dir) !== versions.get(dir) || n.tree[dir] !== node.tree[dir]) continue
          if (tree[dir] !== state) {
            tree[dir] = state
            changed = true
          }
        }

        // Walk the chain from the root so a broken ancestor does not produce a misleading fallback.
        let fallbackRel: string | null = null
        for (let i = 0; i + 1 < chain.length; i += 1) {
          const parent = chain[i]
          const child = chain[i + 1]
          if (!valid.has(parent)) break
          const state = tree[parent]
          if (!state?.entries.some((entry) => entry.path === child)) break
          fallbackRel = child
        }
        result = { found: fallbackRel === rel, fallbackRel }
        return changed ? { ...n, expanded, tree } : n
      })

      // A newer reveal for the same target can commit its pages while this one is still reading. The
      // snapshot guard above then discards this copy and would report a false not-found even though the
      // target is already drawable. Accept that state, but never resurrect a chain collapsed meanwhile.
      if (!result.found) {
        const latest = get().roots.find((r) => r.id === root)
        if (latest && latest.lifetime === node.lifetime && dirs.every((dir) => latest.expanded[dir])) {
          const parent = chain[chain.length - 2] ?? ''
          const visible = isDir
            ? Boolean(latest.tree[rel])
            : Boolean(latest.tree[parent]?.entries.some((entry) => entry.path === rel))
          if (visible) result = { found: true, fallbackRel: rel }
        }
      }
      return result
    },

    collapseAll: () => {
      for (const node of get().roots) invalidateReads(node.id)
      // Collapse levels only, keep the root cache: top-level files stay visible instead of
      // a blank tree (which would look like an empty project)
      set({
        roots: get().roots.map((r) => {
          const rootEntries: Record<string, DirState> = r.tree[''] ? { '': r.tree[''] } : {}
          return { ...r, expanded: { '': true }, tree: rootEntries }
        }),
      })
    },

    flushSession: () => saveSession(),

    expandAll: async (rootId, showHidden) => {
      const node = get().roots.find((r) => r.id === rootId)
      if (!node) return

      const expanded: Record<string, boolean> = { ...node.expanded, '': true }
      const tree: Record<string, DirState> = { ...node.tree }
      const freshStates: DirState[] = []
      let expandBudget = budget.treeExpandAllDirs()

      const load = async (rel: string): Promise<DirState | null> => {
        const cached = tree[rel]
        if (cached) {
          if (!freshStates.includes(cached)) freshStates.push(cached)
          return cached
        }
        if (expandBudget <= 0) return null
        expandBudget -= 1
        try {
          const page = await api.readDir(rootId, rel, 0, PAGE_SIZE)
          const state: DirState = {
            entries: page.entries,
            total: page.total,
            hasMore: page.hasMore,
            loading: false,
          }
          tree[rel] = state
          freshStates.push(state)
          return state
        } catch {
          return null
        }
      }

      // Expand level by level: read each level in parallel instead of waiting serially on a big tree
      let frontier: { rel: string; depth: number }[] = [{ rel: '', depth: 0 }]
      while (frontier.length > 0) {
        const latest = get().roots.find(r => r.id === rootId)
        if (!latest || latest.lifetime !== node.lifetime || latest.expanded !== node.expanded || latest.tree !== node.tree) return
        const next: { rel: string; depth: number }[] = []
        await mapLimit(frontier, 6, async ({ rel, depth }) => {
          const state = await load(rel)
          if (!state) return
          // Mark a dir expanded only when its entries really loaded, avoiding "expanded but blank" rows
          expanded[rel] = true
          if (depth >= MAX_EXPAND_DEPTH) return
          for (const entry of state.entries) {
            if (!entry.isDir || HEAVY_DIRS.has(entry.name)) continue
            if (!showHidden && entry.name.startsWith('.')) continue
            if (entry.ignored) continue
            next.push({ rel: entry.path, depth: depth + 1 })
          }
        })
        frontier = next
      }

      await primeFolderChains(rootId, freshStates, budget.treeChainPrime(), showHidden)

      patchRoot(rootId, (n) => {
        if (n.lifetime !== node.lifetime || n.expanded !== node.expanded || n.tree !== node.tree) return n
        return { ...n, collapsed: false, expanded, tree }
      })
    },

    loadMore: async (root, rel) => {
      const refreshing = refreshJobs.get(root)
      if (refreshing) await refreshing.done
      const node = get().roots.find((r) => r.id === root)
      const current = node?.tree[rel]
      if (!node || !current || !current.hasMore || current.loading) return
      const version = directoryVersion(root, rel)
      const loading = { ...current, loading: true }
      patchRoot(root, (n) => ({ ...n, tree: { ...n.tree, [rel]: loading } }))
      try {
        const page = await api.readDir(root, rel, current.entries.length, PAGE_SIZE)
        if (directoryVersion(root, rel) !== version) return
        const appended: DirState = {
          entries: page.entries,
          total: page.total,
          hasMore: page.hasMore,
          loading: false,
        }
        await primeFolderChains(root, [appended])
        if (directoryVersion(root, rel) !== version) return
        const latestNode = get().roots.find((n) => n.id === root)
        if (!latestNode || latestNode.lifetime !== node.lifetime || !latestNode.expanded[rel]) return
        const latest = latestNode.tree[rel]
        if (latest !== loading) {
          // A refresh replaced the prefix while the next page was in flight. Append only to the
          // exact prefix the page was read against; otherwise fulfill the request against fresh data.
          if (latest && latest.entries.length < current.entries.length + page.entries.length) {
            await get().loadMore(root, rel)
          }
          return
        }
        patchRoot(root, (n) => ({
          ...n,
          tree: {
            ...n.tree,
            [rel]: {
              entries: [...current.entries, ...page.entries],
              total: page.total,
              hasMore: page.hasMore,
              loading: false,
            },
          },
        }))
      } catch (e) {
        if (get().roots.find((n) => n.id === root)?.tree[rel] !== loading) return
        patchRoot(root, (n) => ({ ...n, tree: { ...n.tree, [rel]: { ...current, loading: false } } }))
        useUi.getState().toast(errorText(e), 'error')
      }
    },

    refreshDir: (root, rel, options) => get().refreshDirs(root, [rel], options),

    refreshDirs: (root, rels, options) => {
      if (!get().roots.some((node) => node.id === root) || rels.length === 0) return Promise.resolve()
      let job = refreshJobs.get(root)
      if (!job) {
        job = { pending: new Map(), done: Promise.resolve() }
        refreshJobs.set(root, job)
        const queued = job
        // Coalesce all notifications in this turn before starting a bounded batch.
        job.done = Promise.resolve().then(() => runRefresh(root, queued))
      }
      for (const rel of rels) {
        invalidateReads(root, rel)
        const quiet = options?.quiet ?? false
        job.pending.set(rel, job.pending.has(rel) ? job.pending.get(rel)! && quiet : quiet)
      }
      return job.done
    },

    refreshTree: async (root, options) => {
      const targets = root ? get().roots.filter((r) => r.id === root) : get().roots
      await Promise.all(targets.map((node) => {
        useFolderChain.getState().invalidate(node.id)
        const dirs = new Set(['', ...Object.keys(node.tree), ...Object.keys(node.expanded).filter((rel) => node.expanded[rel])])
        return get().refreshDirs(node.id, [...dirs], options)
      }))
    },

    createEntry: async (root, dir, name, kind) => {
      const rel = joinRel(dir, name)
      try {
        await api.createEntry(root, rel, kind)
        useFileIndex.getState().invalidate(root)
        useFolderChain.getState().invalidate(root, dir)
        await get().expandDir(root, dir)
        await get().refreshDir(root, dir)
        scheduleGitRefresh(root)
        return rel
      } catch (e) {
        useUi.getState().toast(errorText(e), 'error')
        return null
      }
    },

    renameEntry: async (root, rel, nextName) => {
      const parent = dirname(rel)
      const to = joinRel(parent, nextName)
      if (to === rel) return rel
      try {
        await api.renameEntry(root, rel, to)
        useFileIndex.getState().invalidate(root)
        useFolderChain.getState().invalidate(root, parent)
        await get().refreshDir(root, parent)
        scheduleGitRefresh(root)
        return to
      } catch (e) {
        useUi.getState().toast(errorText(e), 'error')
        return null
      }
    },

    moveEntry: async (root, from, toDir) => {
      const to = joinRel(toDir, basename(from))
      // Dropped where it already lives, onto itself, or into its own subtree: nothing to do
      if (to === from || dirname(from) === toDir) return null
      if (isUnder(toDir, from)) return null
      try {
        // The backend renames (same device inside one project) under the same path checks as rename_entry
        await api.renameEntry(root, from, to)
      } catch (e) {
        useUi.getState().toast(errorText(e), 'error')
        return null
      }
      useFileIndex.getState().invalidate(root)
      useFolderChain.getState().invalidate(root, dirname(from))
      useFolderChain.getState().invalidate(root, toDir)
      await get().refreshDir(root, dirname(from))
      await get().refreshDir(root, toDir)
      scheduleGitRefresh(root)
      return to
    },

    deleteEntry: async (root, rel, mode) => {
      try {
        await api.deleteEntry(root, rel, mode)
      } catch (e) {
        useUi.getState().toast(errorText(e), 'error')
        return false
      }
      useFileIndex.getState().invalidate(root)
      useFolderChain.getState().invalidate(root, rel)
      // The entry is already gone; a failed directory refresh must not report the delete as failed.
      await get().refreshDir(root, dirname(rel)).catch(() => {})
      scheduleGitRefresh(root)
      return true
    },

    pruneCaches: (options = {}) => {
      const collapse = options.collapse === true
      set({
        roots: get().roots.map((original) => {
          let node = pruneTree(original)
          if (!collapse) return node
          const expandedKeys = Object.keys(node.expanded).filter((rel) => rel && node.expanded[rel])
          const keep = new Set<string>([''])
          if (node.id === options.keepRoot && options.keepRel) {
            for (const rel of parentChain(options.keepRel)) keep.add(rel)
          }
          const limit = Math.max(keep.size, budget.treeExpandedCached())
          for (const rel of expandedKeys.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))) {
            if (keep.size >= limit) break
            keep.add(rel)
          }
          const expanded: Record<string, boolean> = {}
          for (const [rel, open] of Object.entries(node.expanded)) {
            if (!open || rel === '' || keep.has(rel)) expanded[rel] = open
          }
          const tree: Record<string, DirState> = {}
          for (const [rel, state] of Object.entries(node.tree)) if (expanded[rel]) tree[rel] = state
          if (Object.keys(expanded).length === Object.keys(node.expanded).length &&
              Object.keys(tree).length === Object.keys(node.tree).length) return node
          node = { ...node, expanded, tree }
          return node
        }),
      })
    },
  }
})

/** Currently active root */
export function activeRoot(): RootNode | null {
  const { roots, activeRootId } = useWorkspace.getState()
  return roots.find((r) => r.id === activeRootId) ?? roots[0] ?? null
}

export function rootById(id: string | null): RootNode | null {
  if (!id) return null
  return useWorkspace.getState().roots.find((r) => r.id === id) ?? null
}

export function visibleEntries(state: DirState | undefined, showHidden: boolean): DirEntryInfo[] {
  if (!state) return []
  if (showHidden) return state.entries
  return state.entries.filter((e) => !e.name.startsWith('.'))
}

export function displayName(rel: string): string {
  return basename(rel)
}
