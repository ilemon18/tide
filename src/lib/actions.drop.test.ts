import { beforeEach, expect, it, vi } from 'vitest'

const { api, agent, ui } = vi.hoisted(() => ({
  api: { grantFile: vi.fn(), readFile: vi.fn() },
  agent: {
    chatDrafts: { chat: { attachments: [] as unknown[] } },
    attachFile: vi.fn<(chatId: string, path: string, label?: string, text?: string) => boolean>(() => true),
  },
  ui: { toast: vi.fn() },
}))

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('./ipc', () => ({ api, errorText: (error: unknown) => String(error) }))
vi.mock('./paths', () => ({ basename: (path: string) => path.split('/').pop() ?? path, humanSize: String }))
vi.mock('./fileOpen', () => ({ resolveFileOpenDestination: vi.fn(), routeDroppedPaths: vi.fn() }))
vi.mock('../store/workspace', () => ({ activeRoot: vi.fn(), useWorkspace: { getState: () => ({}) } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({}) } }))
vi.mock('./gitErrors', () => ({ reportGitError: vi.fn() }))
vi.mock('../store/git', () => ({ useGit: { getState: () => ({}) }, waitForIndexQueue: vi.fn() }))
vi.mock('../store/terminal', () => ({ useTerminal: { getState: () => ({}) } }))
vi.mock('../store/blame', () => ({ useBlame: { getState: () => ({}) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('../store/settings', () => ({ useSettings: { getState: () => ({}) } }))
vi.mock('../store/agent', () => ({ useAgent: { getState: () => agent } }))
vi.mock('../store/fileIndex', () => ({ useFileIndex: { getState: () => ({}) } }))
vi.mock('../store/watcher', () => ({
  beginBranchTransition: vi.fn(), beginGitMetadataTransition: vi.fn(),
  endBranchTransition: vi.fn(), endGitMetadataTransition: vi.fn(),
}))
vi.mock('../i18n', () => ({ t: (key: string) => key }))

import { attachDroppedFile, attachDroppedPaths } from './actions'
import { budget } from './memoryBudget'

const granted = (path: string) => ({ path, size: 10, mtime: 0, exists: true })

beforeEach(() => {
  vi.clearAllMocks()
  agent.chatDrafts.chat.attachments = []
  api.grantFile.mockImplementation(async (path: string) => granted(path))
  api.readFile.mockResolvedValue({ content: '# Spec\nbody', size: 10, mtime: 0, binary: false })
  agent.attachFile.mockReturnValue(true)
})

it('carries a dropped text file inline, so the model can read it outside its sandbox root', async () => {
  await attachDroppedPaths('chat', ['/Users/me/Downloads/spec.md'])
  expect(api.grantFile).toHaveBeenCalledWith('/Users/me/Downloads/spec.md')
  expect(agent.attachFile).toHaveBeenCalledWith(
    'chat', '/Users/me/Downloads/spec.md', 'spec.md', '# Spec\nbody',
  )
})

it('rejects oversized and excess clipboard images before copying their bytes', async () => {
  const arrayBuffer = vi.fn()
  const paste = (size: number) => {
    const file = new File([], 'shot.png', { type: 'image/png' })
    Object.defineProperties(file, { size: { value: size }, arrayBuffer: { value: arrayBuffer } })
    return attachDroppedFile('chat', '/repo', file)
  }
  expect(await paste(budget.agentImageBytes() + 1)).toBe(false)
  expect(ui.toast).toHaveBeenCalledWith('error.fs.imageTooLarge', 'error')
  agent.chatDrafts.chat.attachments = Array(budget.agentAttachments()).fill({})
  expect(await paste(10)).toBe(false)
  expect(ui.toast).toHaveBeenCalledWith('agent.context.limit', 'error')
  expect(arrayBuffer).not.toHaveBeenCalled()
})

it('uses the granted image path directly without a text read', async () => {
  api.grantFile.mockResolvedValue(granted('/canonical/shot.PNG'))
  await attachDroppedPaths('chat', ['/external/shot.PNG'])
  expect(api.readFile).not.toHaveBeenCalled()
  expect(agent.attachFile).toHaveBeenCalledWith('chat', '/canonical/shot.PNG', 'shot.PNG', '')
})

it('keeps the path form for a binary file, which has no text to inline', async () => {
  api.readFile.mockResolvedValue({ content: '', size: 10, mtime: 0, binary: true })
  await attachDroppedPaths('chat', ['/Users/me/Downloads/data.bin'])
  expect(agent.attachFile).toHaveBeenCalledWith('chat', '/Users/me/Downloads/data.bin', 'data.bin', '')
})

it('keeps the path form when the file exceeds the inline limit instead of truncating it', async () => {
  // A partial body would read to the model as the whole file, so it must not be attached at all
  api.readFile.mockResolvedValue({ content: 'x'.repeat(33 * 1024), size: 33 * 1024, mtime: 0, binary: false })
  await attachDroppedPaths('chat', ['/Users/me/Downloads/big.md'])
  expect(agent.attachFile).toHaveBeenCalledWith('chat', '/Users/me/Downloads/big.md', 'big.md', '')
})

it('still attaches the path when the grant or read fails, since the model may reach it anyway', async () => {
  api.grantFile.mockRejectedValue(new Error('not authorized'))
  await attachDroppedPaths('chat', ['/Users/me/Downloads/spec.md'])
  expect(agent.attachFile).toHaveBeenCalledWith(
    'chat', '/Users/me/Downloads/spec.md', 'spec.md', '',
  )
})

it('reads through the granted path, which is the one the open project exposes', async () => {
  api.grantFile.mockResolvedValue(granted('/canonical/spec.md'))
  await attachDroppedPaths('chat', ['/Users/me/Downloads/spec.md'])
  expect(api.readFile).toHaveBeenCalledWith('/canonical/spec.md', '')
  expect(agent.attachFile.mock.calls[0][1]).toBe('/canonical/spec.md')
})

it('stops a batch at the first rejected path, since the limit toast already fired', async () => {
  agent.attachFile.mockReturnValueOnce(true).mockReturnValueOnce(false).mockReturnValue(true)
  expect(await attachDroppedPaths('chat', ['/a.md', '/b.md', '/c.md'])).toBe(true)
  expect(agent.attachFile.mock.calls.map((call) => call[1])).toEqual(['/a.md', '/b.md'])
})
