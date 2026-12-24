// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentMessage } from '../store/agent'
import { useVerification } from '../store/agentVerification'
import { api } from '../lib/ipc'
import { copyText } from '../lib/clipboard'
import AgentTaskSummaryDialog from './AgentTaskSummaryDialog'

const { read, send, close } = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn(), close: vi.fn() }))
vi.mock('../store/agent', () => ({ readTaskPage: read, useAgent: { getState: () => ({ summarizeTask: send }) } }))
vi.mock('../lib/ipc', () => ({ api: { gitTurnDiff: vi.fn() }, errorText: String }))
vi.mock('../lib/clipboard', () => ({ copyText: vi.fn() }))
vi.mock('../i18n', () => ({ useT: () => (key: string, values?: { number?: number }) => key + (values?.number ?? '') }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./GitPatchPreview', () => ({ GitPatchPreview: ({ patch }: { patch: string }) => <pre>{patch}</pre> }))

const message = (id: string): AgentMessage => ({
  id, role: 'assistant', text: 'Completed ' + id, at: 0,
  changes: {
    snapshot: { worktree: id, afterWorktree: id + '-after', index: 'unused' },
    additions: 1, deletions: 0, truncated: false,
    files: [{ path: 'file.ts', status: 'M', additions: 1, deletions: 0, binary: false }],
  },
})
const view = (messages = [message('first'), message('last')], hasEarlier = false) =>
  <AgentTaskSummaryDialog id="chat" root="/repo" messages={messages} hasEarlier={hasEarlier}
    hasLater={false} onClose={close} enabled />

beforeEach(() => {
  vi.resetAllMocks()
  useVerification.setState({ batches: {} })
  send.mockResolvedValue('new-chat')
})
afterEach(cleanup)

it('groups repeated changes and reads only the requested historical snapshot without mutation actions', async () => {
  vi.mocked(api.gitTurnDiff).mockResolvedValue({ patch: '@@ historical patch', binary: false, truncated: false })
  render(view())
  fireEvent.click(await screen.findByText('agent.summary.diffs'))
  expect(screen.getAllByText('file.ts')).toHaveLength(1)
  fireEvent.click(screen.getByText('file.ts'))
  expect(api.gitTurnDiff).not.toHaveBeenCalled()
  fireEvent.click(screen.getAllByText('agent.changes.diff')[1])
  expect(await screen.findByText('@@ historical patch')).toBeTruthy()
  expect(api.gitTurnDiff).toHaveBeenCalledExactlyOnceWith('/repo',
    { worktree: 'first', afterWorktree: 'first-after' }, message('first').changes!.files)
  expect(screen.queryByText('agent.review.undoFile')).toBeNull()
  expect(send).not.toHaveBeenCalled()
})

it('never substitutes a live diff for a missing historical snapshot', async () => {
  const old = message('old')
  delete old.changes!.snapshot.afterWorktree
  render(view([old]))
  fireEvent.click(await screen.findByText('agent.tasks.files'))
  fireEvent.click(screen.getByText('agent.changes.diff'))
  expect(await screen.findByText('agent.review.missing')).toBeTruthy()
  expect(api.gitTurnDiff).not.toHaveBeenCalled()
})

it('allows a missing page to be retried and releases late reads on close', async () => {
  read.mockResolvedValueOnce(null).mockResolvedValueOnce({ messages: [message('old')], hasEarlier: false, hasLater: true })
  const { rerender, unmount } = render(view([message('new')], true))
  fireEvent.click(await screen.findByText('common.retry'))
  expect(await screen.findByText('Completed old')).toBeTruthy()
  expect(screen.queryByText('agent.summary.partial')).toBeNull()
  read.mockResolvedValueOnce({ messages: [message('older')], hasEarlier: true, hasLater: true })
  rerender(view([message('different')], true))
  unmount()
  await Promise.resolve()
  expect(read).toHaveBeenCalledTimes(3)
})

it('copies the local record without logs, asks before sending, and sends only edited text', async () => {
  useVerification.setState({ batches: { chat: {
    id: 'run', root: '/repo', chatId: 'chat', messageId: 'last', stale: false, stopping: false,
    items: [{ command: 'cargo test', status: 'failed', output: 'private output' }],
  } } })
  const { rerender } = render(view())
  fireEvent.click(await screen.findByText('agent.summary.checks'))
  expect(screen.getByText('cargo test')).toBeTruthy()
  fireEvent.click(screen.getByText('agent.summary.copy'))
  const report = vi.mocked(copyText).mock.calls[0][0]
  expect(report).toContain('cargo test')
  expect(report).not.toContain('private output')
  fireEvent.click(screen.getByText('agent.summary.generate'))
  const editor = screen.getByRole('textbox') as HTMLTextAreaElement
  expect(editor.value).toBe(report)
  expect(send).not.toHaveBeenCalled()
  fireEvent.change(editor, { target: { value: 'edited' } })
  rerender(view([message('last')]))
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('edited')
  fireEvent.click(screen.getByText('agent.send'))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(send).toHaveBeenCalledWith('/repo', 'edited')
})
