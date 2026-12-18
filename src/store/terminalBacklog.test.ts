// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { setMemoryProfile } from '../lib/memoryBudget'

const mocks = vi.hoisted(() => ({
  listen: vi.fn(),
  data: null as null | ((event: { payload: { id: string; data: string } }) => void),
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('../lib/ipc', () => ({ api: { ptyClose: vi.fn().mockResolvedValue(undefined) }, errorText: String }))
vi.mock('../lib/terminalGitSync', () => ({ flushTerminalGit: vi.fn(), forgetTerminalGit: vi.fn(), noteTerminalOutput: vi.fn() }))
vi.mock('./workspace', () => ({ activeRoot: () => null, useWorkspace: { getState: () => ({ activeRootId: null }) } }))

import { beginPtyOpen, registerPtyHandler, setupPtyEvents, trimTerminalBacklogs } from './terminal'

afterEach(() => setMemoryProfile('normal'))

it('keeps a smaller unmounted PTY backlog and trims an existing one when lightweight mode turns on', async () => {
  mocks.listen.mockImplementation(async (event: string, handler: (event: { payload: { id: string; data: string } }) => void) => {
    if (event === 'pty:data:main') mocks.data = handler
    return () => {}
  })
  await setupPtyEvents()
  const finish = beginPtyOpen()
  const emit = (id: string, data: string) => mocks.data?.({ payload: { id, data } })

  setMemoryProfile('light')
  emit('light-pty', 'x'.repeat(40 * 1024))
  expect(registerPtyHandler('light-pty', vi.fn()).backlog).toHaveLength(32 * 1024)

  setMemoryProfile('normal')
  emit('trimmed-pty', 'y'.repeat(100 * 1024))
  setMemoryProfile('light')
  trimTerminalBacklogs()
  expect(registerPtyHandler('trimmed-pty', vi.fn()).backlog).toHaveLength(32 * 1024)
  finish()
})
