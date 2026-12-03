import { beforeEach, expect, it, vi } from 'vitest'

const { api, git, workspace } = vi.hoisted(() => ({
  api: { statFile: vi.fn() },
  git: {
    invalidateBranches: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    scheduleRefresh: vi.fn(),
    touchRepo: vi.fn(),
  },
  workspace: { roots: [{ id: '/repo', name: 'Repo', isGitRepo: true }] },
}))

vi.mock('./ipc', () => ({ api }))
vi.mock('../store/git', () => ({ useGit: { getState: () => git } }))
vi.mock('../store/workspace', () => ({ useWorkspace: { getState: () => workspace } }))

import { requestRepoReconcile } from './repoReconcile'

beforeEach(() => {
  vi.clearAllMocks()
  workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: true }]
  api.statFile.mockReset()
})

it('invalidates branches and refreshes a known repository immediately', () => {
  requestRepoReconcile('/repo')
  expect(git.invalidateBranches).toHaveBeenCalledWith('/repo')
  expect(git.refresh).toHaveBeenCalledWith('/repo', false, true)
  expect(api.statFile).not.toHaveBeenCalled()
})

it('probes .git before promoting a root that may have just become a repository', async () => {
  workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: false }]
  api.statFile.mockResolvedValue({ size: 0, mtime: 1 })
  requestRepoReconcile('/repo')
  await vi.waitFor(() => expect(git.refresh).toHaveBeenCalledWith('/repo', false, true))
  expect(api.statFile).toHaveBeenCalledWith('/repo', '.git')
  expect(git.invalidateBranches).toHaveBeenCalledWith('/repo')
})

it('does not run git for a plain folder without .git', async () => {
  workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: false }]
  api.statFile.mockRejectedValue(new Error('missing'))
  requestRepoReconcile('/repo')
  await vi.waitFor(() => expect(api.statFile).toHaveBeenCalledWith('/repo', '.git'))
  expect(git.refresh).not.toHaveBeenCalled()
})

it('ignores roots that are no longer open', () => {
  workspace.roots = []
  requestRepoReconcile('/repo')
  expect(api.statFile).not.toHaveBeenCalled()
  expect(git.refresh).not.toHaveBeenCalled()
})

it('coalesces agent completion and advances the revision explicitly', () => {
  requestRepoReconcile('/repo', { debounce: true, touch: true })
  expect(git.touchRepo).toHaveBeenCalledWith('/repo')
  expect(git.invalidateBranches).toHaveBeenCalledWith('/repo')
  expect(git.scheduleRefresh).toHaveBeenCalledWith('/repo')
  expect(git.refresh).not.toHaveBeenCalled()
})

it('drops a .git probe that finishes after the root closes', async () => {
  workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: false }]
  let resolve!: (value: { size: number; mtime: number }) => void
  api.statFile.mockReturnValue(new Promise<{ size: number; mtime: number }>((done) => { resolve = done }))
  requestRepoReconcile('/repo')
  workspace.roots = []
  resolve({ size: 0, mtime: 1 })
  await vi.waitFor(() => expect(api.statFile).toHaveBeenCalled())
  await Promise.resolve()
  await Promise.resolve()
  expect(git.refresh).not.toHaveBeenCalled()
})
