// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { api, patch, gitState, GitGraphView, findRow } from './GitGraphView.fixture'

it('reloads history only when the graph revision advances, not on worktree edits', async () => {
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(1))
  gitState.revisions = { '/repo': 1 }
  view.rerender(<GitGraphView root="/repo" />)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(api.gitGraphPage).toHaveBeenCalledTimes(1)
  const empty = await screen.findByRole('status', { name: 'git.graph.empty' })
  api.gitGraphPage.mockImplementationOnce(() => new Promise(() => {}))
  gitState.historyRevisions = { '/repo': 1 }
  view.rerender(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  expect(screen.getByRole('status', { name: 'git.graph.empty' })).toBe(empty)
})

it('keeps rendered history visible while a background reload is in flight', async () => {
  const before = 'a'.repeat(40), after = 'b'.repeat(40)
  const page = (sha: string, subject: string) => ({
    commits: [{ sha, parents: [], subject, author: 'User', email: '', time: 1 }],
    refs: [], branches: ['main'], branch: 'main', head: sha,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  })
  api.gitGraphPage.mockResolvedValueOnce(page(before, 'Before'))
  const view = render(<GitGraphView root="/repo" />)
  await findRow('Before')

  let finish!: (value: unknown) => void
  api.gitGraphPage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  gitState.historyRevisions = { '/repo': 1 }
  view.rerender(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  // The old page stays mounted until the replacement arrives instead of flashing an empty graph.
  expect(screen.getAllByText('Before').length).toBeGreaterThan(0)

  finish(page(after, 'After'))
  await screen.findAllByText('After')
})

it('keeps the previous page visible with a loading state while graph filters reload', async () => {
  const before = 'a'.repeat(40), after = 'b'.repeat(40)
  const page = (sha: string, subject: string) => ({
    commits: [{ sha, parents: [], subject, author: 'User', email: '', time: 1 }],
    refs: [], branches: ['main'], branch: 'main', head: sha,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  })
  api.gitGraphPage.mockResolvedValueOnce(page(before, 'Before'))
  render(<GitGraphView root="/repo" />)
  await findRow('Before')

  let finish!: (value: unknown) => void
  api.gitGraphPage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.graph.remote' }))
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  expect(screen.getAllByText('Before').length).toBeGreaterThan(0)
  expect(screen.getByText('diff.loading')).toBeTruthy()

  finish(page(after, 'After'))
  await findRow('After')
  // The old page is replaced, while the selected commit's detail remains available.
  await waitFor(() => expect(screen.getAllByRole('row').some(row => row.textContent?.includes('Before'))).toBe(false))
})

it('locates the selected SHA while a text filter changes', async () => {
  const sha = 'a'.repeat(40), parent = 'b'.repeat(40)
  const page = {
    commits: [{ sha, parents: [parent], subject: 'Selected commit', author: 'User', email: '', time: 1 }],
    refs: [], branches: ['main'], branch: 'main', head: sha, snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  }
  api.gitGraphPage.mockResolvedValueOnce(page)
  const { container } = render(<GitGraphView root="/repo" />)
  await screen.findAllByText('Selected commit')

  let finish!: (value: unknown) => void
  api.gitGraphPage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  fireEvent.change(screen.getByRole('textbox', { name: 'git.graph.search' }), { target: { value: 'Selected' } })
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: 'Selected', locate: sha })
  expect(container.querySelector(`[data-git-graph-path="edge:${sha}:0"]`)?.getAttribute('stroke-dasharray')).toBeNull()

  finish(page)
  await waitFor(() => expect(container.querySelector(`[data-git-graph-path="edge:${sha}:0"]`)?.getAttribute('stroke-dasharray')).toBe('3 2'))
})


it('refreshes the working diff tree when status changes', async () => {
  const status = (path: string) => ({
    isRepo: true, branch: 'main', head: '', ahead: 0, behind: 0,
    staged: [], changes: [{ path, status: 'M' }], untracked: [], conflicts: [],
    operation: null, pendingMessage: '', error: null,
  })
  api.gitDiffFull.mockResolvedValue({ patch: 'first patch' })
  gitState.statuses = { '/repo': status('src/a.ts') }
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  fireEvent.click(screen.getByText('git.graph.working'))
  expect((await screen.findAllByText('src/a.ts')).length).toBeGreaterThan(0)

  await screen.findByText('first patch')
  let finish!: (value: { patch: string }) => void
  api.gitDiffFull.mockReturnValueOnce(new Promise(done => { finish = done }))
  gitState.revisions = { '/repo': 1 }
  view.rerender(<GitGraphView root="/repo" />)
  expect(screen.getByText('first patch')).toBeTruthy()
  finish({ patch: 'new patch' })
  await screen.findByText('new patch')

  api.gitDiffFull.mockReturnValueOnce(new Promise(() => {}))
  gitState.statuses = { '/repo': status('src/b.ts') }
  view.rerender(<GitGraphView root="/repo" />)
  expect((await screen.findAllByText('src/b.ts')).length).toBeGreaterThan(0)
  expect(screen.queryByText('new patch')).toBeNull()
})

