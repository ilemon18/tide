import { beforeEach, expect, it, vi } from 'vitest'

const { loadSession, takePendingOpenWorkspaces, openFolder, readDir, rememberRecent, closeFolder, saveSession, toast, prime, gitActionProjectKey } =
  vi.hoisted(() => ({
    loadSession: vi.fn(),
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
  api: { loadSession, takePendingOpenWorkspaces, openFolder, readDir, rememberRecent, closeFolder, saveSession, gitActionProjectKey },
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
  takePendingOpenWorkspaces.mockReset()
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
  takePendingOpenWorkspaces.mockResolvedValue(['/dropped'])
  openFolder.mockResolvedValue({ root: '/dropped', name: 'dropped', isGitRepo: false })
  rememberRecent.mockResolvedValue([{ path: '/dropped', name: 'dropped' }])

  await useWorkspace.getState().initSession()

  expect(openFolder).toHaveBeenCalledTimes(1)
  expect(openFolder).toHaveBeenCalledWith('/dropped')
  expect(useWorkspace.getState().roots.map((node) => node.id)).toEqual(['/dropped'])
})

it('restores the last project when no folder was queued', async () => {
  loadSession.mockResolvedValue({ recent: [], favoriteFiles: [], lastWorkspace: '/last', roots: ['/last'], activeRoot: '/last' })
  takePendingOpenWorkspaces.mockResolvedValue([])
  openFolder.mockResolvedValue({ root: '/last', name: 'last', isGitRepo: false })
  rememberRecent.mockResolvedValue([{ path: '/last', name: 'last' }])

  await useWorkspace.getState().initSession()

  expect(openFolder).toHaveBeenCalledTimes(1)
  expect(openFolder).toHaveBeenCalledWith('/last')
  expect(useWorkspace.getState().roots.map((node) => node.id)).toEqual(['/last'])
})

it('migrates a Git project Actions identity before publishing the opened workspace', async () => {
  openFolder.mockResolvedValue({ root: '/repo', name: 'repo', isGitRepo: true })
  rememberRecent.mockResolvedValue([{ path: '/repo', name: 'repo' }])

  await useWorkspace.getState().openFolder('/repo')

  expect(gitActionProjectKey).toHaveBeenCalledWith('/repo')
  expect(useWorkspace.getState().roots.map((node) => node.id)).toEqual(['/repo'])
})
