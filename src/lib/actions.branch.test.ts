import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { api, git, tabs, workspace, fileIndex, blame, ui, transitions } = vi.hoisted(() => ({
  api: { gitCheckout: vi.fn() },
  git: {
    busy: null as string | null,
    setBusy: vi.fn(), invalidateBranches: vi.fn(), refresh: vi.fn(), loadBranches: vi.fn(),
  },
  tabs: { tabs: [] as Array<{ root: string; dirty: boolean }>, refreshFromDisk: vi.fn() },
  workspace: { roots: [{ id: '/repo' }], refreshTree: vi.fn() },
  fileIndex: { invalidate: vi.fn() },
  blame: { clear: vi.fn() },
  ui: { toast: vi.fn() },
  transitions: { begin: vi.fn(), end: vi.fn() },
}))

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('./ipc', () => ({ api, errorText: (error: unknown) => String(error) }))
vi.mock('./paths', () => ({ basename: vi.fn(), dirname: vi.fn(), relFromAbsolute: vi.fn() }))
vi.mock('./fileOpen', () => ({ chooseDroppedPath: vi.fn(), resolveFileOpenDestination: vi.fn() }))
vi.mock('../store/workspace', () => ({ activeRoot: vi.fn(), useWorkspace: { getState: () => workspace } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => tabs } }))
vi.mock('./gitErrors', () => ({ reportGitError: vi.fn() }))
vi.mock('../store/git', () => ({ useGit: { getState: () => git }, waitForIndexQueue: vi.fn() }))
vi.mock('../store/terminal', () => ({ useTerminal: { getState: () => ({}) } }))
vi.mock('../store/blame', () => ({ useBlame: { getState: () => blame } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('../store/settings', () => ({ useSettings: { getState: () => ({}) } }))
vi.mock('../store/agent', () => ({ useAgent: { getState: () => ({}) } }))
vi.mock('../store/fileIndex', () => ({ useFileIndex: { getState: () => fileIndex } }))
vi.mock('../store/watcher', () => ({
  beginBranchTransition: transitions.begin,
  beginGitMetadataTransition: vi.fn(),
  endBranchTransition: transitions.end,
  endGitMetadataTransition: vi.fn(),
}))
vi.mock('../i18n', () => ({ t: (key: string) => key }))

import { checkoutBranch } from './actions'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  git.busy = null
  tabs.tabs = []
  workspace.roots = [{ id: '/repo' }]
  api.gitCheckout.mockResolvedValue(undefined)
  git.loadBranches.mockResolvedValue(undefined)
  workspace.refreshTree.mockResolvedValue(undefined)
  tabs.refreshFromDisk.mockResolvedValue(undefined)
})
afterEach(() => vi.clearAllMocks())

it('keeps the status bar in checkout state until the new branch status is refreshed', async () => {
  const status = deferred<void>()
  git.refresh.mockReturnValue(status.promise)

  await checkoutBranch('/repo', 'feature', 'local')
  await vi.waitFor(() => expect(git.refresh).toHaveBeenCalledWith('/repo', true))
  expect(git.setBusy.mock.calls).toEqual([['checkout']])

  status.resolve()
  await vi.waitFor(() => expect(git.setBusy).toHaveBeenLastCalledWith(null))
  expect(git.setBusy.mock.calls).toEqual([['checkout'], [null]])
})

it('does not clear a newer Git operation when the old worktree refresh finishes', async () => {
  const status = deferred<void>(), disk = deferred<void>()
  git.refresh.mockReturnValue(status.promise)
  tabs.refreshFromDisk.mockReturnValue(disk.promise)
  await checkoutBranch('/repo', 'feature', 'local')
  status.resolve()
  await vi.waitFor(() => expect(git.setBusy).toHaveBeenLastCalledWith(null))
  git.setBusy('pull')
  disk.resolve()
  await vi.waitFor(() => expect(transitions.end).toHaveBeenCalled())
  expect(git.setBusy).toHaveBeenLastCalledWith('pull')
})
