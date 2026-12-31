import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Tab } from '../store/tabs'

const { workspace, tabs, git, ui, api } = vi.hoisted(() => ({
  api: { claimProject: vi.fn(), releaseProjectClaim: vi.fn(), newWindow: vi.fn() },
  workspace: { deleteEntry: vi.fn(), removeRoot: vi.fn(), closeWorkspace: vi.fn(), roots: [{ id: '/other' }] },
  tabs: {
    onDeleted: vi.fn(), closeTabs: vi.fn(), closeEverything: vi.fn(), forgetNavigation: vi.fn(),
    tabs: [] as Partial<Tab>[],
  },
  git: { scheduleRefresh: vi.fn() },
  ui: { confirm: vi.fn(), toast: vi.fn() },
}))

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('./ipc', () => ({ api, errorText: (error: unknown) => String(error) }))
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

import { closeWorkspaceDialog, deleteEntryFlow, openWorkspace, removeRoot } from './actions'
import { agentBridge } from './agentBridge'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  tabs.tabs = [
    { id: 'copy', root: '', recoveredFrom: { root: '/repo', rel: 'a.ts' }, dirty: true },
    { id: 'other', root: '', dirty: true },
  ]
  api.claimProject.mockResolvedValue(false)
  api.releaseProjectClaim.mockResolvedValue(undefined)
  workspace.deleteEntry.mockResolvedValue(true)
  ui.confirm.mockResolvedValue(true)
})

afterEach(() => { vi.restoreAllMocks() })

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

it('combines recovery copies and chat work in one discard prompt scoped to the removed root', async () => {
  tabs.tabs.push(
    { id: 'chat:one', root: '/repo', kind: 'chat' },
    { id: 'chat:two', root: '/other', kind: 'chat' },
  )
  const work = vi.spyOn(agentBridge, 'unsentWork').mockReturnValue({ draft: {} })
  await removeRoot('/repo')
  expect(ui.confirm).toHaveBeenCalledExactlyOnceWith({
    title: 'dialog.removeProject.title', message: 'dialog.removeProject.message\n\nagent.close.unsent',
    confirmText: 'dialog.removeProject.confirm', danger: true,
  })
  expect(work).not.toHaveBeenCalledWith('two')
  expect(tabs.closeTabs).toHaveBeenCalledExactlyOnceWith(['copy', 'chat:one'], { force: true })
  expect(workspace.removeRoot).toHaveBeenCalledExactlyOnceWith('/repo')
})

it('releases a claimed project when a queue-only switch is canceled', async () => {
  tabs.tabs = [{ id: 'chat:one', root: '/other', kind: 'chat' }]
  vi.spyOn(agentBridge, 'unsentWork').mockReturnValue({ queue: [{}] })
  ui.confirm.mockResolvedValueOnce(false)
  expect(await openWorkspace('/new')).toBeNull()
  expect(ui.confirm).toHaveBeenCalledExactlyOnceWith({
    title: 'dialog.switchProject.title', message: 'agent.close.unsent',
    confirmText: 'dialog.switchProject.confirm', danger: true,
  })
  expect(tabs.closeEverything).not.toHaveBeenCalled()
  expect(workspace.closeWorkspace).not.toHaveBeenCalled()
  expect(api.releaseProjectClaim).toHaveBeenCalledExactlyOnceWith('/new')
})

it('aborts a project close when a new draft appears during the file prompt', async () => {
  tabs.tabs.push({ id: 'chat:one', root: '/other', kind: 'chat' })
  const work = vi.spyOn(agentBridge, 'unsentWork')
  const prompt = deferred<boolean>()
  ui.confirm.mockReturnValueOnce(prompt.promise)
  const closing = closeWorkspaceDialog()
  work.mockReturnValue({ draft: {} })
  prompt.resolve(true)
  await closing
  expect(tabs.closeEverything).not.toHaveBeenCalled()
  expect(workspace.closeWorkspace).not.toHaveBeenCalled()
  expect(ui.toast).toHaveBeenCalledWith('agent.close.changed', 'warning')
})


it('opens a separate project window instead of interrupting an active provider on switch', async () => {
  tabs.tabs = [{ id: 'chat:one', kind: 'chat', root: '/other' }]
  vi.spyOn(agentBridge, 'isChatRunning').mockReturnValue(true)
  api.newWindow.mockResolvedValueOnce(false)
  expect(await openWorkspace('/next')).toBeNull()
  expect(api.newWindow).toHaveBeenCalledWith('/next')
  expect(api.claimProject).not.toHaveBeenCalled()
  expect(tabs.closeEverything).not.toHaveBeenCalled()
  expect(workspace.closeWorkspace).not.toHaveBeenCalled()
  expect(ui.toast).toHaveBeenCalledWith('editor.session.separateWindow', 'info')
})
