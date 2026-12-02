import { useGit } from '../store/git'
import { useWorkspace } from '../store/workspace'

/** Let shell output settle before reconciling Git; avoids one status run per output chunk. */
const OUTPUT_IDLE_MS = 450

const pendingCommands = new Set<string>()
const ptyRoots = new Map<string, string>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()

function clearTimer(ptyId: string) {
  const timer = timers.get(ptyId)
  if (timer) clearTimeout(timer)
  timers.delete(ptyId)
}

function reconcile(root: string) {
  const project = useWorkspace.getState().roots.find(item => item.id === root)
  if (!project?.isGitRepo) return
  const git = useGit.getState()
  git.invalidateBranches(root)
  // A terminal command is a local event: reconcile even when background polling is disabled.
  void git.refresh(root, false, true)
}

/** Enter or a pasted newline was sent to this PTY: its next output burst can change Git state. */
export function noteTerminalCommand(ptyId: string): void {
  if (ptyId) pendingCommands.add(ptyId)
}

/** A command is producing output; replace its idle timer until the shell becomes quiet. */
export function noteTerminalOutput(ptyId: string, root: string | null): void {
  if (!root || !pendingCommands.has(ptyId)) return
  clearTimer(ptyId)
  ptyRoots.set(ptyId, root)
  timers.set(ptyId, setTimeout(() => {
    timers.delete(ptyId)
    ptyRoots.delete(ptyId)
    pendingCommands.delete(ptyId)
    reconcile(root)
  }, OUTPUT_IDLE_MS))
}

/** The shell exited after a submitted command: reconcile immediately instead of waiting for idle. */
export function flushTerminalGit(ptyId: string, root: string | null): void {
  const target = root ?? ptyRoots.get(ptyId) ?? null
  clearTimer(ptyId)
  ptyRoots.delete(ptyId)
  pendingCommands.delete(ptyId)
  if (target) reconcile(target)
}

/** Terminal teardown/retarget: no callback may retain the old PTY or project. */
export function forgetTerminalGit(ptyId: string): void {
  clearTimer(ptyId)
  ptyRoots.delete(ptyId)
  pendingCommands.delete(ptyId)
}
