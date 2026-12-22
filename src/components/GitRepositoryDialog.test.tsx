// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api, confirm, mutate, openGraph, jump } = vi.hoisted(() => ({ api: { gitRepositoryRefs: vi.fn(), gitCancelRead: vi.fn(), gitPushSelection: vi.fn(), gitDeleteSelection: vi.fn(), gitCheckout: vi.fn() }, confirm: vi.fn(), mutate: vi.fn(), openGraph: vi.fn(), jump: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api, errorCode: () => '', errorText: String }))
vi.mock('../i18n', () => ({ useT: () => (key: string, vars?: { branch?: string }) => vars?.branch ? `${key}:${vars.branch}` : key }))
vi.mock('../store/git', () => ({ useGit: (select: (state: unknown) => unknown) => select({ busy: null }), branchMutation: mutate }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ openGitGraph: openGraph }) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm, confirmReq: null, toast: vi.fn(), showGitFailure: vi.fn() }) } }))
vi.mock('../lib/gitGraphState', () => ({ jumpToGitCommit: jump }))
import { GitRepositoryDialog } from './GitRepositoryDialog'
import { jumpToGitCommit } from '../lib/gitGraphState'
const sha = 'a'.repeat(40)
const snapshot = {
  head: sha,
  current: 'main',
  refs: [
    { name: 'main', kind: 'local', sha, upstream: 'origin/main', ahead: 2, behind: 1 },
    { name: 'feature', kind: 'local', sha, upstream: '', ahead: 0, behind: 3 },
    { name: 'origin/main', kind: 'remote', sha, upstream: '' },
  ],
  remotes: [{ name: 'origin', url: 'https://example.invalid/repo' }],
  tagSnapshot: 'tags',
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  api.gitRepositoryRefs.mockResolvedValue(snapshot)
  api.gitCancelRead.mockResolvedValue(undefined); api.gitCheckout.mockResolvedValue(''); confirm.mockResolvedValue(true)
  api.gitPushSelection.mockResolvedValue({ output: '', trackingError: null }); api.gitDeleteSelection.mockResolvedValue({ completed: ['local:feature'], error: null })
  mutate.mockImplementation(async (_root, _action, run) => { await run(); return true })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('reviews selected branch mappings and tracks only explicitly checked branches', async () => {
  render(<GitRepositoryDialog root="/repo" mode="push" onClose={vi.fn()} onChanged={vi.fn()} />)
  expect(screen.getByRole('dialog').className.split(/\s+/)).toContain('overlay-dialog')
  await screen.findByRole('checkbox', { name: 'main' })
  fireEvent.click(screen.getByRole('checkbox', { name: 'feature' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'git.repo.destination:feature' }), { target: { value: 'review' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.forcePush' }))
  fireEvent.click(screen.getByRole('button', { name: 'git.push' }))
  await waitFor(() => expect(api.gitPushSelection).toHaveBeenCalledWith('/repo', expect.objectContaining({ remote: 'origin', tags: false, force: true, branches: [expect.objectContaining({ local: 'main', remote: 'main', track: true }), expect.objectContaining({ local: 'feature', remote: 'review', track: false })] })))
  expect(confirm.mock.calls[0][0].danger).toBe(true)
})
it('shows a spinner while branch refs load', async () => {
  let finish!: (value: typeof snapshot) => void
  api.gitRepositoryRefs.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  render(<GitRepositoryDialog root="/repo" mode="push" onClose={vi.fn()} onChanged={vi.fn()} />)
  const status = screen.getByRole('status')
  expect(status.textContent).toContain('diff.loading')
  expect(status.querySelector('.animate-spin')).toBeTruthy()
  await act(async () => { finish(snapshot) })
  await screen.findByRole('checkbox', { name: 'main' })
  expect(screen.queryByRole('status')).toBeNull()
})

it('keeps branch search and new branch names literal', async () => {
  const view = render(<GitRepositoryDialog root="/repo" mode="push" onClose={vi.fn()} onChanged={vi.fn()} />)
  await screen.findByRole('checkbox', { name: 'main' })
  const search = screen.getByPlaceholderText('branch.searchPlaceholder')
  expect(search.getAttribute('spellcheck')).toBe('false')
  expect(search.getAttribute('autocorrect')).toBe('off')
  expect(search.getAttribute('autocapitalize')).toBe('none')
  expect(search.getAttribute('autocomplete')).toBe('off')
  view.unmount()

  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={vi.fn()} onChanged={vi.fn()} />)
  const name = await screen.findByRole('textbox', { name: 'git.graph.branchName' })
  expect(name.getAttribute('spellcheck')).toBe('false')
  expect(name.getAttribute('autocorrect')).toBe('off')
  expect(name.getAttribute('autocapitalize')).toBe('none')
  expect(name.getAttribute('autocomplete')).toBe('off')
})

it('shows an in-flight state while pushing', async () => {
  let finish!: (value: { output: string; trackingError: null }) => void
  api.gitPushSelection.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  render(<GitRepositoryDialog root="/repo" mode="push" onClose={vi.fn()} onChanged={vi.fn()} />)
  await screen.findByRole('checkbox', { name: 'main' })
  fireEvent.click(screen.getByRole('button', { name: 'git.push' }))
  const button = await screen.findByRole('button', { name: 'git.pushing' })
  expect(button.getAttribute('aria-busy')).toBe('true')
  expect(button.querySelector('.animate-spin')).toBeTruthy()
  const status = screen.getByRole('status')
  expect(status.textContent).toContain('git.pushing')
  expect(status.querySelector('.animate-spin')).toBeTruthy()
  await act(async () => { finish({ output: '', trackingError: null }) })
  await waitFor(() => expect(api.gitPushSelection).toHaveBeenCalled())
})

it('keeps selected and edited rows when the push remote changes', async () => {
  api.gitRepositoryRefs.mockResolvedValue({
    head: sha,
    current: 'main',
    refs: [
      { name: 'main', kind: 'local', sha, upstream: 'origin/main' },
      { name: 'feature', kind: 'local', sha, upstream: 'origin/feature' },
      { name: 'origin/main', kind: 'remote', sha, upstream: '' },
      { name: 'origin/feature', kind: 'remote', sha, upstream: '' },
      { name: 'fork/main', kind: 'remote', sha, upstream: '' },
    ],
    remotes: [{ name: 'origin', url: 'https://example.invalid/repo' }, { name: 'fork', url: 'https://fork.invalid/repo' }],
    tagSnapshot: 'tags',
  })
  render(<GitRepositoryDialog root="/repo" mode="push" onClose={vi.fn()} onChanged={vi.fn()} />)
  await screen.findByRole('checkbox', { name: 'main' })
  fireEvent.click(screen.getByRole('checkbox', { name: 'feature' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'git.repo.destination:feature' }), { target: { value: 'review' } })
  fireEvent.click(screen.getByRole('button', { name: 'git.repo.pushTo' }))
  fireEvent.click(await screen.findByRole('button', { name: 'fork' }))
  expect((screen.getByRole('textbox', { name: 'git.repo.destination:feature' }) as HTMLInputElement).value).toBe('review')
  expect((screen.getByRole('checkbox', { name: 'feature' }) as HTMLInputElement).checked).toBe(true)
  expect((screen.getByRole('checkbox', { name: 'git.repo.trackBranch:feature' }) as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'git.push' }))
  await waitFor(() => expect(api.gitPushSelection).toHaveBeenCalledWith('/repo', expect.objectContaining({
    remote: 'fork',
    tags: false,
    force: false,
    branches: [
      expect.objectContaining({ local: 'main', remote: 'main', track: false }),
      expect.objectContaining({ local: 'feature', remote: 'review', track: true }),
    ],
  })))
})
it('protects the current branch in the delete tab and retains unselected refs', async () => {
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={vi.fn()} onChanged={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))
  expect((await screen.findByRole('checkbox', { name: 'main' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: 'feature' }))
  fireEvent.click(screen.getAllByRole('button', { name: 'git.repo.deleteBranches' }).at(-1)!)
  await waitFor(() => expect(api.gitDeleteSelection).toHaveBeenCalledWith('/repo', [expect.objectContaining({ name: 'feature', kind: 'local' })], false))
})

it('shows ahead and behind counts beside local branches', async () => {
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={vi.fn()} onChanged={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))
  await screen.findByRole('checkbox', { name: 'main' })
  expect(screen.getByText('↑2')).toBeTruthy()
  expect(screen.getByText('↓1')).toBeTruthy()
  expect(screen.getByText('↓3')).toBeTruthy()
})

it('shows ahead and behind counts beside local branches in the branch list', async () => {
  api.gitRepositoryRefs.mockResolvedValue({
    ...snapshot,
    refs: snapshot.refs.map(ref => ref.name === 'main' ? { ...ref, ahead: 2, behind: 1 } : ref),
  })
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={vi.fn()} onChanged={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))
  expect(await screen.findByText('↑2')).toBeTruthy()
  expect(screen.getByText('↓1')).toBeTruthy()
})

