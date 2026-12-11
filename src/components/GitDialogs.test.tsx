// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { git, api, create, confirm, branchMutation } = vi.hoisted(() => ({
  git: {
    busy: null,
    identities: {
      '/repo': {
        global: { name: 'Global', email: 'g@example.invalid' },
        effective: { name: 'Project', email: 'p@example.invalid' },
        useGlobal: false,
      },
    },
    temporaryIdentity: null,
    setTemporaryIdentity: vi.fn(),
    loadIdentity: vi.fn(),
    popStash: vi.fn(),
    clearStash: vi.fn(),
    deleteBranch: vi.fn(),
    stashChanges: vi.fn(),
  },
  api: { gitStashList: vi.fn(), gitGraphDetail: vi.fn(), gitGraphFiles: vi.fn(), gitGraphDiff: vi.fn(), gitCancelRead: vi.fn() },
  create: vi.fn(),
  confirm: vi.fn(),
  branchMutation: vi.fn(),
}))
vi.mock('../store/git', () => ({
  useGit: Object.assign((select: (state: unknown) => unknown) => select(git), {
    getState: () => git,
  }),
  branchMutation,
}))
vi.mock('../lib/ipc', () => ({ api, errorText: (error: unknown) => String(error) }))
vi.mock('../lib/actions', () => ({ createBranch: create }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: vi.fn(), confirm }) } }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key, currentLocale: () => 'en', DEFAULT_LOCALE: 'en', DEFAULT_GIT_LOCALE: 'en', isLocale: (value: string) => value === 'en' || value === 'zh-CN', isGitLocale: (value: string) => value === 'en' || value === 'zh-CN', applyLocale: () => {}, applyGitLocale: () => {} }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./GitPatchPreview', () => ({ GitPatchPreview: () => null }))
import { GitDialogs } from './GitDialogs'
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  api.gitGraphDetail.mockResolvedValue({ parents: ['base'] })
  api.gitGraphFiles.mockResolvedValue({ files: [], hasMore: false })
  api.gitCancelRead.mockResolvedValue(undefined)
  api.gitStashList.mockResolvedValue({
    entries: [
      { selector: 'stash@{0}', sha: 'new', time: 1, message: 'newest' },
      { selector: 'stash@{1}', sha: 'old', time: 0, message: 'older' },
    ],
    hasMore: false,
  })
  create.mockResolvedValue(true)
  confirm.mockResolvedValue(false)
  branchMutation.mockImplementation(async (_root: string, _action: string, run: () => Promise<unknown>) => { await run(); return true })
  git.popStash.mockResolvedValue(true)
  git.clearStash.mockResolvedValue(true)
  git.deleteBranch.mockResolvedValue(true)
})
afterEach(cleanup)
it('selects an exact older stash and does nothing before confirmation', async () => {
  const close = vi.fn()
  render(
    <GitDialogs dialog={{ kind: 'popStash', root: '/repo', current: 'main' }} onClose={close} />,
  )
  const rows = await screen.findAllByRole('radio')
  expect(rows[0].textContent).toContain('newest')
  expect(await screen.findAllByRole('button', { name: 'git.popStash' })).toHaveLength(1)
  expect(screen.queryByRole('button', { name: 'git.stash.apply' })).toBeNull()
  expect(git.popStash).not.toHaveBeenCalled()
  fireEvent.click(rows[1])
  fireEvent.click(screen.getByRole('button', { name: 'git.popStash' }))
  await waitFor(() => expect(git.popStash).toHaveBeenCalledWith('/repo', 'old'))
  expect(close).toHaveBeenCalled()
})
it('clears every stash only after confirmation from the stash browser header', async () => {
  api.gitStashList
    .mockResolvedValueOnce({ entries: [{ selector: 'stash@{0}', sha: 'new', time: 1, message: 'newest' }], hasMore: false })
    .mockResolvedValueOnce({ entries: [], hasMore: false })
  render(<GitDialogs dialog={{ kind: 'popStash', root: '/repo', current: 'main' }} onClose={vi.fn()} />)
  await screen.findByText('newest')
  const clear = screen.getByRole('button', { name: 'git.clearStash' })
  expect(clear.className).toContain('text-danger')

  fireEvent.click(clear)
  await waitFor(() => expect(confirm).toHaveBeenCalledWith({
    title: 'git.clearStash', message: 'git.clearStashConfirm', danger: true,
  }))
  expect(git.clearStash).not.toHaveBeenCalled()

  confirm.mockResolvedValueOnce(true)
  fireEvent.click(clear)
  await waitFor(() => expect(git.clearStash).toHaveBeenCalledWith('/repo'))
  expect(await screen.findByText('git.noStashes')).toBeTruthy()
})
it('requires confirmation before clearing all stashes and supports cancellation', () => {
  const close = vi.fn()
  render(
    <GitDialogs dialog={{ kind: 'clearStash', root: '/repo', current: 'main' }} onClose={close} />,
  )
  expect(git.clearStash).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'git.clearStash' }).className).toContain('bg-danger')
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
  expect(close).toHaveBeenCalled()
  expect(git.clearStash).not.toHaveBeenCalled()
})
it('offers copy-HEAD creation without checkout and keeps errors reviewable', async () => {
  const close = vi.fn()
  create.mockResolvedValue(false)
  render(<GitDialogs dialog={{ kind: 'create', root: '/repo', current: 'main' }} onClose={close} />)
  const input = screen.getByRole('textbox', { name: 'git.newBranchName' })
  expect(input.getAttribute('spellcheck')).toBe('false')
  expect(input.getAttribute('autocorrect')).toBe('off')
  expect(input.getAttribute('autocapitalize')).toBe('none')
  expect(input.getAttribute('autocomplete')).toBe('off')
  fireEvent.change(input, {
    target: { value: 'feature' },
  })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'git.createBranch' }))
  await waitFor(() => expect(create).toHaveBeenCalledWith('/repo', 'feature', false))
  expect(close).not.toHaveBeenCalled()
})
it('force delete starts checked and forbids deleting the current local branch', async () => {
  const branch = {
    name: 'main',
    kind: 'local' as const,
    current: true,
    upstream: 'origin/main',
    sha: 'abc',
    time: 0,
    subject: '',
  }
  render(
    <GitDialogs
      dialog={{ kind: 'delete', root: '/repo', current: 'main', branch, force: true }}
      onClose={vi.fn()}
    />,
  )
  expect(
    (screen.getByRole('checkbox', { name: 'git.forceDeleteBranch' }) as HTMLInputElement).checked,
  ).toBe(true)
  expect(
    (screen.getByRole('button', { name: 'common.delete' }) as HTMLButtonElement).disabled,
  ).toBe(true)
})
it('defaults to the explicit project identity and stores temporary information only in the window store', async () => {
  const close = vi.fn()
  render(<GitDialogs dialog={{ kind: 'identity', root: '/repo' }} onClose={close} />)
  expect(
    (screen.getByRole('textbox', { name: 'git.identityName' }) as HTMLInputElement).value,
  ).toBe('Project')
  fireEvent.click(screen.getByRole('button', { name: 'git.temporaryIdentity' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'git.identityName' }), {
    target: { value: 'Temp' },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'git.identityEmail' }), {
    target: { value: 'temp@example.invalid' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
  expect(git.setTemporaryIdentity).toHaveBeenCalledWith('/repo', {
    name: 'Temp',
    email: 'temp@example.invalid',
  })
  expect(close).toHaveBeenCalled()
})

it('shows project and global identities separately even when they are identical', () => {
  const info = git.identities['/repo']
  const original = info.global
  info.global = { ...info.effective }
  try {
    const { container } = render(<GitDialogs dialog={{ kind: 'identity', root: '/repo' }} onClose={vi.fn()} />)
    expect(screen.getByText('git.projectIdentity')).toBeTruthy()
    expect(screen.getByText('git.globalIdentity')).toBeTruthy()
    expect(screen.getAllByText('Project (p@example.invalid)')).toHaveLength(2)
    expect(container.querySelector('[aria-label="git.identityMode"]')?.parentElement?.className).toContain('justify-center')
  } finally { info.global = original }
})

it('keeps staged changes opt-in and passes the explicit stash selection', async () => {
  git.stashChanges.mockResolvedValue(true)
  const close = vi.fn()
  render(<GitDialogs dialog={{ kind: 'stash', root: '/repo', current: 'main' }} onClose={close} />)
  const checkbox = screen.getByRole('checkbox', { name: 'git.stash.keepIndex' }) as HTMLInputElement
  expect(checkbox.checked).toBe(false)
  fireEvent.click(checkbox)
  fireEvent.click(screen.getByRole('button', { name: 'git.stashChanges' }))
  await waitFor(() => expect(git.stashChanges).toHaveBeenCalledWith('/repo', '', true))
})
