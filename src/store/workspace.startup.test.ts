import { beforeEach, expect, it, vi } from 'vitest'

const { loadSession, takeUpdateWindows, newWindow, takePendingOpenWorkspaces, openFolder, readDir, rememberRecent, closeFolder, saveSession, toast, prime, gitActionProjectKey } =
  vi.hoisted(() => ({
    loadSession: vi.fn(),
    takeUpdateWindows: vi.fn(),
    newWindow: vi.fn(),
    takePendingOpenWorkspaces: vi.fn(),
    openFolder: vi.fn(),
    readDir: vi.fn(),
    rememberRecent: vi.fn(),
    closeFolder: vi.fn(),
    saveSession: vi.fn(),
    toast: vi.fn(),
    prime: vi.fn(),
    gitActionProjectKey: vi.fn(),
  }))

vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }))
vi.mock('../lib/ipc', () => ({
  api: { loadSession, takeUpdateWindows, newWindow, takePendingOpenWorkspaces, openFolder, readDir, rememberRecent, closeFolder, saveSession, gitActionProjectKey },
  errorCode: (error: { code?: string }) => error.code,
  errorText: String,
}))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ toast }) } }))
vi.mock('./fileIndex', () => ({ useFileIndex: { getState: () => ({ forget: vi.fn(), invalidate: vi.fn() }) } }))
vi.mock('./folderChain', () => ({ useFolderChain: { getState: () => ({ forget: vi.fn(), invalidate: vi.fn(), prime }) } }))
vi.mock('./settings', () => ({ useSettings: { getState: () => ({ compactFolders: true, showHidden: false }) } }))
vi.mock('../lib/memoryBudget', async () => {
  const actual = await vi.importActual<typeof import('../lib/memoryBudget')>('../lib/memoryBudget')
  return { ...actual, feature: { ...actual.feature, eagerFileIndex: () => false } }
})
vi.mock('../i18n', () => ({ t: (key: string) => key }))

import { useWorkspace } from './workspace'

const page = { entries: [], total: 0, hasMore: false, truncated: false }

beforeEach(() => {
  loadSession.mockReset()
  takeUpdateWindows.mockReset().mockResolvedValue([])
  newWindow.mockReset().mockResolvedValue(false)
  takePendingOpenWorkspaces.mockReset().mockResolvedValue([])
  openFolder.mockReset()
  readDir.mockReset().mockResolvedValue(page)
  rememberRecent.mockReset()
  closeFolder.mockReset().mockResolvedValue(undefined)
  saveSession.mockReset().mockResolvedValue(undefined)
  toast.mockReset()
  prime.mockReset().mockResolvedValue(undefined)
  gitActionProjectKey.mockReset().mockResolvedValue(`project-${'a'.repeat(64)}`)
  useWorkspace.setState({ roots: [], activeRootId: null, recent: [], lastWorkspace: null })
})

it('opens a folder queued by a Dock drop instead of restoring the last project', async () => {
  loadSession.mockResolvedValue({ recent: [], favoriteFiles: [], lastWorkspace: '/last', roots: ['/last'], activeRoot: '/last' })
  takePendingOpenWorkspaces.mockResolvedValue(['/dropped', '/extra', '/last-drop'])
  newWindow.mockRejectedValueOnce(new Error('failed'))
  openFolder.mockResolvedValue({ root: '/dropped', name: 'dropped', isGitRepo: false })
  rememberRecent.mockResolvedValue([{ path: '/dropped', name: 'dropped' }])

  await useWorkspace.getState().initSession()

  expect(openFolder).toHaveBeenCalledTimes(1)
  expect(openFolder).toHaveBeenCalledWith('/dropped')
  expect(newWindow.mock.calls).toEqual([['/extra'], ['/last-drop']])
  expect(useWorkspace.getState().roots.map((node) => node.id)).toEqual(['/dropped'])
})

it('restores the last project when no folder was queued', async () => {
  loadSession.mockResolvedValue({ recent: [], favoriteFiles: [], lastWorkspace: '/last', roots: ['/last'], activeRoot: '/last' })
  takePendingOpenWorkspaces.mockResolvedValue([])
  openFolder.mockResolvedValue({ root: '/last', name: 'last', isGitRepo: false })
  rememberRecent.mockResolvedValue([{ path: '/last', name: 'last' }])

  const session = await useWorkspace.getState().initSession()

  expect(loadSession).toHaveBeenCalledOnce()
  expect(session?.activeRoot).toBe('/last')
  expect(openFolder).toHaveBeenCalledTimes(1)
  expect(openFolder).toHaveBeenCalledWith('/last')
  expect(useWorkspace.getState().roots.map((node) => node.id)).toEqual(['/last'])
})

it('migrates a Git project Actions identity before publishing the opened workspace', async () => {
  openFolder.mockResolvedValue({ root: '/repo', name: 'repo', isGitRepo: true })
  let migrated!: () => void
  gitActionProjectKey.mockReturnValueOnce(new Promise<void>(resolve => { migrated = resolve }))
  let recorded!: () => void
  rememberRecent.mockReturnValueOnce(new Promise<void>(resolve => { recorded = resolve }).then(() => []))

  const opening = useWorkspace.getState().openFolder('/repo')
  await Promise.resolve()
  expect(gitActionProjectKey).toHaveBeenCalledWith('/repo')
  expect(rememberRecent).toHaveBeenCalledWith('/repo', 'repo')
  expect(useWorkspace.getState().roots).toEqual([])
  migrated()
  await vi.waitFor(() => expect(readDir).toHaveBeenCalled())
  const newer = [{ path: '/another', name: 'another', openedAt: 42 }]
  useWorkspace.setState({ recent: newer })
  recorded()
  await opening
  expect(useWorkspace.getState().recent).toEqual(newer)
  expect(useWorkspace.getState().roots.map((node) => node.id)).toEqual(['/repo'])
})

it('restores the main project and continues after a secondary window fails on update restart', async () => {
  loadSession.mockResolvedValue({ roots: ['/last'] })
  takeUpdateWindows.mockResolvedValue(['/main', '/failed', '/last', null])
  openFolder.mockResolvedValue({ root: '/main', name: 'main', isGitRepo: false })
  rememberRecent.mockResolvedValue([])
  newWindow.mockRejectedValueOnce(new Error('window failed'))

  await useWorkspace.getState().initSession()

  expect(openFolder.mock.calls).toEqual([['/main']])
  expect(newWindow.mock.calls).toEqual([['/failed', false, 1], ['/last', false, 2], [null, true, 3]])
  expect(toast).toHaveBeenCalledWith('Error: window failed', 'error')
})

it('preserves a blank main window when another project saved the ordinary session', async () => {
  loadSession.mockResolvedValue({ roots: ['/other'] })
  takeUpdateWindows.mockResolvedValue([null, '/other', null, null])

  await useWorkspace.getState().initSession()

  expect(openFolder).not.toHaveBeenCalled()
  expect(newWindow.mock.calls).toEqual([['/other', false, 1], [null, true, 2], [null, true, 3]])
})

it('leaves queued opens for the drain and skips the saved project on explicit directory launch', async () => {
  loadSession.mockResolvedValue({ roots: ['/last'] })
  await useWorkspace.getState().initSession(Promise.resolve({ roots: ['/cli'], file: null }))
  expect(openFolder).not.toHaveBeenCalled()
  expect(takePendingOpenWorkspaces).not.toHaveBeenCalled()
})
