import { beforeEach, expect, it, vi } from 'vitest'

const { git, tabs, workspace, fileIndex } = vi.hoisted(() => ({
  git: {
    refresh: vi.fn().mockResolvedValue(undefined),
    invalidateBranches: vi.fn(),
  },
  tabs: { refreshFromDisk: vi.fn().mockResolvedValue(undefined) },
  fileIndex: { invalidate: vi.fn() },
  workspace: {
    roots: [{ id: '/repo' }, { id: '/other' }] as Array<{ id: string }>,
    activeRootId: '/repo',
    refreshTree: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('../store/git', () => ({ useGit: { getState: () => git } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => tabs } }))
vi.mock('../store/fileIndex', () => ({ useFileIndex: { getState: () => fileIndex } }))
vi.mock('../store/workspace', () => ({ useWorkspace: { getState: () => workspace } }))

import { FOCUS_RECOVERY_MS, noteWindowBlur, recoverAfterFocus } from './focusRecovery'

beforeEach(() => {
  noteWindowBlur(0)
  recoverAfterFocus(0)
  vi.clearAllMocks()
})

it('always refreshes status but not open files after a quick focus bounce', () => {
  noteWindowBlur(1_000)
  recoverAfterFocus(1_000 + FOCUS_RECOVERY_MS - 1)
  expect(git.refresh).toHaveBeenCalledWith(undefined, false, true)
  expect(git.invalidateBranches).not.toHaveBeenCalled()
  expect(tabs.refreshFromDisk).not.toHaveBeenCalled()
  expect(workspace.refreshTree).not.toHaveBeenCalled()
})

it('recovers open files and the active tree after a real background period', () => {
  noteWindowBlur(1_000)
  recoverAfterFocus(1_000 + FOCUS_RECOVERY_MS)
  expect(git.refresh).toHaveBeenCalledWith(undefined, false, true)
  expect(git.invalidateBranches).toHaveBeenCalledWith('/repo')
  expect(git.invalidateBranches).toHaveBeenCalledWith('/other')
  expect(fileIndex.invalidate).toHaveBeenCalledWith('/repo')
  expect(fileIndex.invalidate).toHaveBeenCalledWith('/other')
  expect(tabs.refreshFromDisk).toHaveBeenCalledWith('/repo')
  expect(tabs.refreshFromDisk).toHaveBeenCalledWith('/other')
  expect(workspace.refreshTree).toHaveBeenCalledWith('/repo', { quiet: true })
})
