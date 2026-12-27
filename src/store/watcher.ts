import { invalidateMarkdownImages } from '../editor/markdownDocs'
import { listen } from '@tauri-apps/api/event'
import { useGit } from './git'
import { useTabs } from './tabs'
import { useWorkspace } from './workspace'
import { useFileIndex, indexHasFile } from './fileIndex'
import { useFolderChain } from './folderChain'
import { dirname, hasPathOrAncestor } from '../lib/paths'

import type { FsChanged } from '../lib/ipc'
import { invalidateVerifications } from './agentVerification'

let ready = false
const diskTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** Paths accumulated within the debounce window: null means recompute all diff tabs under that root */
const diskPaths = new Map<string, string[] | null>()

type WatchTransition = {
  depth: number
  graceTimer?: ReturnType<typeof setTimeout>
  pending?: FsChanged
}
/** Explicit checkout/create refresh owns the watcher work until it finishes, plus one watcher debounce window. */
const branchTransitions = new Map<string, WatchTransition>()
/** A fetch only changes remote-tracking refs: ignore its pure .git event instead of rebuilding the file tree. */
const metadataTransitions = new Map<string, WatchTransition>()
const WATCH_GRACE_MS = 800

function beginTransition(transitions: Map<string, WatchTransition>, root: string): void {
  const current = transitions.get(root)
  if (current) {
    if (current.graceTimer) clearTimeout(current.graceTimer)
    current.graceTimer = undefined
    current.depth += 1
    return
  }
  transitions.set(root, { depth: 1 })
}

function endTransition(transitions: Map<string, WatchTransition>, root: string): void {
  const current = transitions.get(root)
  if (!current) return
  current.depth = Math.max(0, current.depth - 1)
  if (current.depth > 0 || current.graceTimer) return
  if (!ready) {
    transitions.delete(root)
    return
  }
  // The backend batches fs events for 300ms. Keep the last event from repeating work after the explicit
  // refresh has completed or, for a fetch, from rebuilding the tree through its debounce tail.
  current.graceTimer = setTimeout(() => {
    if (transitions.get(root) === current && current.depth === 0) {
      transitions.delete(root)
      if (current.pending) processFsChanged(current.pending)
    }
  }, WATCH_GRACE_MS)
}

export function beginBranchTransition(root: string): void {
  beginTransition(branchTransitions, root)
}

export function endBranchTransition(root: string): void {
  endTransition(branchTransitions, root)
}

export function beginGitMetadataTransition(root: string): void {
  beginTransition(metadataTransitions, root)
}

export function endGitMetadataTransition(root: string): void {
  endTransition(metadataTransitions, root)
}

/** After external changes reload open files on demand; debounced to avoid repeated reads during checkout. No paths means recompute everything under that root. */
function scheduleRefreshFromDisk(root: string, paths?: string[] | null) {
  if (paths == null) {
    // A full refresh overrides previously accumulated incremental paths
    diskPaths.set(root, null)
  } else if (diskPaths.get(root) !== null) {
    const merged = new Set(diskPaths.get(root) ?? [])
    for (const rel of paths) merged.add(rel)
    diskPaths.set(root, [...merged])
  }

  const existing = diskTimers.get(root)
  if (existing) clearTimeout(existing)
  diskTimers.set(
    root,
    setTimeout(() => {
      diskTimers.delete(root)
      const collected = diskPaths.get(root)
      diskPaths.delete(root)
      void useTabs
        .getState()
        .refreshFromDisk(root, collected ? { paths: collected } : undefined)
    }, 400),
  )
}

/**
 * Worktree changes pushed by the backend watcher: git state refreshes at once (350ms debounce); the file tree
 * refreshes only touched expanded dirs; open files are checked by mtime.
 */
