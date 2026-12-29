import { beforeEach, expect, it, vi } from 'vitest'
import { reply, type Request } from './mcpBridge'
import { control, useMcp } from '../store/mcp'

const mock = vi.hoisted(() => ({
  settings: { terminalEnabled: true, gitEnabled: true },
  send: vi.fn().mockResolvedValue(undefined),
  check: vi.fn().mockResolvedValue(true),
  open: vi.fn(),
  confirm: vi.fn(),
  scripts: vi.fn(),
  draft: vi.fn(),
  newChat: vi.fn(() => 'fresh'),
  tabs: [
    { id: '1', kind: 'file', rel: 'a.ts', root: '/one', dirty: true },
    { id: '2', kind: 'file', rel: '.env.local', root: '/one' },
    { id: '3', kind: 'file', rel: 'credentials.json', root: '/one' },
    { id: '4', kind: 'file', rel: 'other.ts', root: '/two' },
  ],
}))
vi.mock('./ipc', () => ({ api: { mcpReply: mock.send, mcpControl: mock.check } }))
vi.mock('../store/settings', () => ({ useSettings: { getState: () => mock.settings } }))
vi.mock('../store/workspace', () => ({ useWorkspace: { getState: () => ({ roots: [{ id: '/one' }] }) } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ tabs: mock.tabs, activeId: '1' }) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm: mock.confirm }) } }))
vi.mock('../store/terminal', () => ({ useTerminal: { getState: () => ({ open: mock.open, tabs: [] }) } }))
vi.mock('../store/agent', () => ({
  useAgent: { getState: () => ({ newChat: mock.newChat, setChatDraft: mock.draft }) },
}))
vi.mock('../editor/stateCache', () => ({}))
vi.mock('../editor/viewRef', () => ({}))
vi.mock('../i18n', () => ({ t: (v: string) => v }))
vi.mock('./terminalTools', () => ({ projectScripts: mock.scripts }))
async function call(name: string, args: Partial<Request['args']> = {}) {
  await reply({
    id: 'r',
    root: '/one',
    session: 's',
    client: 'c',
    permissions: ['agent'],
    name,
    args: args as Request['args'],
  })
  return mock.send.mock.calls.at(-1)?.[1]
}
beforeEach(() => {
  vi.clearAllMocks()
  mock.settings.terminalEnabled = mock.settings.gitEnabled = true
})
it('blocks disabled modules before reading scripts or asking to run them', async () => {
  mock.settings.terminalEnabled = mock.settings.gitEnabled = false
  expect(await call('run_command', { command: 'npm run test' })).toHaveProperty('error')
  expect(mock.scripts).not.toHaveBeenCalled()
  expect(mock.confirm).not.toHaveBeenCalled()
  expect(await call('git_status')).toHaveProperty('error')
  expect(await call('list_tabs')).toHaveLength(1)
})
it('only lists public editor tabs in the selected project', async () => {
  expect(await call('list_tabs')).toEqual([{ path: 'a.ts', dirty: true, active: true }])
})
it('creates a fresh unsent draft only for a live request', async () => {
  mock.check.mockResolvedValueOnce(false)
  expect(await call('create_agent_draft', { text: 'x' })).toHaveProperty('error')
  expect(mock.newChat).not.toHaveBeenCalled()
  expect(await call('create_agent_draft', { text: 'x', path: 'a.ts' })).toEqual({ id: 'fresh', sent: false })
  expect(mock.draft).toHaveBeenCalledWith('fresh', { text: 'x' })
})
it('rejects a script changed after confirmation and ignores arbitrary commands', async () => {
  const command = 'npm run test'
  mock.scripts
    .mockResolvedValueOnce({ scripts: [{ command, body: 'one' }] })
    .mockResolvedValue({ scripts: [{ command, body: 'two' }] })
  mock.confirm.mockResolvedValue(true)
  expect(await call('run_command', { command })).toHaveProperty('error')
  expect(await call('run_command', { command: 'echo hi' })).toHaveProperty('error')
  expect(mock.confirm).toHaveBeenCalledTimes(1)
  expect(mock.open).not.toHaveBeenCalled()
})
it('clears pending content when the session is revoked', async () => {
  useMcp.setState({
    reviews: [
      {
        root: '/one',
        session: 's',
        state: 'pending',
        path: 'a.ts',
        client: 'c',
        id: 'r',
        version: 'v',
        before: 'old',
        content: 'new',
      },
    ],
  })
  mock.check.mockResolvedValueOnce({ config: { permissions: ['suggest'] }, clients: {}, allowed: ['/one'] })
  await control()
  expect(useMcp.getState().reviews).toEqual([])
})
