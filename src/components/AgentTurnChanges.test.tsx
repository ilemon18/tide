// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentTurnChanges as TurnChanges } from '../lib/ipc'

const { agent, git, tabs, ui, gitTurnDiff } = vi.hoisted(() => ({
  gitTurnDiff: vi.fn(),
  agent: {
    setFileReviewed: vi.fn(),
    markTurnChangesReverted: vi.fn(),
    markTurnChangesStale: vi.fn(),
    reviewTurnChanges: vi.fn(),
    chats: { chat: { status: 'idle', root: '/repo', messages: [] as Array<{ id: string; changes: TurnChanges }> } },
    pages: {}, pageLoading: {}, deletingChats: {}, queues: {},
  },
  git: { busy: null as string | null, statuses: {} as Record<string, { head?: string }>, revertTurnChanges: vi.fn() },
  tabs: { openDiff: vi.fn() },
  ui: { confirm: vi.fn(), toast: vi.fn() },
}))

vi.mock('../store/agent', () => ({ useAgent: { getState: () => agent } }))
vi.mock('../store/git', () => ({
  useGit: Object.assign(
    (select: (state: { busy: string | null; statuses: Record<string, { head?: string }> }) => unknown) => select({ busy: git.busy, statuses: git.statuses }),
    { getState: () => git },
  ),
}))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => tabs } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../lib/ipc', () => ({ api: { gitTurnDiff }, errorCode: (error: { code?: string }) => error.code, errorText: String }))
vi.mock('./GitPatchPreview', () => ({ GitPatchPreview: ({ patch }: { patch: string }) => <pre>{patch}</pre> }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))
import { AgentTurnChanges } from './AgentTurnChanges'

const changes = (overrides: Partial<TurnChanges> = {}): TurnChanges => ({
  snapshot: { worktree: 'tree-start', index: 'tree-index', afterWorktree: 'tree-end', afterIndex: 'index-end' },
  files: [
    { path: 'src/a.ts', status: 'M', additions: 3, deletions: 1, binary: false },
    { path: 'src/b.ts', status: 'A', additions: 2, deletions: 0, binary: false },
  ],
  additions: 5,
  deletions: 1,
  truncated: false,
  ...overrides,
})

const view = (value = changes(), latest = true) => {
  agent.chats.chat.messages = [{ id: 'm1', changes: value }]
  return <AgentTurnChanges chatId="chat" root="/repo" messageId="m1" changes={value} latest={latest} />
}

const dialogPrototype = HTMLDialogElement.prototype
const nativeDialog = { showModal: dialogPrototype.showModal, close: dialogPrototype.close }

beforeEach(() => {
  vi.clearAllMocks()
  dialogPrototype.showModal = function (this: HTMLDialogElement) { this.open = true }
  dialogPrototype.close = function (this: HTMLDialogElement) { this.open = false }
  gitTurnDiff.mockResolvedValue({ patch: '@@ -1 +1 @@\n-old\n+new', binary: false, truncated: false })
  agent.chats.chat.status = 'idle'
  git.busy = null
  git.statuses = {}
  git.revertTurnChanges.mockResolvedValue('ok')
  agent.reviewTurnChanges.mockResolvedValue(true)
  ui.confirm.mockResolvedValue(true)
})
afterEach(() => {
  cleanup()
  Object.assign(dialogPrototype, nativeDialog)
})