export async function setupFsEvents() {
  if (ready) return
  ready = true
  try {
    await listen<FsChanged>('fs:changed', (event) => {
      processFsChanged(event.payload)
    })
  } catch {
    ready = false
  }
}
function processFsChanged(payload: FsChanged) {
  const { root, git, worktree, paths, rescan, ignoreChanged } = payload
  if (worktree || rescan || ignoreChanged) invalidateVerifications(root)
  // checkout/create explicitly rebuild status, branches, tree and open files. Ignore the watcher's
  // duplicate .git/tree batch while that work is active (and through its debounce tail).
  const transition = branchTransitions.get(root)
  if (transition && !rescan && !ignoreChanged && !paths.some(rel => rel === '.gitignore' || rel.endsWith('/.gitignore'))) {
    // Explicit Git refresh covers metadata while active (depth > 0); during the grace tail (depth === 0),
    // queue pure .git events so concurrent terminal Git commands reconcile once grace expires.
    if (worktree || (git && transition.depth === 0)) {
      const previous = transition.pending
      transition.pending = {
        ...payload,
        contentOnly: false,
        git: Boolean(previous?.git) || (git && transition.depth === 0),
        worktree: Boolean(previous?.worktree) || worktree,
        paths: [...new Set([...(previous?.paths ?? []), ...paths])],
        rescan: Boolean(previous?.rescan) || (worktree && paths.length === 0),
      }
    }
    return
  }

  const workspace = useWorkspace.getState()
  const node = workspace.roots.find((r) => r.id === root)
  if (!node) return

  // Fetch updates remote-tracking refs only. Its explicit action already refreshes branches and status,
  // so a pure .git batch must not invalidate folder chains or rebuild the expanded tree. During the
  // grace tail (depth === 0), queue pure .git events so concurrent terminal Git commands still reconcile.
  const metadataTransition = metadataTransitions.get(root)
  const metadataOnly = git && Boolean(metadataTransition)
  if (metadataOnly && !worktree && !rescan && !ignoreChanged) {
    if (metadataTransition && metadataTransition.depth === 0) {
      const previous = metadataTransition.pending
      metadataTransition.pending = {
        ...payload,
        contentOnly: false,
        git: true,
        worktree: Boolean(previous?.worktree),
        paths: [...new Set([...(previous?.paths ?? []), ...paths])],
        rescan: Boolean(previous?.rescan),
      }
    }
    return
  }

  const gitStore = useGit.getState()
  // External Git/worktree changes advance the repository revision even when status's own signature is
  // unchanged (editing an already-modified file) so the graph and its working diff refresh too.
  if (git || worktree || rescan) gitStore.touchRepo(root, git || rescan)
  // Don't call git for non-repo projects: a status run per save is a wasted subprocess. A .git hit must
  // probe once (signal of git init / rm -rf .git in a terminal); refresh() fixes isRepo via the result.
  // Index mutations refresh their own authoritative status when the queue drains. Skipping the watcher's
  // duplicate status here keeps rapid stage/unstage clicks from stacking full git status runs.
  if ((git || rescan || node.isGitRepo) && !gitStore.isIndexPending(root)) gitStore.scheduleRefresh(root)
  if (git || rescan) gitStore.invalidateBranches(root)

  const ignoreRulesChanged = ignoreChanged || paths.some((rel) => rel === '.gitignore' || rel.endsWith('/.gitignore'))
  if (rescan || ignoreRulesChanged || (worktree && paths.length === 0)) {
    // Incomplete event batches and ignore rules require a conservative refresh.
    void workspace.refreshTree(root, { quiet: true })
    useFileIndex.getState().invalidate(root)
  } else if (worktree && !(payload.contentOnly && paths.every(rel =>
    node.tree[dirname(rel)]?.entries.some(entry => entry.path === rel && !entry.isDir && !entry.isSymlink)
  ))) {
    // A checkout can touch many paths at once. Walk cached directories just once, even
    // for directory-only notifications that cover all of their cached descendants.
    const changed = new Set(paths)
    const dirs = new Set(paths.map(dirname))
    for (const dir of Object.keys(node.tree)) {
      if (hasPathOrAncestor(dir, changed)) dirs.add(dir)
    }
    const affected = [...dirs]
    useFolderChain.getState().invalidate(root, affected.length === 1 ? affected[0] : dirs)
    const cached = affected.filter((dir) => Boolean(node.tree[dir]))
    const known = useFileIndex.getState().byRoot[root]
    if (known && paths.some((rel) => !indexHasFile(known, rel))) useFileIndex.getState().invalidate(root)
    void workspace.refreshDirs(root, cached, { quiet: true }).then(() => {
      const latest = useWorkspace.getState().roots.find((item) => item.id === root)
      if (!latest) return
      // A removed file is still in the old quick-open index. Compare directory membership after
      // refresh as well, while ordinary saves keep the index usable.
      if (cached.some((dir) => {
        const before = node.tree[dir]?.entries ?? []
        const after = latest.tree[dir]?.entries ?? []
        return before.length !== after.length || before.some((entry, i) =>
          entry.path !== after[i]?.path || entry.isDir !== after[i]?.isDir)
      })) useFileIndex.getState().invalidate(root)
    })
  }

  if (worktree || rescan) invalidateMarkdownImages(root, rescan || !paths.length ? undefined : paths)

  // .git change = stage / commit / branch switch: recompute diff tabs too;
  // a plain file change recomputes only the diff of that file. A fetch is metadata-only.
  scheduleRefreshFromDisk(root, rescan || (git && !metadataOnly) || (worktree && paths.length === 0) ? undefined : paths)
}
