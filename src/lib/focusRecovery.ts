import { useGit } from '../store/git'
import { useTabs } from '../store/tabs'
import { useFileIndex } from '../store/fileIndex'
import { useWorkspace } from '../store/workspace'

/** Avoid rebuilding the explorer after a quick focus bounce (dialog, menu, copy/paste). */
export const FOCUS_RECOVERY_MS = 1500

let blurredAt: number | null = null

export function noteWindowBlur(now = Date.now()): void {
  blurredAt = now
}

/**
 * Window focus is a recovery path for missed watcher events. Status refreshes on every focus; open
 * files and the active explorer are reconciled only after the window was really in the background.
 */
export function recoverAfterFocus(now = Date.now()): void {
  const awayFor = blurredAt === null ? 0 : now - blurredAt
  blurredAt = null
  // Ignore the idle-poll opt-out: focus must recover missed local changes.
  void useGit.getState().refresh(undefined, false, true)
  if (awayFor < FOCUS_RECOVERY_MS) return

  const workspace = useWorkspace.getState()
  const git = useGit.getState()
  for (const root of workspace.roots) {
    git.invalidateBranches(root.id)
    useFileIndex.getState().invalidate(root.id)
    void useTabs.getState().refreshFromDisk(root.id)
  }
  if (workspace.activeRootId) {
    void workspace.refreshTree(workspace.activeRootId, { quiet: true })
  }
}
