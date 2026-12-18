import { beforeEach, expect, it, vi } from 'vitest'

const { workspace, tabs, git, ui } = vi.hoisted(() => ({
  workspace: { deleteEntry: vi.fn(), removeRoot: vi.fn(), roots: [{ id: '/other' }] },
  tabs: {
    onDeleted: vi.fn(), closeTabs: vi.fn(), forgetNavigation: vi.fn(),
    tabs: [
      { id: 'copy', root: '', recoveredFrom: { root: '/repo', rel: 'a.ts' }, dirty: true },
      { id: 'other', root: '', dirty: true },
    ],
  },
  git: { scheduleRefresh: vi.fn() },
  ui: { confirm: vi.fn() },
}))

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('./ipc', () => ({ api: {}, errorText: (error: unknown) => String(error) }))
vi.mock('./paths', () => ({
  basename: (path: string) => path.split('/').pop() ?? path,
  dirname: vi.fn(),
  relFromAbsolute: vi.fn(),
}))
vi.mock('./fileOpen', () => ({ resolveFileOpenDestination: vi.fn(), routeDroppedPaths: vi.fn() }))
vi.mock('../store/workspace', () => ({ activeRoot: vi.fn(), useWorkspace: { getState: () => workspace } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => tabs } }))
vi.mock('./gitErrors', () => ({ reportGitError: vi.fn() }))
vi.mock('../store/git', () => ({ useGit: { getState: () => git }, waitForIndexQueue: vi.fn() }))
vi.mock('../store/terminal', () => ({ useTerminal: { getState: () => ({}) } }))
vi.mock('../store/blame', () => ({ useBlame: { getState: () => ({}) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('../store/settings', () => ({ useSettings: { getState: () => ({}) } }))
vi.mock('../store/agent', () => ({ useAgent: { getState: () => ({}) } }))
vi.mock('../store/fileIndex', () => ({ useFileIndex: { getState: () => ({}) } }))
vi.mock('../store/watcher', () => ({
  beginBranchTransition: vi.fn(), beginGitMetadataTransition: vi.fn(),
  endBranchTransition: vi.fn(), endGitMetadataTransition: vi.fn(),
}))
vi.mock('../i18n', () => ({ t: (key: string) => key }))

import { deleteEntryFlow, removeRoot } from './actions'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  workspace.deleteEntry.mockResolvedValue(true)
  ui.confirm.mockResolvedValue(true)
})

it('moves to Trash without asking for confirmation', async () => {
  await deleteEntryFlow('/repo', 'src/notes.txt')

  expect(ui.confirm).not.toHaveBeenCalled()
  expect(workspace.deleteEntry).toHaveBeenCalledWith('/repo', 'src/notes.txt', 'trash')
  expect(tabs.onDeleted).toHaveBeenCalledWith('/repo', 'src/notes.txt')
  expect(git.scheduleRefresh).toHaveBeenCalledWith('/repo')
})

it('confirms before a permanent delete', async () => {
  await deleteEntryFlow('/repo', 'src/notes.txt', { permanent: true })

  expect(ui.confirm).toHaveBeenCalledWith({
    title: 'dialog.delete.title',
    message: 'dialog.delete.message',
    confirmText: 'common.delete',
    danger: true,
  })
  expect(workspace.deleteEntry).toHaveBeenCalledWith('/repo', 'src/notes.txt', 'permanent')
})

it('does not call the API when a permanent delete is cancelled', async () => {
  ui.confirm.mockResolvedValue(false)

  await deleteEntryFlow('/repo', 'src/notes.txt', { permanent: true })

  expect(workspace.deleteEntry).not.toHaveBeenCalled()
  expect(tabs.onDeleted).not.toHaveBeenCalled()
  expect(git.scheduleRefresh).not.toHaveBeenCalled()
})

it('keeps the tab and tree unchanged when the delete fails', async () => {
  workspace.deleteEntry.mockResolvedValue(false)

  await deleteEntryFlow('/repo', 'src/notes.txt')

  expect(tabs.onDeleted).not.toHaveBeenCalled()
  expect(git.scheduleRefresh).not.toHaveBeenCalled()
})

it('closes the tab only after the delete succeeds', async () => {
  const result = deferred<boolean>()
  workspace.deleteEntry.mockReturnValue(result.promise)

  const flow = deleteEntryFlow('/repo', 'src/notes.txt')
  await Promise.resolve()
  expect(tabs.onDeleted).not.toHaveBeenCalled()

  result.resolve(true)
  await flow
  expect(tabs.onDeleted).toHaveBeenCalledWith('/repo', 'src/notes.txt')
  expect(git.scheduleRefresh).toHaveBeenCalledWith('/repo')
})

it('includes recovery copies when confirming project removal and leaves ordinary drafts alone', async () => {
  ui.confirm.mockResolvedValueOnce(false)
  await removeRoot('/repo')
  expect(tabs.closeTabs).not.toHaveBeenCalled()
  expect(workspace.removeRoot).not.toHaveBeenCalled()
  await removeRoot('/repo')
  expect(tabs.closeTabs).toHaveBeenCalledExactlyOnceWith(['copy'], { force: true })
  expect(workspace.removeRoot).toHaveBeenCalledExactlyOnceWith('/repo')
})