it('checks out a local branch on a single click without graph navigation', async () => {
  const onClose = vi.fn(), onChanged = vi.fn()
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={onClose} onChanged={onChanged} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))

  const local = await screen.findByRole('group', { name: 'git.graph.viewCommit: feature' })
  fireEvent.click(local)
  await waitFor(() => expect(api.gitCheckout).toHaveBeenCalledWith('/repo', 'feature', 'local'))
  expect(jumpToGitCommit).not.toHaveBeenCalled()
  expect(openGraph).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  expect(onChanged).toHaveBeenCalledOnce()
  expect(onClose).toHaveBeenCalledOnce()
})

it('checks out a remote branch on a single click without confirmation', async () => {
  const onClose = vi.fn(), onChanged = vi.fn()
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={onClose} onChanged={onChanged} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))

  const remote = screen.getByRole('group', { name: 'git.graph.viewCommit: origin/main' })
  fireEvent.click(remote)
  await waitFor(() => expect(api.gitCheckout).toHaveBeenCalledWith('/repo', 'origin/main', 'remote'))
  expect(jumpToGitCommit).not.toHaveBeenCalled()
  expect(openGraph).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  expect(onChanged).toHaveBeenCalledOnce()
  expect(onClose).toHaveBeenCalledOnce()
})

