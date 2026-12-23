// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useVerification } from '../store/agentVerification'
import { api } from '../lib/ipc'
import AgentVerificationDialog from './AgentVerificationDialog'

const { agent, tabs, onDraft, onClose } = vi.hoisted(() => ({
  agent: {
    chats: { a: { root: '/repo', status: 'idle', messages: [{ id: 'm', role: 'assistant', changes: {} }] } },
    queues: {}, pages: {}, pageLoading: {}, interjecting: {}, deletingChats: {}, attachContextText: vi.fn(),
  },
  tabs: { tabs: [{ id: 'chat:a', root: '/repo', dirty: false }] },
  onDraft: vi.fn(), onClose: vi.fn(),
}))
vi.mock('../lib/ipc', () => ({
  api: { statFile: vi.fn(), readFile: vi.fn(), agentVerifyRun: vi.fn(), agentVerifyStop: vi.fn() },
  errorText: String,
}))
vi.mock('../store/agent', () => ({ useAgent: { getState: () => agent } }))
vi.mock('../store/workspace', () => ({ useWorkspace: { getState: () => ({ roots: [{ id: '/repo', lifetime: 1 }] }) } }))
vi.mock('../store/tabs', () => ({
  useTabs: Object.assign((select: (state: typeof tabs) => unknown) => select(tabs), { getState: () => tabs }),
}))
vi.mock('../store/git', () => ({ useGit: (select: (state: unknown) => unknown) => select({ busy: null, gitActionRunning: false }) }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))

const view = (messageId = 'm') =>
  <AgentVerificationDialog chatId="a" root="/repo" messageId={messageId} onClose={onClose} onDraft={onDraft} />

beforeEach(() => {
  vi.resetAllMocks()
  agent.chats.a.messages[0].id = 'm'
  agent.attachContextText.mockReturnValue(true)
  tabs.tabs[0].dirty = false
  useVerification.setState({ batches: {} })
  vi.mocked(api.statFile).mockImplementation(async (_, path) => {
    if (path !== 'package.json') throw Error('not found')
    return { size: 80, mtime: 1 }
  })
  vi.mocked(api.readFile).mockResolvedValue({ content: JSON.stringify({
    packageManager: 'pnpm@10', scripts: { lint: 'eslint .', test: 'vitest run', dev: 'vite' },
  }), size: 80, mtime: 1, binary: false })
  vi.mocked(api.agentVerifyRun).mockResolvedValue({
    success: false, exitCode: 1, timedOut: false, stopped: false, output: 'private text', clipped: true,
  })
})
afterEach(cleanup)

it('shows commands first, requires confirmation, and sends only edited output into the draft', async () => {
  render(view())
  expect(await screen.findByText('eslint .')).toBeTruthy()
  expect(screen.queryByText('vite')).toBeNull()
  fireEvent.click(screen.getByLabelText('pnpm run lint'))
  fireEvent.click(screen.getByLabelText('pnpm run test'))
  expect(api.agentVerifyRun).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('agent.verify.run'))
  fireEvent.click(await screen.findByText('agent.verify.output'))
  expect(api.agentVerifyRun).toHaveBeenCalledExactlyOnceWith('/repo', expect.any(String), 'pnpm run test')
  expect(screen.getByText('terminal.clipped')).toBeTruthy()
  const log = screen.getByRole('textbox') as HTMLTextAreaElement
  expect(log.value).toBe('private text')
  fireEvent.change(log, { target: { value: 'redacted' } })
  expect(agent.attachContextText).not.toHaveBeenCalled()
  agent.attachContextText.mockReturnValueOnce(false)
  fireEvent.click(screen.getByText('agent.verify.fix'))
  expect(onDraft).not.toHaveBeenCalled()
  expect(log.value).toBe('redacted')
  fireEvent.click(screen.getByText('agent.verify.fix'))
  expect(agent.attachContextText).toHaveBeenLastCalledWith(
    'a', 'pnpm run test\nagent.verify.failed (1)\nredacted', 'pnpm run test', 'fixVerification',
  )
  expect(onDraft).toHaveBeenCalledOnce()
})

it('preselects previous commands on a repaired turn without copying its outcome or running on mount', async () => {
  useVerification.setState({ batches: { a: {
    id: 'before', chatId: 'a', root: '/repo', messageId: 'old', stale: true, stopping: false,
    items: [{ command: 'pnpm run test', status: 'failed', output: 'old failure' }],
  } } })
  render(view())
  const test = await screen.findByLabelText('pnpm run test') as HTMLInputElement
  expect(test.checked).toBe(true)
  expect((screen.getByLabelText('pnpm run lint') as HTMLInputElement).checked).toBe(false)
  expect(screen.queryByText('agent.verify.changed')).toBeNull()
  expect(api.agentVerifyRun).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('agent.verify.rerun'))
  await screen.findByText('agent.verify.output')
  expect(api.agentVerifyRun).toHaveBeenCalledExactlyOnceWith('/repo', expect.any(String), 'pnpm run test')
})

it('blocks unsaved edits and prevents a stale dialog from running in another turn', async () => {
  tabs.tabs[0].dirty = true
  const { rerender } = render(view())
  await screen.findByText('eslint .')
  expect(screen.getByText('agent.verify.save')).toBeTruthy()
  expect((screen.getByText('agent.verify.run') as HTMLButtonElement).disabled).toBe(true)
  tabs.tabs[0].dirty = false
  agent.chats.a.messages[0].id = 'new'
  rerender(view())
  await act(async () => { fireEvent.click(screen.getByText('agent.verify.run')) })
  expect(api.agentVerifyRun).not.toHaveBeenCalled()
})
