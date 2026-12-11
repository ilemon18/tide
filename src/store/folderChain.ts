import { create } from 'zustand'
import { api } from '../lib/ipc'
import { isUnder } from '../lib/paths'

/**
 * Folder compaction cache (see settings.compactFolders).
 *
 * A folder that holds no files (only one subfolder) is a wasted row: the chain shrinks to one line.
 * Resolving that chain means descending until it branches, which is done by one backend command so
 * a visible row costs a single round-trip (reading level by level from the frontend would spawn a
 * `git check-ignore` subprocess per level and blow the tree's performance budget).
 *
 * Results are cached per `root:rel` and only recomputed when something above that folder changed.
 */

/** Matches the backend cap: deep enough for `java/com/company/product/module/...` trees */
export const MAX_CHAIN_DEPTH = 16
/** Parallel probes: one per visible folder, but no burst of 30 calls at once */
const CONCURRENCY = 4

const keyOf = (root: string, rel: string) => `${root}:${rel}`

type QueueItem = { id: number; root: string; rel: string; showHidden: boolean }

/** Queued / running probes, so a row rendered several times only asks once */
const inFlight = new Set<string>()
/** Probes that failed (browser dev mode / unreadable folder): no retry until something invalidates them */
const failed = new Set<string>()
/** Invalidated entries remain visible until their replacement is ready. */
const stale = new Set<string>()
/** One-shot completions for `prime`, so a level can commit once its visible chains are known. */
const waiters = new Map<string, Set<() => void>>()

const settle = (key: string) => {
  const pending = waiters.get(key)
  if (!pending) return
  waiters.delete(key)
  for (const done of pending) done()
}

/**
 * Latest probe id per key. A probe started before an invalidate can come back afterwards with the old
 * shape; comparing ids drops that late answer instead of writing it over the fresh one.
 */
const latest = new Map<string, number>()
let nextId = 1
let queue: QueueItem[] = []
let active = 0

type FolderChainStore = {
  /** `${root}:${rel}` -> deepest rel of its single-child chain (rel itself when it already branches) */
  chains: Record<string, string>
  revision: number
  /** Ask for a chain (cache hit queues nothing) */
  resolve: (root: string, rel: string, showHidden: boolean) => void
  /**
   * Wait until every listed chain has a cached or failed answer. Rows for a newly loaded level use this
   * before committing, so folder compaction never paints the plain row first and merges it a frame later.
   */
  prime: (root: string, rels: string[], showHidden: boolean) => Promise<void>
  /**
   * Mark affected chains stale without dismantling the displayed tree. Ancestors and descendants can
   * change shape; without `rel` invalidate the whole root. Only visible rows revalidate.
   */
  invalidate: (root: string, rel?: string) => void
  /** Remove entries on confirmed deletion / workspace release. */
  forget: (root: string, rel?: string) => void
  reset: () => void
}

export const useFolderChain = create<FolderChainStore>((set, get) => {
  const pump = () => {
    while (active < CONCURRENCY && queue.length > 0) {
      const task = queue.shift()
      if (!task) break
      const key = keyOf(task.root, task.rel)
      if (failed.has(key)) {
        inFlight.delete(key)
        settle(key)
        continue
      }
      active += 1
      void (async () => {
        const current = () => latest.get(key) === task.id
        try {
          const deepest = await api.resolveDirChain(
            task.root,
            task.rel,
            task.showHidden,
            MAX_CHAIN_DEPTH,
          )
          // Outdated answer (the folder changed while probing): let the newer probe decide
          if (!current()) return
          if (!deepest) {
            failed.add(key)
            return
          }
          stale.delete(key)
          // Cache even an unchanged folder: it is what makes the row repaint settle instead of re-probing
          if (get().chains[key] !== deepest) {
            set({ chains: { ...get().chains, [key]: deepest } })
          }
        } catch {
          // Browser dev / folder gone: remember it, otherwise the tree re-probes on every rebuild
          if (current()) failed.add(key)
        } finally {
          if (current()) {
            inFlight.delete(key)
            latest.delete(key)
            settle(key)
          }
          active -= 1
          pump()
        }
      })()
    }
  }

  /** Whether a chain starting at `startRel` is affected by a change at `rel` */
  const affected = (startRel: string, rel: string | undefined) =>
    rel === undefined || rel === '' || isUnder(rel, startRel) || isUnder(startRel, rel)

  return {
    chains: {},
    revision: 0,

    resolve: (root, rel, showHidden) => {
      const key = keyOf(root, rel)
      if ((key in get().chains && !stale.has(key)) || failed.has(key)) {
        settle(key)
        return
      }
      if (inFlight.has(key)) return
      inFlight.add(key)
      const id = nextId++
      latest.set(key, id)
      queue.push({ id, root, rel, showHidden })
      pump()
    },

    prime: (root, rels, showHidden) => {
      const pending: Promise<void>[] = []
      const seen = new Set<string>()
      for (const rel of rels) {
        const key = keyOf(root, rel)
        if (seen.has(key)) continue
        seen.add(key)
        if ((key in get().chains && !stale.has(key)) || failed.has(key)) continue
        pending.push(new Promise<void>((done) => {
          const group = waiters.get(key)
          if (group) group.add(done)
          else waiters.set(key, new Set([done]))
        }))
        get().resolve(root, rel, showHidden)
      }
      return Promise.all(pending).then(() => {})
    },

    invalidate: (root, rel) => {
      const prefix = `${root}:`
      for (const key of Object.keys(get().chains)) {
        if (key.startsWith(prefix) && affected(key.slice(prefix.length), rel)) stale.add(key)
      }
      queue = queue.filter((task) => task.root !== root || !affected(task.rel, rel))
      for (const [key] of [...latest]) {
        if (key.startsWith(prefix) && affected(key.slice(prefix.length), rel)) latest.delete(key)
      }
      for (const set of [inFlight, failed]) {
        for (const key of [...set]) {
          if (key.startsWith(prefix) && affected(key.slice(prefix.length), rel)) set.delete(key)
        }
      }
      // A queued probe may be dropped above without ever reaching its finally; release its waiters.
      for (const key of [...waiters.keys()]) {
        if (key.startsWith(prefix) && affected(key.slice(prefix.length), rel)) settle(key)
      }
      set({ revision: get().revision + 1 })
    },

    forget: (root, rel) => {
      get().invalidate(root, rel)
      const prefix = `${root}:`
      const chains = { ...get().chains }
      let changed = false
      for (const key of Object.keys(chains)) {
        const start = key.slice(prefix.length)
        if (key.startsWith(prefix) && (rel === undefined || rel === '' || isUnder(start, rel))) {
          delete chains[key]
          stale.delete(key)
          changed = true
        }
      }
      if (changed) set({ chains })
    },

    reset: () => {
      queue = []
      inFlight.clear()
      failed.clear()
      latest.clear()
      stale.clear()
      for (const key of [...waiters.keys()]) settle(key)
      set({ chains: {}, revision: get().revision + 1 })
    },
  }
})
