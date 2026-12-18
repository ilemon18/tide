// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import PullSummary from './GitPullSummary'

const calls = vi.hoisted(() => ({
  patch: vi.fn(), jump: vi.fn(), graph: vi.fn(), dismiss: vi.fn(), task: vi.fn(), toast: vi.fn(),
}))
vi.mock('../lib/ipc', () => ({ api: { gitPullPatch: calls.patch }, errorText: String }))
vi.mock('../lib/gitGraphState', () => ({ jumpToGitCommit: calls.jump }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ openGitGraph: calls.graph }) } }))
vi.mock('../store/agent', () => ({ useAgent: { getState: () => ({ startGitTask: calls.task }) } }))
vi.mock('../store/git', () => ({ useGit: { getState: () => ({ dismissPullSummary: calls.dismiss }) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: calls.toast }) } }))
vi.mock('../i18n', () => ({ useT: () => translate }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./GitPatchPreview', () => ({ GitPatchPreview: ({ patch }: { patch: string }) => <pre>{patch}</pre> }))

const translate = (key: string) => key
const summary = {
  range: { before: 'before', after: 'after', upstream: 'fetched', branch: 'main' },
  commits: [{ sha: 'abcdef1', subject: 'upgrade dependencies' }], commitCount: 2,
  files: ['a.ts', 'package.json'], fileCount: 10,
}
const proto = HTMLDialogElement.prototype
const original = { showModal: proto.showModal, close: proto.close }

beforeEach(() => {
  vi.clearAllMocks()
  proto.showModal = function (this: HTMLDialogElement) { this.open = true }
  proto.close = function (this: HTMLDialogElement) { this.open = false }
  calls.patch.mockResolvedValue({ patch: 'first patch', binary: false, truncated: false })
  calls.task.mockResolvedValue('chat')
})
afterEach(() => { cleanup(); Object.assign(proto, original) })

it('reads pinned diffs only on opening, drops late results and sends metadata only on request', async () => {
  let finish!: (data: { patch: string }) => void
  calls.patch.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  render(<PullSummary root="/repo" summary={summary} agentEnabled />)
  expect(calls.patch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('git.pullSummary.counts'))
  expect(calls.patch).toHaveBeenCalledWith('/repo', summary.range, 'a.ts')
  expect(screen.getByLabelText('git.pullSummary.attention')).toBeTruthy()
  expect(screen.getByText('git.pullSummary.partial')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /package.json/ }))
  expect(await screen.findByText('first patch')).toBeTruthy()
  finish({ patch: 'obsolete' })
  await Promise.resolve()
  expect(screen.queryByText('obsolete')).toBeNull()
  expect(calls.task).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('git.assist.summarize'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(calls.task).toHaveBeenCalledWith('/repo', { kind: 'pull', summary })
})

it('keeps local history and graph navigation available when the agent is off', () => {
  render(<PullSummary root="/repo" summary={summary} agentEnabled={false} />)
  fireEvent.click(screen.getByText('git.pullSummary.counts'))
  expect(screen.queryByText('git.assist.summarize')).toBeNull()
  fireEvent.click(screen.getByText('upgrade dependencies'))
  expect(calls.jump).toHaveBeenCalledWith('/repo', 'abcdef1')
  expect(calls.graph).toHaveBeenCalledWith('/repo')
  fireEvent.click(screen.getByLabelText('common.close'))
  expect(calls.dismiss).toHaveBeenCalledWith('/repo')
})