it('shows totals and requests only the clicked file from the two turn trees', async () => {
  const { container } = render(view())
  expect(screen.getByText('agent.changes.title')).toBeTruthy()
  const total = (name: string) => container.querySelector(`[data-changes-${name}]`)?.getAttribute(`data-changes-${name}`)
  expect(total('additions')).toBe('5')
  expect(total('deletions')).toBe('1')
  expect(screen.getByText('+3')).toBeTruthy()
  expect(screen.queryByText('−0')).toBeNull()
  const rows = container.querySelector('[data-agent-changes] > div:nth-of-type(2)')
  expect(rows?.className).toContain('gap-0.5')
  fireEvent.click(screen.getByText('src/a.ts'))
  expect(await screen.findByText(/-old/)).toBeTruthy()
  expect(gitTurnDiff).toHaveBeenCalledExactlyOnceWith('/repo',
    { worktree: 'tree-start', afterWorktree: 'tree-end' }, [changes().files[0]])
  expect(tabs.openDiff).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
  await vi.waitFor(() => expect(gitTurnDiff).toHaveBeenLastCalledWith('/repo', expect.anything(), [changes().files[1]]))
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('omits zero totals and zero per-file counts', () => {
  const { container } = render(view(changes({
    files: [{ path: 'src/a.ts', status: 'M', additions: 0, deletions: 0, binary: false }],
    additions: 0,
    deletions: 0,
  })))
  expect(container.querySelector('[data-changes-additions]')).toBeNull()
  expect(container.querySelector('[data-changes-deletions]')).toBeNull()
  expect(screen.queryByText('+0')).toBeNull()
  expect(screen.queryByText('−0')).toBeNull()
})

it('offers undo only on the latest reply', () => {
  const { rerender } = render(view(changes(), false))
  expect(screen.queryByText('agent.changes.revert')).toBeNull()
  rerender(view(changes(), true))
  expect(screen.getByText('agent.changes.revert')).toBeTruthy()
})

it('puts review to the right of undo on the latest non-reverted reply', async () => {
  const { rerender } = render(view(changes(), false))
  expect(screen.queryByRole('button', { name: 'agent.command.review.label' })).toBeNull()

  rerender(view(changes(), true))
  const undo = screen.getByRole('button', { name: 'agent.changes.revert' })
  const review = screen.getByRole('button', { name: 'agent.command.review.label' })
  expect(undo.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

  fireEvent.click(review)
  await vi.waitFor(() => expect(agent.reviewTurnChanges).toHaveBeenCalledWith('chat', 'm1'))

  rerender(view(changes({ revertedAt: 5 })))
  expect(screen.queryByRole('button', { name: 'agent.command.review.label' })).toBeNull()
})

it('tracks review independently of undo selection and hides it on old or reverted files', () => {
  const { rerender } = render(view())
  const marks = () => screen.queryAllByRole('button', { name: 'agent.tasks.markFile' })
  expect(marks()).toHaveLength(2)
  fireEvent.click(marks()[0])
  expect(agent.setFileReviewed).toHaveBeenCalledWith('chat', 'm1', 'src/a.ts', true)
  expect(git.revertTurnChanges).not.toHaveBeenCalled()
  expect(agent.reviewTurnChanges).not.toHaveBeenCalled()
  rerender(view(changes({ reviewedPaths: ['src/a.ts'] })))
  expect(marks()[0].getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: 'agent.changes.revert' })).toBeTruthy()
  fireEvent.click(marks()[0])
  expect(agent.setFileReviewed).toHaveBeenLastCalledWith('chat', 'm1', 'src/a.ts', false)
  rerender(view(changes({ revertedPaths: ['src/b.ts'] })))
  expect(marks()).toHaveLength(1)
  rerender(view(changes(), false))
  expect(marks()).toHaveLength(0)
})

it('marks the turn undone only after the confirmation dialog accepts', async () => {
  const { rerender } = render(view())
  fireEvent.click(screen.getByText('agent.changes.revert'))
  await vi.waitFor(() => expect(git.revertTurnChanges).toHaveBeenCalledWith('/repo', changes(), expect.any(Function)))
  expect(ui.confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true }))
  expect(agent.markTurnChangesReverted).toHaveBeenCalledWith('chat', 'm1', ['src/a.ts', 'src/b.ts'])
  expect(ui.toast).toHaveBeenCalledWith('toast.agentChangesReverted', 'success')

  rerender(view(changes({ revertedAt: 5 })))
  expect(screen.getByText('agent.changes.reverted')).toBeTruthy()
  expect(screen.queryByText('agent.changes.revert')).toBeNull()
})

it('keeps the turn untouched when the confirmation is dismissed', async () => {
  ui.confirm.mockResolvedValue(false)
  render(view())
  fireEvent.click(screen.getByText('agent.changes.revert'))
  await vi.waitFor(() => expect(ui.confirm).toHaveBeenCalled())
  expect(git.revertTurnChanges).not.toHaveBeenCalled()
  expect(agent.markTurnChangesReverted).not.toHaveBeenCalled()
})

