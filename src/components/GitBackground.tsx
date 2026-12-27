import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useGit } from '../store/git'
import { useWorkspace } from '../store/workspace'
import { budget } from '../lib/memoryBudget'
import { useMemoryProfile } from '../lib/useMemoryProfile'

/** One timer or one outstanding sweep. Visibility changes never start overlapping reads. */
function scheduleSweep(mode: 'fetch' | 'poll', interval: number, visit: (root: string) => Promise<unknown>) {
  let disposed = false
  let running = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let due = Date.now() + interval
  const active = () => !disposed && document.visibilityState === 'visible' &&
    (mode === 'poll' || document.hasFocus())

  const hide = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const schedule = () => {
    if (!active()) return hide()
    if (running || timer !== undefined) return
    // Focus recovery already refreshes local status on return. Preserve the remote deadline.
    timer = setTimeout(run, mode === 'poll' ? interval : Math.max(0, due - Date.now()))
  }

  const run = async () => {
    timer = undefined
    running = true
    try {
      for (const root of useWorkspace.getState().roots) {
        if (!active()) break
        const git = useGit.getState()
        const preferences = git.projectPreferences[root.id] ?? git.preferences
        const enabled = mode === 'fetch' ? preferences.backgroundFetch : preferences.autoRefresh
        if (root.isGitRepo && enabled && !git.busy && !git.isIndexPending(root.id)) await visit(root.id)
      }
    } finally {
      running = false
      due = Date.now() + interval
      schedule()
    }
  }

  document.addEventListener('visibilitychange', schedule)
  if (mode === 'fetch') {
    window.addEventListener('blur', hide)
    window.addEventListener('focus', schedule)
  }
  schedule()
  return () => {
    disposed = true
    hide()
    document.removeEventListener('visibilitychange', schedule)
    window.removeEventListener('blur', hide)
    window.removeEventListener('focus', schedule)
  }
}

/** One lazy serial remote sweep per visible window; no timer when disabled. */
export function GitBackground() {
  const memoryProfile = useMemoryProfile()
  const roots = useWorkspace((s) => s.roots)
  const projectPreferences = useGit((s) => s.projectPreferences)
  const fallback = useGit((s) => s.preferences.backgroundFetch)
  const autoRefreshFallback = useGit((s) => s.preferences.autoRefresh)
  const enabled = roots.some(
    (root) => root.isGitRepo && (projectPreferences[root.id]?.backgroundFetch ?? fallback),
  )
  const pollEnabled = roots.some(
    (root) => root.isGitRepo && (projectPreferences[root.id]?.autoRefresh ?? autoRefreshFallback),
  )
  const rootKey = roots.map((root) => `${root.id}:${root.isGitRepo}`).join('|')
  useEffect(() => {
    for (const root of roots)
      if (root.isGitRepo) void useGit.getState().loadProjectPreferences(root.id)
  }, [rootKey])
  useEffect(() => {
    let disposed = false,
      stop: (() => void) | undefined
    void useGit.getState().loadPreferences()
    const reload = () => {
      const git = useGit.getState()
      void git.loadPreferences(true)
      for (const root of useWorkspace.getState().roots)
        if (root.isGitRepo) {
          void git.loadIdentity(root.id, true)
          void git.loadProjectPreferences(root.id, true)
        }
    }
    void listen('git:config-changed', reload)
      .then((unlisten) => {
        if (disposed) unlisten()
        else stop = unlisten
      })
      .catch(() => {})
    // Manual config edits are picked up on the next window focus too.
    window.addEventListener('focus', reload)
    return () => {
      disposed = true
      stop?.()
      window.removeEventListener('focus', reload)
    }
  }, [])
  useEffect(() => {
    if (!enabled) return
    let disposed = false
    let watcher: typeof import('../store/watcher') | null = null
    void import('../store/watcher')
      .then((mod) => {
        if (!disposed) watcher = mod
      })
      .catch(() => {})
    const stop = scheduleSweep('fetch', budget.gitFetchInterval(), async root => {
      const currentWatcher = watcher
      currentWatcher?.beginGitMetadataTransition(root)
      try {
        await useGit.getState().fetch(root, true)
      } finally {
        currentWatcher?.endGitMetadataTransition(root)
      }
    })
    return () => {
      disposed = true
      stop()
    }
  }, [enabled, memoryProfile])
  useEffect(() => {
    if (!pollEnabled) return
    // Visible unfocused windows still need badges for edits in a side-by-side terminal.
    return scheduleSweep('poll', budget.gitPollInterval(), root => useGit.getState().refresh(root))
  }, [pollEnabled, memoryProfile])
  return null
}