it('defaults to all history, newest first, with remotes and tags visible', async () => {
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  expect(api.gitGraphPage.mock.calls[0][2]).toMatchObject({ scope: 'all', remote: true, ascending: false })
  expect(screen.getByRole('checkbox', { name: 'git.graph.remote' }).getAttribute('aria-checked')).toBe('true')
  expect(screen.getByRole('checkbox', { name: 'git.graph.tags' }).getAttribute('aria-checked')).toBe('true')
  expect(screen.queryByRole('button', { name: 'git.tags.sync' })).toBeNull()
  const search = screen.getByRole('textbox', { name: 'git.graph.search' }) as HTMLInputElement
  expect(search.dataset.tip).toBe('git.graph.search')
  expect(screen.getByRole('button', { name: 'git.graph.graph' })).toBeTruthy()
  const id = api.gitGraphPage.mock.calls[0][1]
  view.unmount()
  expect(api.gitCancelRead).toHaveBeenCalledWith(id)
})

it('sorts history from the Date column heading', async () => {
  render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.newest' }))
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ ascending: true }))
  expect(screen.getAllByRole('columnheader').at(-1)?.getAttribute('aria-sort')).toBe('ascending')
  expect(screen.getByRole('button', { name: 'git.graph.oldest' })).toBeTruthy()
})

it('keeps the resident graph direction until the sorted page arrives', async () => {
  const head = 'b'.repeat(40), base = 'a'.repeat(40)
  const newestPage = {
    commits: [
      { sha: head, parents: [base], subject: 'Current HEAD', author: 'User', email: '', time: 2 },
      { sha: base, parents: [], subject: 'Base', author: 'User', email: '', time: 1 },
    ],
    refs: [], branches: ['main'], branch: 'main', head, baseline: head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 2,
  }
  api.gitGraphPage.mockResolvedValueOnce(newestPage)
  const { container } = render(<GitGraphView root="/repo" />)
  await screen.findAllByText('Current HEAD')
  const headPath = () => container.querySelector<SVGPathElement>(`[data-git-graph-path="edge:${head}:0"]`)
  const newestPath = headPath()?.getAttribute('d')

  let finish!: (value: unknown) => void
  api.gitGraphPage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.newest' }))
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  expect(headPath()?.getAttribute('d')).toBe(newestPath)

  finish({ ...newestPage, commits: [...newestPage.commits].reverse() })
  await waitFor(() => expect(headPath()?.getAttribute('d')).not.toBe(newestPath))
})

it('keeps the selected commit anchored when the Date order changes', async () => {
  const selected = 'a'.repeat(40), older = 'b'.repeat(40)
  api.gitGraphPage.mockResolvedValue({
    commits: [
      { sha: selected, parents: [older], subject: 'Selected commit', author: 'User', email: '', time: 2 },
      { sha: older, parents: [], subject: 'Older commit', author: 'User', email: '', time: 1 },
    ],
    refs: [], branches: ['main'], branch: 'main', head: selected, snapshot: 'snapshot', offset: 0, hasMore: false, total: 2,
  })
  render(<GitGraphView root="/repo" />)
  await screen.findAllByText('Selected commit')

  fireEvent.click(screen.getAllByRole('row').find(row => row.textContent?.includes('Selected commit'))!)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.newest' }))
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ ascending: true, locate: selected }))
})

it('anchors a selected commit before the working-tree row when sorting', async () => {
  const head = 'b'.repeat(40), selected = 'a'.repeat(40)
  gitState.statuses = { '/repo': {
    isRepo: true, branch: 'main', head, ahead: 0, behind: 0,
    staged: [], changes: [{ path: 'src/changed.ts', status: 'M' }], untracked: [], conflicts: [],
    operation: null, pendingMessage: '', error: null,
  } }
  api.gitGraphPage.mockResolvedValue({
    commits: [
      { sha: head, parents: [selected], subject: 'Current HEAD', author: 'User', email: '', time: 2 },
      { sha: selected, parents: [], subject: 'Selected commit', author: 'User', email: '', time: 1 },
    ],
    refs: [], branches: ['main'], branch: 'main', head, snapshot: 'snapshot', offset: 0, hasMore: false, total: 2,
  })
  render(<GitGraphView root="/repo" />)
  await findRow('Selected commit')
  await findRow('git.graph.working')

  fireEvent.click(screen.getAllByRole('row').find(row => row.textContent?.includes('Selected commit'))!)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.newest' }))

  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ ascending: true, locate: selected }))
})

