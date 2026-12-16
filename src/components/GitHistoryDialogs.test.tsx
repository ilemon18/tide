// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api, t, confirm, mutate } = vi.hoisted(() => ({
  confirm: vi.fn(), mutate: vi.fn(),
  api: { gitCheckoutBranches: vi.fn(), gitHistoryAction: vi.fn(), gitRebasePlan: vi.fn(), gitExecuteRebase: vi.fn(), gitRebaseMessage: vi.fn(), gitGraphFiles: vi.fn(), gitGraphDiff: vi.fn(), gitCancelRead: vi.fn() },
  t: (key: string) => key,
}))
vi.mock('../lib/ipc', () => ({ api, errorText: String }))
vi.mock('../i18n', () => ({ useT: () => t, currentLocale: () => 'en' }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm, confirmReq: null, promptReq: null, showGitFailure: vi.fn() }) } }))
vi.mock('../store/git', () => ({ branchMutation: mutate, commitIdentity: vi.fn() }))
vi.mock('./GitPatchPreview', () => ({ GitPatchPreview: () => null }))
import { GitHistoryDialogs } from './GitHistoryDialogs'
const first = 'a'.repeat(40), second = 'b'.repeat(40)
const body = 'Original title\n\nBody text\n\nSigned-off-by: User <user@example.invalid>'
const dialog = { root: '/repo', commit: { sha: first, parents: [], subject: 'Original title', author: 'User', email: '', time: 0 }, head: second, branch: 'main', action: 'interactive' as const }
beforeEach(() => {
  vi.clearAllMocks()
  confirm.mockResolvedValue(true)
  mutate.mockImplementation(async (_root, _action, run) => { await run(); return true })
  api.gitCheckoutBranches.mockResolvedValue(['review', 'main'])
  api.gitHistoryAction.mockResolvedValue('')
  api.gitExecuteRebase.mockResolvedValue(undefined)
  api.gitRebasePlan.mockResolvedValue({ root: '/repo', gitdir: '/repo/.git', head: second, branch: 'main', base: '', order: [first, second], entries: [first, second].map((sha, index) => ({ sha, subject: index ? 'Second title' : 'Original title', parents: [], time: 0, action: 'pick', message: null, segment: 0 })) })
  api.gitRebaseMessage.mockResolvedValue(body)
  api.gitGraphFiles.mockResolvedValue({ files: [], hasMore: false })
  api.gitCancelRead.mockResolvedValue(undefined)
})
afterEach(cleanup)
it('squashes a contiguous newest-first selection into its oldest commit', async () => {
  const third = 'c'.repeat(40)
  api.gitRebasePlan.mockResolvedValue({
    root: '/repo', gitdir: '/repo/.git', head: second, branch: 'main', base: '', order: [first, second, third],
    entries: [first, second, third].map((sha, index) => ({ sha, subject: `Commit ${index + 1}`, parents: [], time: 0, action: 'pick', message: null, segment: 0 })),
  })
  render(<GitHistoryDialogs dialog={dialog} onClose={vi.fn()} onChanged={vi.fn()} />)
  const rows = await screen.findAllByRole('row')
  expect(rows.map(row => row.textContent?.includes('Commit 3'))).toEqual([true, false, false])
  fireEvent.click(rows[1])
  fireEvent.click(rows[2], { shiftKey: true })
  expect(rows.map(row => row.getAttribute('aria-selected'))).toEqual(['false', 'true', 'true'])
  expect(document.querySelectorAll('[data-rebase-header] > span')).toHaveLength(4)

  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.squash' }))
  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.execute' }))
  await waitFor(() => expect(api.gitExecuteRebase).toHaveBeenCalledWith('/repo', expect.objectContaining({
    entries: expect.arrayContaining([
      expect.objectContaining({ sha: first, action: 'pick' }),
      expect.objectContaining({ sha: second, action: 'squash' }),
      expect.objectContaining({ sha: third, action: 'squash' }),
    ]),
  })))
})
it('cherry-picks with source ID only when committing immediately', async () => {
  render(<GitHistoryDialogs dialog={{ ...dialog, action: 'cherry-pick' }} onClose={vi.fn()} onChanged={vi.fn()} />)
  const include = screen.getByRole('checkbox', { name: 'git.pick.includeSource' }) as HTMLInputElement
  const immediate = screen.getByRole('checkbox', { name: 'git.pick.commitImmediately' }) as HTMLInputElement
  expect(immediate.checked).toBe(true)
  fireEvent.click(include)
  fireEvent.click(immediate)
  expect(include.disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.pick' }))
  await waitFor(() => expect(api.gitHistoryAction).toHaveBeenCalledWith('/repo', expect.objectContaining({ action: 'cherry-pick', noCommit: true, includeSource: false })))
  expect(confirm).not.toHaveBeenCalled()
})
it('checks out a new branch from the selected immutable source', async () => {
  const source = { name: 'origin/review', kind: 'remote' as const }
  render(<GitHistoryDialogs dialog={{ ...dialog, action: 'checkout-as', initialName: 'review', source }} onClose={vi.fn()} onChanged={vi.fn()} />)
  const input = screen.getByRole('textbox') as HTMLInputElement
  expect(input.value).toBe('review')
  expect(input.getAttribute('spellcheck')).toBe('false')
  expect(input.getAttribute('autocorrect')).toBe('off')
  expect(input.getAttribute('autocapitalize')).toBe('none')
  expect(input.getAttribute('autocomplete')).toBe('off')
  fireEvent.change(input, { target: { value: 'my-review' } })
  fireEvent.click(screen.getByRole('button', { name: 'git.checkoutAs' }))
  await waitFor(() => expect(api.gitHistoryAction).toHaveBeenCalledWith('/repo', expect.objectContaining({ action: 'checkout-as', sha: first, expectedHead: second, name: 'my-review', source })))
  expect(confirm).not.toHaveBeenCalled()
})
it('checks out a newly created branch directly when checkout is selected', async () => {
  render(<GitHistoryDialogs dialog={{ ...dialog, action: 'branch', initialName: 'review' }} onClose={vi.fn()} onChanged={vi.fn()} />)
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.graph.checkoutBranch' }))
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.branch' }))
  await waitFor(() => expect(api.gitHistoryAction).toHaveBeenCalledWith('/repo', expect.objectContaining({ action: 'branch', name: 'review', checkout: true })))
  expect(confirm).not.toHaveBeenCalled()
})
it('loads and edits the full message while preserving its body and footer', async () => {
  render(<GitHistoryDialogs dialog={dialog} onClose={vi.fn()} onChanged={vi.fn()} />)
  await screen.findAllByText('Original title')
  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.message' }))
  const textarea = await screen.findByRole('textbox', { name: 'git.graph.message' }) as HTMLTextAreaElement
  expect(textarea.value).toBe(body)
  expect(api.gitRebaseMessage).toHaveBeenCalledWith('/repo', expect.any(String), second)
  fireEvent.change(textarea, { target: { value: body.replace('Original title', 'New title') } })
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
  expect(screen.queryByRole('textbox')).toBeNull()
  const row = screen.getAllByRole('row')[0]
  expect(within(row).getByText('New title')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.message' }))
  expect((await screen.findByRole('textbox') as HTMLTextAreaElement).value).toBe(body.replace('Original title', 'New title'))
})
it('closes only the message editor on Escape and clears edits when the action changes', async () => {
  const close = vi.fn()
  render(<GitHistoryDialogs dialog={dialog} onClose={close} onChanged={vi.fn()} />)
  await screen.findAllByText('Original title')
  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.message' }))
  await screen.findByRole('textbox')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.message' }))
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Changed' } })
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
  fireEvent.click(within(screen.getAllByRole('row')[0]).getByRole('checkbox', { name: 'git.rebase.amend' }))
  expect(within(screen.getAllByRole('row')[0]).getByText('Second title')).toBeTruthy()
})
it('applies an asynchronous message to its SHA and cancels its read on dismissal', async () => {
  let resolve: (value: string) => void = () => {}
  api.gitRebaseMessage.mockImplementation(() => new Promise<string>(done => { resolve = done }))
  const view = render(<GitHistoryDialogs dialog={dialog} onClose={vi.fn()} onChanged={vi.fn()} />)
  await screen.findAllByText('Original title')
  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.message' }))
  fireEvent.click(screen.getAllByRole('row')[1])
  resolve(body)
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Changed first' } })
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
  expect(within(screen.getAllByRole('row')[0]).getByText('Changed first')).toBeTruthy()
  expect(within(screen.getAllByRole('row')[1]).getByText('Original title')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.message' }))
  await waitFor(() => expect(api.gitRebaseMessage).toHaveBeenCalledTimes(2))
  const request = api.gitRebaseMessage.mock.calls[1][1]
  view.unmount()
  expect(api.gitCancelRead).toHaveBeenCalledWith(request)
})

it('lists the rebase plan newest first and edits commit or squash messages by double-click', async () => {
  const ids = ['a', 'b', 'c'].map(char => char.repeat(40))
  api.gitRebasePlan.mockResolvedValue({
    root: '/repo', gitdir: '/repo/.git', head: ids[2], branch: 'main', base: '0'.repeat(40), order: ids,
    entries: ids.map((sha, index) => ({
      sha,
      subject: ['oldest', 'middle', 'newest'][index],
      parents: [index === 0 ? '0'.repeat(40) : ids[index - 1]],
      time: index + 1,
      action: 'pick',
      message: null,
      segment: 0,
    })),
  })
  api.gitRebaseMessage.mockResolvedValue('Middle full message')
  render(<GitHistoryDialogs dialog={dialog} onClose={vi.fn()} onChanged={vi.fn()} />)
  const rows = await screen.findAllByRole('row')
  expect(rows.map(row => row.textContent?.includes('newest'))).toEqual([true, false, false])
  expect(document.querySelectorAll('[data-rebase-header] > span')).toHaveLength(4)

  fireEvent.click(rows[1])
  fireEvent.doubleClick(rows[1])
  expect((await screen.findByRole('textbox', { name: 'git.graph.message' }) as HTMLTextAreaElement).value)
    .toBe('Middle full message')
  fireEvent.keyDown(window, { key: 'Escape' })

  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.squash' }))
  const group = document.querySelector('button[aria-expanded]')?.closest('[role="row"]')
  expect(group).not.toBeNull()
  fireEvent.doubleClick(group!)
  const textarea = await screen.findByRole('textbox', { name: 'git.graph.message' }) as HTMLTextAreaElement
  expect(textarea.value).toBe(
    'newest (+1 squashed commits)\n\nSquashed commits:\n[bbbbbbbbbb] middle',
  )
  fireEvent.change(textarea, { target: { value: 'Release summary\n\nCustom body' } })
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
  fireEvent.click(screen.getByRole('button', { name: 'git.rebase.message' }))
  expect((await screen.findByRole('textbox', { name: 'git.graph.message' }) as HTMLTextAreaElement).value)
    .toBe('Release summary\n\nCustom body')
})

it('checks out a local branch at the commit and uses detached mode only when no branch exists', async () => {
  const checkout = { ...dialog, action: 'checkout' as const }
  const view = render(<GitHistoryDialogs dialog={checkout} onClose={vi.fn()} onChanged={vi.fn()} />)
  await waitFor(() => expect(api.gitCheckoutBranches).toHaveBeenCalled())
  await screen.findByRole('button', { name: 'git.graph.branchName' })
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.checkout' }))
  await waitFor(() => expect(api.gitHistoryAction).toHaveBeenCalledWith('/repo', expect.objectContaining({ action: 'checkout', sha: first, name: 'main' })))
  expect(confirm).not.toHaveBeenCalled()
  view.unmount(); vi.clearAllMocks(); api.gitCheckoutBranches.mockResolvedValue([])
  render(<GitHistoryDialogs dialog={checkout} onClose={vi.fn()} onChanged={vi.fn()} />)
  await waitFor(() => expect((screen.getByRole('button', { name: 'git.graph.checkout' }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.checkout' }))
  await waitFor(() => expect(api.gitHistoryAction).toHaveBeenCalledWith('/repo', expect.objectContaining({ name: '' })))
  expect(confirm.mock.calls[0][0].message).toBe('git.graph.checkoutConfirm')
})
