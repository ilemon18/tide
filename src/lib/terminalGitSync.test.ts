import { beforeEach, afterEach, expect, it, vi } from 'vitest'

const { requestRepoReconcile } = vi.hoisted(() => ({
  requestRepoReconcile: vi.fn(),
}))

vi.mock('./repoReconcile', () => ({ requestRepoReconcile }))

import { flushTerminalGit, forgetTerminalGit, noteTerminalCommand, noteTerminalOutput } from './terminalGitSync'

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})
afterEach(() => {
  forgetTerminalGit('pty-one')
  forgetTerminalGit('pty-two')
  vi.useRealTimers()
})

it('debounces command output into one repository reconciliation', () => {
  noteTerminalCommand('pty-one')
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(300)
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(449)
  expect(requestRepoReconcile).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(requestRepoReconcile).toHaveBeenCalledOnce()
  expect(requestRepoReconcile).toHaveBeenCalledWith('/repo')
})

it('keeps independent idle deadlines for simultaneous log streams', () => {
  noteTerminalCommand('pty-one')
  noteTerminalCommand('pty-two')
  noteTerminalOutput('pty-two', '/second')
  for (let i = 0; i < 10; i++) {
    noteTerminalOutput('pty-one', '/first')
    vi.advanceTimersByTime(100)
  }
  expect(requestRepoReconcile.mock.calls).toEqual([['/second']])
  vi.advanceTimersByTime(350)
  expect(requestRepoReconcile.mock.calls).toEqual([['/second'], ['/first']])
})

it('ignores output that was not preceded by a submitted command', () => {
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(500)
  expect(requestRepoReconcile).not.toHaveBeenCalled()
})

it('flushes on PTY exit and clears pending timers on teardown', () => {
  noteTerminalCommand('pty-one')
  noteTerminalOutput('pty-one', '/repo')
  flushTerminalGit('pty-one', '/repo')
  expect(requestRepoReconcile).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(500)
  expect(requestRepoReconcile).toHaveBeenCalledOnce()

  noteTerminalCommand('pty-two')
  noteTerminalOutput('pty-two', '/repo')
  forgetTerminalGit('pty-two')
  vi.advanceTimersByTime(500)
  expect(requestRepoReconcile).toHaveBeenCalledOnce()
})

it('reconciles again after a slow command pauses longer than the idle debounce and expires after the window', () => {
  noteTerminalCommand('pty-one')
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(450)
  expect(requestRepoReconcile).toHaveBeenCalledTimes(1)

  // Command runs quietly (e.g. git pull or commit hook) then emits completion output.
  vi.advanceTimersByTime(5_000)
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(450)
  expect(requestRepoReconcile).toHaveBeenCalledTimes(2)

  // Once the tracking window expires, unsolicited output no longer triggers refreshes.
  vi.advanceTimersByTime(120_000)
  noteTerminalOutput('pty-one', '/repo')
  vi.advanceTimersByTime(500)
  expect(requestRepoReconcile).toHaveBeenCalledTimes(2)
})
