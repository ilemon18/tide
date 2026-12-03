import { beforeEach, afterEach, expect, it, vi } from 'vitest'

const { refresh, invalidateBranches, workspace } = vi.hoisted(() => ({
  refresh: vi.fn().mockResolvedValue(undefined),
  invalidateBranches: vi.fn(),
  workspace: { roots: [{ id: '/repo', name: 'Repo', isGitRepo: true }] },
}))

vi.mock('../store/git', () => ({ useGit: { getState: () => ({ refresh, invalidateBranches }) } }))
vi.mock('../store/workspace', () => ({ useWorkspace: { getState: () => workspace } }))

import { flushTerminalGit, forgetTerminalGit, noteTerminalCommand, noteTerminalOutput } from './terminalGitSync'

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: true }]
})
afterEach(() => {
  forgetTerminalGit('pty-one')
  forgetTerminalGit('pty-two')
  vi.useRealTimers()
})

it('debounces command output into one Git reconciliation and invalidates the branch cache', () => {
  noteTerminalCommand('pty-one')
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(300)
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(449)
  expect(refresh).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(invalidateBranches).toHaveBeenCalledWith('/repo')
  expect(refresh).toHaveBeenCalledOnce()
  expect(refresh).toHaveBeenCalledWith('/repo', false, true)
})

it('ignores output that was not preceded by a submitted command and skips non-repositories', () => {
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(500)
  expect(refresh).not.toHaveBeenCalled()
  noteTerminalCommand('pty-two')
  noteTerminalOutput('pty-two', '/other')
  vi.advanceTimersByTime(500)
  expect(refresh).not.toHaveBeenCalled()
})

it('flushes on PTY exit and clears pending timers on teardown', () => {
  noteTerminalCommand('pty-one')
  noteTerminalOutput('pty-one', '/repo')
  flushTerminalGit('pty-one', '/repo')
  expect(refresh).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(500)
  expect(refresh).toHaveBeenCalledOnce()

  noteTerminalCommand('pty-two')
  noteTerminalOutput('pty-two', '/repo')
  forgetTerminalGit('pty-two')
  vi.advanceTimersByTime(500)
  expect(refresh).toHaveBeenCalledOnce()
})

it('reconciles again after a slow command pauses longer than the idle debounce and expires after the window', () => {
  noteTerminalCommand('pty-one')
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(450)
  expect(refresh).toHaveBeenCalledTimes(1)

  // Command runs quietly (e.g. git pull or commit hook) then emits completion output.
  vi.advanceTimersByTime(5_000)
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(450)
  expect(refresh).toHaveBeenCalledTimes(2)

  // Once the tracking window expires, unsolicited output no longer triggers refreshes.
  vi.advanceTimersByTime(120_000)
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(500)
  expect(refresh).toHaveBeenCalledTimes(2)
})