it('warns that a commit stays behind when the turn committed', async () => {
  render(view(changes({ head: 'abc', headChanged: true })))
  fireEvent.click(screen.getByText('agent.changes.revert'))
  await vi.waitFor(() => expect(ui.confirm).toHaveBeenCalled())
  const request = ui.confirm.mock.calls[0][0] as { message: string }
  expect(request.message).toContain('dialog.agentRevert.messageWithCommit')
})

it('warns when HEAD changed after the turn even if the turn itself did not commit', async () => {
  git.statuses = { '/repo': { head: 'def' } }
  render(view(changes({ head: 'abc' })))
  expect(document.querySelector('[data-head-changed]')).toBeTruthy()
  fireEvent.click(screen.getByText('agent.changes.revert'))
  await vi.waitFor(() => expect(ui.confirm).toHaveBeenCalled())
  const request = ui.confirm.mock.calls[0][0] as { message: string }
  expect(request.message).toContain('dialog.agentRevert.messageHeadChanged')
})

it('does nothing when a queued turn started while the dialog was open', async () => {
  agent.chats.chat.status = 'running'
  render(view())
  fireEvent.click(screen.getByText('agent.changes.revert'))
  await vi.waitFor(() => expect(ui.confirm).toHaveBeenCalled())
  expect(git.revertTurnChanges).not.toHaveBeenCalled()
})

it('drops the action and says so when the baseline snapshot is gone', async () => {
  git.revertTurnChanges.mockResolvedValue('stale')
  const { rerender } = render(view())
  fireEvent.click(screen.getByText('agent.changes.revert'))
  await vi.waitFor(() => expect(agent.markTurnChangesStale).toHaveBeenCalledWith('chat', 'm1'))
  expect(ui.toast).toHaveBeenCalledWith('agent.changes.unavailable', 'error')

  rerender(view(changes({ stale: true })))
  expect(screen.queryByText('agent.changes.revert')).toBeNull()
  expect(screen.getByText('agent.changes.unavailable')).toBeTruthy()
})

it('shows six rows first and expands the rest on demand', () => {
  const files = Array.from({ length: 8 }, (_, index) => ({
    path: `src/file-${index}.ts`, status: 'M' as const, additions: 1, deletions: 0, binary: false,
  }))
  render(view(changes({ files, additions: 8, deletions: 0 })))
  expect(screen.queryByText('src/file-6.ts')).toBeNull()
  fireEvent.click(screen.getByText('agent.changes.showMore'))
  expect(screen.getByText('src/file-6.ts')).toBeTruthy()
  expect(screen.getByText('src/file-7.ts')).toBeTruthy()
  fireEvent.click(screen.getByText('agent.changes.showLess'))
  expect(screen.queryByText('src/file-7.ts')).toBeNull()
})

it('labels binary files and renames without line counts', () => {
  render(view(changes({
    files: [
      { path: 'assets/logo.png', status: 'M', additions: 0, deletions: 0, binary: true },
      { path: 'src/new.ts', oldPath: 'src/old.ts', status: 'R', additions: 1, deletions: 1, binary: false },
    ],
    additions: 1,
    deletions: 1,
  })))
  expect(screen.getByText('agent.changes.binary')).toBeTruthy()
  expect(screen.getByText('src/old.ts → src/new.ts')).toBeTruthy()
})

it('does not offer undo for a truncated file list but still offers review', () => {
  render(view(changes({ truncated: true })))
  expect(screen.queryByText('agent.changes.revert')).toBeNull()
  expect(screen.getByText('agent.changes.unavailable')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'agent.command.review.label' })).toBeTruthy()
})

it('renders nothing for a turn without file changes', () => {
  const { container } = render(view(changes({ files: [], additions: 0, deletions: 0 })))
  expect(container.textContent).toBe('')
})

