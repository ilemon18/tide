import { useGit } from '../store/git'
import { useWorkspace } from '../store/workspace'

/** Let shell output settle before reconciling Git; avoids one status run per output chunk. */
const OUTPUT_IDLE_MS = 450
/** Keep tracking output bursts from a slow command (e.g. git pull, hooks, builds) across quiet pauses. */
const COMMAND_WINDOW_MS = 120_000

const commandAt = new Map<string, number>()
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

/** Enter or a pasted newline was sent to this PTY: its next output bursts can change Git state. */
export function noteTerminalCommand(ptyId: string): void {
  if (ptyId) commandAt.set(ptyId, Date.now())
}

/** A command is producing output; replace its idle timer until the shell becomes quiet. */
export function noteTerminalOutput(ptyId: string, root: string | null): void {
  if (!root) return
  const submittedAt = commandAt.get(ptyId)
  if (submittedAt === undefined) return
  if (Date.now() - submittedAt > COMMAND_WINDOW_MS) {
    commandAt.delete(ptyId)
    ptyRoots.delete(ptyId)
    clearTimer(ptyId)
    return
  }
  clearTimer(ptyId)
  ptyRoots.set(ptyId, root)
  timers.set(ptyId, setTimeout(() => {
    timers.delete(ptyId)
    ptyRoots.delete(ptyId)
    const activeAt = commandAt.get(ptyId)
    if (activeAt === undefined || Date.now() - activeAt > COMMAND_WINDOW_MS) {
      commandAt.delete(ptyId)
    }
    reconcile(root)
  }, OUTPUT_IDLE_MS))
}

/** The shell exited after a submitted command: reconcile immediately instead of waiting for idle. */
export function flushTerminalGit(ptyId: string, root: string | null): void {
  const target = root ?? ptyRoots.get(ptyId) ?? null
  clearTimer(ptyId)
  ptyRoots.delete(ptyId)
  commandAt.delete(ptyId)
  if (target) reconcile(target)
}

/** Terminal teardown/retarget: no callback may retain the old PTY or project. */
export function forgetTerminalGit(ptyId: string): void {
  clearTimer(ptyId)
  ptyRoots.delete(ptyId)
  commandAt.delete(ptyId)
}