it('locates from a focused branch row and keeps the dialog open', async () => {
  const onClose = vi.fn()
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={onClose} onChanged={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))
  const branch = await screen.findByRole('group', { name: 'git.graph.viewCommit: feature' })

  fireEvent.keyDown(branch, { key: 'ArrowRight' })
  expect(jumpToGitCommit).toHaveBeenCalledWith('/repo', sha, { ref: { name: 'feature', kind: 'local' } })
  expect(openGraph).toHaveBeenCalledWith('/repo')
  expect(onClose).not.toHaveBeenCalled()
})

it('locates when a branch row checkbox has focus', async () => {
  const onClose = vi.fn()
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={onClose} onChanged={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))
  const checkbox = await screen.findByRole('checkbox', { name: 'feature' })

  fireEvent.keyDown(checkbox, { key: 'ArrowRight' })
  expect(jumpToGitCommit).toHaveBeenCalledWith('/repo', sha, { ref: { name: 'feature', kind: 'local' } })
  expect(openGraph).toHaveBeenCalledWith('/repo')
  expect(onClose).not.toHaveBeenCalled()
})

it('focuses branch search and locates the active result with ArrowRight', async () => {
  const onClose = vi.fn()
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={onClose} onChanged={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))
  const search = screen.getByRole('textbox', { name: 'branch.searchPlaceholder' })
  expect(document.activeElement).toBe(search)

  fireEvent.keyDown(search, { key: 'ArrowDown' })
  expect(screen.getByRole('group', { name: 'git.graph.viewCommit: feature' }).getAttribute('data-active')).toBe('true')
  fireEvent.keyDown(search, { key: 'ArrowRight' })
  expect(jumpToGitCommit).toHaveBeenCalledWith('/repo', sha, { ref: { name: 'feature', kind: 'local' } })
  expect(openGraph).toHaveBeenCalledWith('/repo')
  expect(onClose).not.toHaveBeenCalled()
})

it('checks out a branch with Enter from the selected row', async () => {
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={vi.fn()} onChanged={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))
  const branch = await screen.findByRole('group', { name: 'git.graph.viewCommit: feature' })

  fireEvent.keyDown(branch, { key: 'Enter' })
  await waitFor(() => expect(api.gitCheckout).toHaveBeenCalledWith('/repo', 'feature', 'local'))
})

it('selects and checks out a branch from search with arrows and Enter', async () => {
  render(<GitRepositoryDialog root="/repo" mode="branches" onClose={vi.fn()} onChanged={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'git.repo.deleteBranches' }))
  const search = screen.getByRole('textbox', { name: 'branch.searchPlaceholder' })

  fireEvent.keyDown(search, { key: 'ArrowDown' })
  expect(screen.getByRole('group', { name: 'git.graph.viewCommit: feature' }).getAttribute('data-active')).toBe('true')
  fireEvent.keyDown(search, { key: 'Enter' })
  await waitFor(() => expect(api.gitCheckout).toHaveBeenCalledWith('/repo', 'feature', 'local'))
  expect(confirm).not.toHaveBeenCalled()
})