it('undoes a selected rename as a unit, keeping the other row actionable', async () => {
  const value = changes()
  value.files[1] = { ...value.files[1], oldPath: 'src/old.ts', status: 'R' }
  const { rerender } = render(view(value))
  fireEvent.click(screen.getByRole('checkbox', { name: 'agent.changes.selectAll' }))
  expect((screen.getByText('agent.changes.undoSelected').closest('button') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: 'src/old.ts → src/b.ts' }))
  fireEvent.click(screen.getByText('agent.changes.undoSelected'))
  await vi.waitFor(() => expect(agent.markTurnChangesReverted).toHaveBeenCalledWith('chat', 'm1', ['src/b.ts']))
  expect(git.revertTurnChanges).toHaveBeenCalledWith('/repo', { ...value, files: [value.files[1]] }, expect.any(Function))
  expect(ui.confirm.mock.calls[0][0]).toMatchObject({ confirmOnEnter: false, message: expect.stringContaining('src/old.ts → src/b.ts') })
  expect(ui.confirm.mock.calls[0][0].message).not.toContain('src/a.ts')
  rerender(view({ ...value, revertedPaths: ['src/b.ts'] }))
  expect(screen.getByText('agent.changes.reverted')).toBeTruthy()
  expect(screen.queryByRole('checkbox', { name: 'src/old.ts → src/b.ts' })).toBeNull()
  const remaining = screen.getByRole('checkbox', { name: 'src/a.ts' }) as HTMLInputElement
  expect(remaining.checked).toBe(false)
  fireEvent.click(remaining)
  fireEvent.click(screen.getByText('agent.changes.undoSelected'))
  await vi.waitFor(() => expect(agent.markTurnChangesReverted).toHaveBeenLastCalledWith('chat', 'm1', ['src/a.ts']))
})

it('clearly labels legacy working diffs and never offers unguarded undo', () => {
  render(view(changes({ snapshot: { worktree: 'start' } })))
  expect(screen.getByText('agent.changes.currentDiff')).toBeTruthy()
  expect(screen.queryByText('agent.changes.revert')).toBeNull()
  fireEvent.click(screen.getByText('src/a.ts'))
  expect(tabs.openDiff).toHaveBeenCalledWith('/repo', 'src/a.ts', false)
  expect(gitTurnDiff).not.toHaveBeenCalled()
})

it('ignores a late diff after choosing another file', async () => {
  let finish!: (value: unknown) => void
  gitTurnDiff.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce({ patch: '', binary: false, truncated: true })
  render(view())
  fireEvent.click(screen.getByText('agent.changes.diff'))
  const picker = await screen.findByRole('combobox')
  fireEvent.change(picker, { target: { value: '1' } })
  expect(await screen.findByText('agent.changes.tooLarge')).toBeTruthy()
  finish({ patch: 'stale patch' })
  await Promise.resolve()
  expect(screen.queryByText('stale patch')).toBeNull()
  expect(screen.getByText('agent.changes.tooLarge')).toBeTruthy()
})

it('keeps the card actionable after a file conflict without claiming success', async () => {
  git.revertTurnChanges.mockResolvedValueOnce('error')
  render(view())
  fireEvent.click(screen.getByText('agent.changes.revert'))
  await vi.waitFor(() => expect(git.revertTurnChanges).toHaveBeenCalledOnce())
  expect(agent.markTurnChangesReverted).not.toHaveBeenCalled()
  expect(agent.markTurnChangesStale).not.toHaveBeenCalled()
  expect(ui.toast).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: 'src/b.ts' }))
  fireEvent.click(screen.getByText('agent.changes.undoSelected'))
  await vi.waitFor(() => expect(agent.markTurnChangesReverted).toHaveBeenCalledWith('chat', 'm1', ['src/a.ts']))
})

it('marks a pruned tree as stale without silently opening the working copy', async () => {
  gitTurnDiff.mockRejectedValueOnce({ code: 'git.turnSnapshotMissing' })
  render(view())
  fireEvent.click(screen.getByText('src/a.ts'))
  await vi.waitFor(() => expect(agent.markTurnChangesStale).toHaveBeenCalledWith('chat', 'm1'))
  expect(tabs.openDiff).not.toHaveBeenCalled()
})
