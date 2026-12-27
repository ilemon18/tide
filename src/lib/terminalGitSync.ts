import { requestRepoReconcile } from './repoReconcile'

/** Let shell output settle before reconciling Git; avoids one status run per output chunk. */
const OUTPUT_IDLE_MS = 450
/** Keep tracking output bursts from a slow command (e.g. git pull, hooks, builds) across quiet pauses. */
const COMMAND_WINDOW_MS = 120_000

const commandAt = new Map<string, number>()
const timers = new Map<string, { root: string; due: number; timer: ReturnType<typeof setTimeout> }>()

function clearTimer(ptyId: string) {
  const entry = timers.get(ptyId)
  if (entry) clearTimeout(entry.timer)
  timers.delete(ptyId)
}

function reconcile(root: string) {
  // A terminal command is a local event: reconcile even when background polling is disabled.
  requestRepoReconcile(root)
}

/** Enter or a pasted newline was sent to this PTY: its next output bursts can change Git state. */
export function noteTerminalCommand(ptyId: string): void {
  if (ptyId) commandAt.set(ptyId, Date.now())
}

/** A command is producing output; extend its idle deadline until the shell becomes quiet. */
export function noteTerminalOutput(ptyId: string, root: string | null): void {
  if (!root) return
  const submittedAt = commandAt.get(ptyId)
  if (submittedAt === undefined) return
  const now = Date.now()
  if (now - submittedAt > COMMAND_WINDOW_MS) {
    commandAt.delete(ptyId)
    clearTimer(ptyId)
    return
  }
  const due = now + OUTPUT_IDLE_MS
  const pending = timers.get(ptyId)
  if (pending) {
    pending.root = root
    pending.due = due
    return
  }
  // Continuous output only moves the deadline. Rearm once per idle interval.
  const idle = () => {
    const remaining = entry.due - Date.now()
    if (remaining > 0) {
      entry.timer = setTimeout(idle, remaining)
      return
    }
    timers.delete(ptyId)
    const activeAt = commandAt.get(ptyId)
    if (activeAt === undefined || Date.now() - activeAt > COMMAND_WINDOW_MS) {
      commandAt.delete(ptyId)
    }
    reconcile(entry.root)
  }
  const entry = { root, due, timer: setTimeout(idle, OUTPUT_IDLE_MS) }
  timers.set(ptyId, entry)
}

/** The shell exited after a submitted command: reconcile immediately instead of waiting for idle. */
export function flushTerminalGit(ptyId: string, root: string | null): void {
  const target = root ?? timers.get(ptyId)?.root ?? null
  clearTimer(ptyId)
  commandAt.delete(ptyId)
  if (target) reconcile(target)
}

/** Terminal teardown/retarget: no callback may retain the old PTY or project. */
export function forgetTerminalGit(ptyId: string): void {
  clearTimer(ptyId)
  commandAt.delete(ptyId)
}
