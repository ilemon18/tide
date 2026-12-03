import { api } from './ipc'
import { useGit } from '../store/git'
import { useWorkspace } from '../store/workspace'

export type RepoReconcileOptions = {
  /** Coalesce with watcher/status work instead of reading immediately (agent turn completion). */
  debounce?: boolean
  /** Advance the repository revision even when the status signature is unchanged. */
  touch?: boolean
}

/**
 * Reconcile Git state after an external local event (terminal command, agent turn, focus recovery).
 * A non-repository root is probed only when `.git` now exists, so `git init` is noticed without
 * spawning `git status` for every command in a plain folder.
 */
export function requestRepoReconcile(root: string, options: RepoReconcileOptions = {}): void {
  const project = useWorkspace.getState().roots.find((item) => item.id === root)
  if (!project) return
  const git = useGit.getState()
  if (options.touch) git.touchRepo(root)
  if (project.isGitRepo) {
    git.invalidateBranches(root)
    if (options.debounce) git.scheduleRefresh(root)
    else void git.refresh(root, false, true)
    return
  }
  void api.statFile(root, '.git').then(() => {
    if (!useWorkspace.getState().roots.some((item) => item.id === root)) return
    const current = useGit.getState()
    current.invalidateBranches(root)
    return current.refresh(root, false, true)
  }).catch(() => {})
}
