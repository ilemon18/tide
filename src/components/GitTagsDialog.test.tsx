// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api, mutate, confirm, copy } = vi.hoisted(() => ({ api: { gitRemotes: vi.fn(), gitCreateTag: vi.fn(), gitTagPage: vi.fn(), gitCancelRead: vi.fn(), gitDeleteTags: vi.fn(), gitTagAction: vi.fn() }, mutate: vi.fn(), confirm: vi.fn(), copy: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api, errorCode: () => '', errorText: String }))
vi.mock('../store/git', () => ({ branchMutation: mutate, useGit: (select: (state: unknown) => unknown) => select({ busy: null }) }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm, confirmReq: null }) } }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../lib/clipboard', () => ({ copyText: copy }))
vi.mock('./GitCommitPicker', () => ({ GitCommitPicker: () => null }))
import { GitTagsDialog } from './GitTagsDialog'
const sha = 'a'.repeat(40), tag = { name: 'v1', sha: 'b'.repeat(40), commit: sha }
beforeEach(() => {
  vi.clearAllMocks()
  api.gitRemotes.mockResolvedValue([{ name: 'origin', url: '/remote' }])
  api.gitCreateTag.mockResolvedValue({ tag, pushError: null })
  api.gitTagPage.mockResolvedValue({ tags: [tag], hasMore: false })
  api.gitCancelRead.mockResolvedValue(undefined)
  mutate.mockImplementation(async (_root, _action, run) => { await run(); return true })
  confirm.mockResolvedValue(false)
})
afterEach(cleanup)
it('creates at the selected SHA and only pushes when requested', async () => {
  render(<GitTagsDialog root="/repo" head={sha} initialTarget={sha} onClose={vi.fn()} onChanged={vi.fn()} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'git.graph.tagName' }), { target: { value: 'release' } })
  await waitFor(() => expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false))
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getAllByRole('button', { name: 'git.tags.add' }).at(-1)!)
  await waitFor(() => expect(api.gitCreateTag).toHaveBeenCalledWith('/repo', 'release', sha, 'origin', sha))
})
it('browses annotated tags, copies names and keeps deletion behind confirmation', async () => {
  render(<GitTagsDialog root="/repo" head={sha} browse onClose={vi.fn()} onChanged={vi.fn()} />)
  fireEvent.contextMenu(await screen.findByText('v1'))
  fireEvent.click(screen.getByRole('button', { name: 'git.tags.copyName' }))
  expect(copy).toHaveBeenCalledWith('v1', 'git.tags.copyName')
  fireEvent.contextMenu(screen.getByText('v1'))
  fireEvent.click(screen.getByRole('button', { name: 'git.tags.remove' }))
  await waitFor(() => expect(confirm).toHaveBeenCalled())
  expect(api.gitDeleteTags).not.toHaveBeenCalled()
})
