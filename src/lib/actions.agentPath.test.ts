import { beforeEach, expect, it, vi } from 'vitest'

const { api, ui, settings } = vi.hoisted(() => ({
  api: { openAgentPath: vi.fn(), browserOpen: vi.fn(), browserOpenExternal: vi.fn() },
  settings: { browserEnabled: false },
  ui: { toast: vi.fn() },
}))

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('./ipc', () => ({ api, errorText: (error: unknown) => String(error) }))
vi.mock('./paths', () => ({ basename: vi.fn(), dirname: vi.fn(), relFromAbsolute: vi.fn() }))
vi.mock('./fileOpen', () => ({ resolveFileOpenDestination: vi.fn(), routeDroppedPaths: vi.fn() }))
vi.mock('../store/workspace', () => ({ activeRoot: vi.fn(), useWorkspace: { getState: () => ({}) } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({}) } }))
vi.mock('./gitErrors', () => ({ reportGitError: vi.fn() }))
vi.mock('../store/git', () => ({ useGit: { getState: () => ({}) }, waitForIndexQueue: vi.fn() }))
vi.mock('../store/terminal', () => ({ useTerminal: { getState: () => ({}) } }))
vi.mock('../store/blame', () => ({ useBlame: { getState: () => ({}) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('../store/settings', () => ({ useSettings: { getState: () => settings } }))
vi.mock('../store/agent', () => ({ useAgent: { getState: () => ({}) } }))
vi.mock('../store/fileIndex', () => ({ useFileIndex: { getState: () => ({}) } }))
vi.mock('../store/watcher', () => ({
  beginBranchTransition: vi.fn(), beginGitMetadataTransition: vi.fn(),
  endBranchTransition: vi.fn(), endGitMetadataTransition: vi.fn(),
}))
vi.mock('../i18n', () => ({ t: (key: string) => key }))

import { openAgentPath, openLinkInBrowser } from './actions'

beforeEach(() => { vi.clearAllMocks() })

it('opens a directory silently and tells the reply not to open a tab', async () => {
  api.openAgentPath.mockResolvedValue('openedDirectory')

  expect(await openAgentPath('/repo', 'src')).toBe('openedDirectory')
  expect(api.openAgentPath).toHaveBeenCalledWith('/repo', 'src')
  expect(ui.toast).not.toHaveBeenCalled()
})

it('returns a file target for the existing editor flow without a message', async () => {
  api.openAgentPath.mockResolvedValue('file')

  expect(await openAgentPath('/repo', 'src/main.ts')).toBe('file')
  expect(ui.toast).not.toHaveBeenCalled()
})

it('reports one error and blocks the editor fallback when the backend rejects', async () => {
  api.openAgentPath.mockRejectedValue(new Error('outside workspace'))

  expect(await openAgentPath('/repo', '../secret')).toBeNull()
  expect(ui.toast).toHaveBeenCalledExactlyOnceWith('Error: outside workspace', 'error')
})

it('routes each clicked link to the currently selected browser without prompting', async () => {
  const url = 'https://example.org/page?a=1&b=2#section'
  settings.browserEnabled = true
  await openLinkInBrowser(url)
  expect(api.browserOpen).toHaveBeenCalledExactlyOnceWith(url)
  expect(api.browserOpenExternal).not.toHaveBeenCalled()

  settings.browserEnabled = false
  await openLinkInBrowser(url)
  expect(api.browserOpenExternal).toHaveBeenCalledExactlyOnceWith(url)
  expect(api.browserOpen).toHaveBeenCalledTimes(1)
  expect(ui.toast).not.toHaveBeenCalled()
})

it('reports a failed default browser launch once', async () => {
  settings.browserEnabled = false
  api.browserOpenExternal.mockRejectedValueOnce(new Error('launch failed'))
  await openLinkInBrowser('https://example.org')
  expect(ui.toast).toHaveBeenCalledExactlyOnceWith('Error: launch failed', 'error')
  expect(api.browserOpen).not.toHaveBeenCalled()
})
