// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api, confirm, mutate } = vi.hoisted(() => ({ api: { gitRepositoryRefs: vi.fn(), gitCancelRead: vi.fn(), gitPushSelection: vi.fn(), gitDeleteSelection: vi.fn() }, confirm: vi.fn(), mutate: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api, errorCode: () => '', errorText: String }))
vi.mock('../i18n', () => ({ useT: () => (key: string, vars?: { branch?: string }) => vars?.branch ? `${key}:${vars.branch}` : key }))
vi.mock('../store/git', () => ({ useGit: (select: (state: unknown) => unknown) => select({ busy: null }), branchMutation: mutate }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm, confirmReq: null, toast: vi.fn(), showGitFailure: vi.fn() }) } }))
import { GitRepositoryDialog } from './GitRepositoryDialog'
const sha = 'a'.repeat(40)
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  api.gitRepositoryRefs.mockResolvedValue({ head: sha, current: 'main', refs: [{ name: 'main', kind: 'local', sha, upstream: 'origin/main' }, { name: 'feature', kind: 'local', sha, upstream: '' }, { name: 'origin/main', kind: 'remote', sha, upstream: '' }], remotes: [{ name: 'origin', url: 'https://example.invalid/repo' }], tagSnapshot: 'tags' })
  api.gitCancelRead.mockResolvedValue(undefined); confirm.mockResolvedValue(true)
  api.gitPushSelection.mockResolvedValue({ output: '', trackingError: null }); api.gitDeleteSelection.mockResolvedValue({ completed: ['local:feature'], error: null })
  mutate.mockImplementation(async (_root, _action, run) => { await run(); return true })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('reviews selected branch mappings and tracks only explicitly checked branches', async () => {
  render(<GitRepositoryDialog root="/repo" mode="push" onClose={vi.fn()} onChanged={vi.fn()} />)
  await screen.findByRole('checkbox', { name: 'main' })
  fireEvent.click(screen.getByRole('checkbox', { name: 'feature' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'git.repo.destination:feature' }), { target: { value: 'review' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.forcePush' }))
  fireEvent.click(screen.getByRole('button', { name: 'git.push' }))
  await waitFor(() => expect(api.gitPushSelection).toHaveBeenCalledWith('/repo', expect.objectContaining({ remote: 'origin', tags: false, force: true, branches: [expect.objectContaining({ local: 'main', remote: 'main', track: true }), expect.objectContaining({ local: 'feature', remote: 'review', track: false })] })))
  expect(confirm.mock.calls[0][0].danger).toBe(true)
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