it('submits the current search once, blocks stale paging, and retries the failed query in place', async () => {
  const sha = 'a'.repeat(40)
  const page = {
    commits: [{ sha, parents: [], subject: 'Original row', author: 'User', email: '', time: 1 }],
    refs: [], branches: ['main'], branch: 'main', head: sha, snapshot: 'before', offset: 0, hasMore: true, total: 10,
  }
  api.gitGraphPage.mockResolvedValueOnce(page).mockRejectedValueOnce(new Error('Offline'))
  render(<GitGraphView root="/repo" />)
  const row = await findRow('Original row')
  const input = screen.getByRole('textbox', { name: 'git.graph.search' })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'partial' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(api.gitGraphPage).toHaveBeenCalledTimes(1)
  fireEvent.compositionEnd(input, { target: { value: 'final' } })
  expect(input.getAttribute('aria-busy')).toBe('true')
  fireEvent.scroll(row.closest('.overflow-auto')!)
  expect(api.gitGraphPage).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(api.gitGraphPage).toHaveBeenCalledTimes(2)
  expect(api.gitGraphPage.mock.calls[1][2]).toMatchObject({ search: 'final', snapshot: null, offset: 0 })
  expect((await screen.findByRole('alert')).textContent).toContain('Offline')
  expect(row.isConnected).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'common.retry' }))
  await screen.findByRole('status', { name: 'git.graph.empty' })
  expect(api.gitGraphPage.mock.calls[2][2]).toEqual(api.gitGraphPage.mock.calls[1][2])
  fireEvent.keyDown(input, { key: 'Escape' })
  expect((input as HTMLInputElement).value).toBe('')
})

it('keeps the search and selected commit when only upstream tracking changes', async () => {
  const head = 'a'.repeat(40), review = 'b'.repeat(40)
  const status = { isRepo: true, branch: 'main', head, ahead: 0, behind: 0, staged: [], changes: [], untracked: [], conflicts: [] }
  gitState.statuses = { '/repo': status }
  api.gitGraphPage.mockResolvedValue({
    commits: [head, review].map((sha, index) => ({ sha, parents: [], subject: `Match ${index}`, author: 'User', email: '', time: 1 })),
    refs: [], branches: ['main'], branch: 'main', head, snapshot: 's', offset: 0, hasMore: false, total: 2,
  })
  const view = render(<GitGraphView root="/repo" />)
  const input = screen.getByRole('textbox', { name: 'git.graph.search' })
  fireEvent.change(input, { target: { value: 'Match' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.click(await findRow('Match 1'))
  gitState.statuses = { '/repo': { ...status, behind: 1 } }
  gitState.historyRevisions = { '/repo': 1 }
  view.rerender(<GitGraphView root="/repo" />)
  expect((input as HTMLInputElement).value).toBe('Match')
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: 'Match', locate: review }))
})

it('retries file and diff reads independently and keeps a chosen merge parent after late details', async () => {
  const sha = 'a'.repeat(40), first = 'b'.repeat(40), second = 'c'.repeat(40)
  const commit = { sha, parents: [first, second], subject: 'Merge topic', author: 'User', email: '', time: 1 }
  api.gitGraphPage.mockResolvedValue({
    commits: [commit], refs: [], branches: ['main'], branch: 'main', head: sha, snapshot: 's', offset: 0, hasMore: false, total: 1,
  })
  let finish!: (value: unknown) => void
  api.gitGraphDetail.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  api.gitGraphFiles.mockRejectedValueOnce(new Error('Files failed'))
    .mockImplementation(async (_root, _id, _sha, parent) => ({
      files: [{ path: parent === first ? 'first.ts' : 'second.ts', status: 'M' }], hasMore: false,
    }))
  api.gitGraphDiff.mockRejectedValueOnce(new Error('Preview failed'))
    .mockResolvedValueOnce({ patch: 'First patch' }).mockResolvedValueOnce({ patch: 'Second patch' })
  render(<GitGraphView root="/repo" />)
  await screen.findByText('Error: Files failed')
  fireEvent.click(screen.getByRole('button', { name: 'common.retry' }))
  await screen.findByText('Error: Preview failed')
  fireEvent.click(screen.getByRole('button', { name: 'common.retry' }))
  await screen.findByText('First patch')
  expect(api.gitGraphFiles).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.parent' }))
  fireEvent.click(await screen.findByText(`2: ${second.slice(0, 8)}`))
  await screen.findByText('Second patch')
  await waitFor(() => expect(api.gitGraphDetail).toHaveBeenCalledTimes(1))
  finish({ ...commit, authorTime: 1, body: 'Delayed details' })
  await screen.findByText('Delayed details')
  expect(api.gitGraphFiles).toHaveBeenCalledTimes(3)
  expect(api.gitGraphDiff.mock.calls.map(call => call.slice(2))).toEqual([
    [sha, first, 'first.ts'], [sha, first, 'first.ts'], [sha, second, 'second.ts'],
  ])
})
