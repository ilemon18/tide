// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { api, viewState, patch, gitState, GitGraphView, gitGraphNavigation, findRow } from './GitGraphView.fixture'

it('keeps an explicit graph jump through a pending scope and sort change', async () => {
  const head = 'b'.repeat(40), target = 'a'.repeat(40)
  const page = {
    commits: [
      { sha: head, parents: [target], subject: 'Current HEAD', author: 'User', email: '', time: 2 },
      { sha: target, parents: [], subject: 'Jump target', author: 'User', email: '', time: 1 },
    ],
    refs: [], branches: ['main'], branch: 'main', head, snapshot: 'snapshot', offset: 0, hasMore: false, total: 2,
  }
  api.gitGraphPage.mockResolvedValueOnce(page)
  render(<GitGraphView root="/repo" />)
  await screen.findAllByText('Current HEAD')

  let finishJump!: (value: unknown) => void
  let finishFilter!: (value: unknown) => void
  api.gitGraphPage.mockImplementationOnce(() => new Promise(resolve => { finishJump = resolve }))
  api.gitGraphPage.mockImplementationOnce(() => new Promise(resolve => { finishFilter = resolve }))
  api.gitGraphPage.mockResolvedValueOnce(page)
  fireEvent(window, new CustomEvent('git:graph-jump', { detail: { root: '/repo', sha: target } }))
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  expect(api.gitGraphPage.mock.calls[1][2]).toMatchObject({ locate: target, includeLocateTarget: true })

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.graph.current' }))
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(3))
  expect(api.gitGraphPage.mock.calls[2][2]).toMatchObject({ scope: 'current', locate: target, includeLocateTarget: false })

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.newest' }))
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(4))
  expect(api.gitGraphPage.mock.calls[3][2]).toMatchObject({ scope: 'current', ascending: true, locate: target, includeLocateTarget: false })

  finishJump(page)
  finishFilter(page)
  await findRow('Jump target')
})

it('relocates to the filtered HEAD when oldest-first scope excludes the carried commit', async () => {
  const excluded = 'a'.repeat(40), oldest = 'b'.repeat(40), head = 'c'.repeat(40)
  viewState.gitGraphAscending = true
  gitGraphNavigation.set('/repo', {
    scope: 'all', branch: '', returnBranch: 'main', remote: true, ascending: true,
    search: '', selected: excluded, targetSha: excluded, offset: 0,
  })
  const selectedPage = {
    commits: [{ sha: excluded, parents: [], subject: 'Other branch commit', author: 'User', email: '', time: 1 }],
    refs: [], branches: ['main', 'other'], branch: 'main', head, snapshot: 'snapshot', offset: 0, hasMore: false, total: 3,
  }
  const oldestCurrentPage = {
    commits: [{ sha: oldest, parents: [], subject: 'Oldest current commit', author: 'User', email: '', time: 0 }],
    refs: [], branches: ['main'], branch: 'main', head, baseline: head, snapshot: 'snapshot', offset: 0, hasMore: true, total: 2,
  }
  const headPage = {
    ...oldestCurrentPage,
    commits: [
      { sha: oldest, parents: [], subject: 'Oldest current commit', author: 'User', email: '', time: 0 },
      { sha: head, parents: [oldest], subject: 'Current HEAD', author: 'User', email: '', time: 2 },
    ],
    hasMore: false,
  }
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => {
    if (query.scope === 'all') return selectedPage
    if (query.scope === 'current' && query.locate === head) return headPage
    return oldestCurrentPage
  })
  render(<GitGraphView root="/repo" />)
  await screen.findAllByText('Other branch commit')

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.graph.current' }))
  await screen.findAllByText('Current HEAD')

  expect(api.gitGraphPage.mock.calls[1][2]).toMatchObject({ scope: 'current', ascending: true, locate: head, includeLocateTarget: false })
  await waitFor(() => expect(screen.getAllByRole('row').find(row => row.textContent?.includes('Current HEAD'))?.getAttribute('aria-selected')).toBe('true'))
})

it('opens a fresh oldest-first history at the current HEAD', async () => {
  const head = 'b'.repeat(40), oldest = 'a'.repeat(40)
  viewState.gitGraphAscending = true
  const oldestPage = {
    commits: [{ sha: oldest, parents: [], subject: 'Oldest commit', author: 'User', email: '', time: 1 }],
    refs: [], branches: ['main'], branch: 'main', head, baseline: head,
    snapshot: 'snapshot', offset: 0, hasMore: true, total: 2,
  }
  const locatedPage = {
    ...oldestPage,
    commits: [
      { sha: oldest, parents: [], subject: 'Oldest commit', author: 'User', email: '', time: 1 },
      { sha: head, parents: [oldest], subject: 'Current HEAD', author: 'User', email: '', time: 2 },
    ],
    hasMore: false,
  }
  api.gitGraphPage.mockResolvedValueOnce(oldestPage).mockResolvedValueOnce(locatedPage)
  render(<GitGraphView root="/repo" />)

  await screen.findAllByText('Current HEAD')
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  expect(api.gitGraphPage.mock.calls[1][2]).toMatchObject({ ascending: true, offset: 0, locate: head })
  expect(screen.getAllByRole('row').find(row => row.textContent?.includes('Current HEAD'))?.getAttribute('aria-selected')).toBe('true')
})

it('locates a newly refreshed HEAD before following it in the graph', async () => {
  const previousHead = 'a'.repeat(40), nextHead = 'b'.repeat(40)
  const page = (sha: string, subject: string) => ({
    commits: [{ sha, parents: [], subject, author: 'User', email: '', time: 1 }],
    refs: [], branches: ['main'], branch: 'main', head: sha, baseline: sha,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  })
  const status = (head: string) => ({
    isRepo: true, branch: 'main', head, ahead: 0, behind: 0,
    staged: [], changes: [], untracked: [], conflicts: [], operation: null, pendingMessage: '', error: null,
  })
  gitState.statuses = { '/repo': status(previousHead) }
  api.gitGraphPage.mockResolvedValueOnce(page(previousHead, 'Previous HEAD'))
  const view = render(<GitGraphView root="/repo" />)
  await findRow('Previous HEAD')

  api.gitGraphPage.mockResolvedValueOnce(page(nextHead, 'Updated HEAD'))
  gitState.statuses = { '/repo': status(nextHead) }
  view.rerender(<GitGraphView root="/repo" />)

  await screen.findAllByText('Updated HEAD')
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  expect(api.gitGraphPage.mock.calls[1][2]).toMatchObject({ locate: nextHead })
  expect(screen.getAllByRole('row').find(row => row.textContent?.includes('Updated HEAD'))?.getAttribute('aria-selected')).toBe('true')
})

it('shows row metadata and starts file and diff reads before the full commit detail returns', async () => {
  const first = 'a'.repeat(40), selected = 'b'.repeat(40), parent = 'c'.repeat(40)
  const file = 'src/selected.ts'
  api.gitGraphPage.mockResolvedValue({
    commits: [
      { sha: first, parents: [], subject: 'First', author: 'User', email: 'user@example.com', time: 1 },
      { sha: selected, parents: [parent], subject: 'Selected from row', author: 'Other', email: 'other@example.com', time: 2 },
    ],
    refs: [], branches: ['main'], branch: 'main', head: first, snapshot: 'snapshot', offset: 0, hasMore: false, total: 2,
  })
  api.gitGraphDetail.mockResolvedValueOnce({ sha: first, parents: [], subject: 'First', author: 'User', email: 'user@example.com', time: 1, authorTime: 1, body: 'First body' })
  api.gitGraphFiles.mockResolvedValueOnce({ files: [], hasMore: false })
  gitGraphNavigation.set('/repo', { scope: 'all', branch: '', returnBranch: '', remote: true, ascending: false, tags: true, search: '', selected: first, offset: 0 })
  render(<GitGraphView root="/repo" />)
  await screen.findByText('First body', {}, { timeout: 10_000 })
  expect(api.gitGraphDetail).toHaveBeenCalledTimes(1)
  const rows = screen.getAllByRole('row')

  api.gitGraphDetail.mockClear()
  api.gitGraphFiles.mockClear()
  api.gitGraphDiff.mockClear()
  api.gitGraphDiff.mockResolvedValueOnce({ patch: '', truncated: true })
    .mockResolvedValueOnce({ patch: 'expanded commit patch', truncated: false })
  let finishDetail!: (detail: { sha: string; parents: string[]; subject: string; author: string; email: string; time: number; authorTime: number; body: string }) => void
  let detailResolved = false
  api.gitGraphDetail.mockImplementationOnce(() => new Promise(resolve => {
    finishDetail = detail => { detailResolved = true; resolve(detail) }
  }))
  api.gitGraphFiles.mockResolvedValueOnce({ files: [{ path: file, status: 'M' }], hasMore: false })

  fireEvent.click(rows.find(row => row.textContent?.includes('Selected from row'))!)
  await waitFor(() => expect(api.gitGraphDetail).toHaveBeenCalledWith('/repo', expect.any(String), selected))
  await waitFor(() => expect(api.gitGraphFiles).toHaveBeenCalledWith('/repo', expect.any(String), selected, parent, 0, expect.any(Number)))
  await waitFor(() => expect(api.gitGraphDiff).toHaveBeenCalledWith('/repo', expect.any(String), selected, parent, file))
  fireEvent.click(await screen.findByRole('button', { name: 'diff.loadLarge' }))
  expect(await screen.findByText('expanded commit patch')).toBeTruthy()
  expect(api.gitGraphDiff).toHaveBeenLastCalledWith('/repo', expect.any(String), selected, parent, file, true)
  expect(detailResolved).toBe(false)
  expect(screen.getByRole('button', { name: parent.slice(0, 8) })).toBeTruthy()

  finishDetail({ sha: selected, parents: [parent], subject: 'Selected from row', author: 'Other', email: 'other@example.com', time: 2, authorTime: 2, body: 'Selected body' })
  await screen.findByText('Selected body')
  expect(api.gitGraphFiles).toHaveBeenCalledTimes(1)
}, 15_000)

it('clears the graph search and keeps focus in the input', async () => {
  render(<GitGraphView root="/repo" />)
  const search = screen.getByRole('textbox', { name: 'git.graph.search' }) as HTMLInputElement
  expect(search.maxLength).toBe(512)
  expect(search.getAttribute('spellcheck')).toBe('false')
  expect(search.getAttribute('autocorrect')).toBe('off')
  expect(search.getAttribute('autocapitalize')).toBe('none')
  expect(search.getAttribute('autocomplete')).toBe('off')
  fireEvent.change(search, { target: { value: 'fix parser' } })
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: 'fix parser' }))

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.clearSearch' }))
  expect(search.value).toBe('')
  expect(document.activeElement).toBe(search)
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: '' }))
})

it('clearing search locates HEAD, while double-clicking a search result locates that commit', async () => {
  const head = 'a'.repeat(40), result = 'b'.repeat(40)
  const headCommit = { sha: head, parents: [result], subject: 'Current HEAD', author: 'User', email: '', time: 2 }
  const resultCommit = { sha: result, parents: [], subject: 'Search match', author: 'User', email: '', time: 1 }
  gitState.statuses = { '/repo': { isRepo: true, branch: 'main', head, ahead: 0, behind: 0, staged: [], changes: [], untracked: [], conflicts: [], operation: null, pendingMessage: '', error: null } }
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits: query.search ? [resultCommit] : query.locate === result ? [resultCommit] : [headCommit, resultCommit],
    refs: query.search ? [] : [{ name: 'main', sha: head, kind: 'local', head: true, ahead: 0, behind: 0 }],
    branches: ['main'], branch: 'main', head, baseline: head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: query.search ? 1 : 2,
  }))
  render(<GitGraphView root="/repo" />)
  await findRow('Current HEAD')
  const search = screen.getByRole('textbox', { name: 'git.graph.search' }) as HTMLInputElement
  fireEvent.change(search, { target: { value: 'needle' } })
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: 'needle' }))

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.clearSearch' }))
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: '', locate: head }))
  expect(await findRow('Current HEAD')).toBeTruthy()

  fireEvent.change(search, { target: { value: 'needle' } })
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: 'needle' }))
  const resultRow = (await screen.findAllByText('Search match')).find(node => node.closest('[role="row"]'))?.closest('[role="row"]')
  expect(resultRow).toBeTruthy()
  fireEvent.doubleClick(resultRow!)
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: '', locate: result }))
  expect(search.value).toBe('')
  expect((await screen.findAllByText('Search match')).length).toBeGreaterThan(0)
})

it('locates the current branch commit and returns the graph to the top', async () => {
  const first = 'a'.repeat(40), head = 'b'.repeat(40)
  api.gitGraphPage.mockResolvedValue({
    commits: [
      { sha: first, parents: [head], subject: 'Previous', author: 'User', email: '', time: 1 },
      { sha: head, parents: [], subject: 'Current', author: 'User', email: '', time: 2 },
    ],
    refs: [{ name: 'main', sha: head, kind: 'local', head: true, ahead: 12, behind: 23 }], branches: ['main'], branch: 'main', head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 2,
  })
  render(<GitGraphView root="/repo" />)
  const ahead = await screen.findByText('↑12')
  const scroller = ahead.closest('[role="row"]')?.closest('.overflow-auto') as HTMLDivElement
  scroller.scrollTo = ((options?: ScrollToOptions) => { scroller.scrollTop = options?.top ?? 0 }) as typeof scroller.scrollTo
  scroller.scrollTop = 84
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.locateBranch' }))
  expect(scroller.scrollTop).toBe(28)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.backToTop' }))
  expect(scroller.scrollTop).toBe(0)
})

it('jumps to the last matching commit across all graph pages', async () => {
  const head = 'a'.repeat(40)
  const oldest = 'b'.repeat(40)
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits: [{ sha: query.toEnd ? oldest : head, parents: [], subject: query.toEnd ? 'Last matching commit' : 'First loaded commit', author: 'User', email: '', time: 1 }],
    refs: [], branches: ['main'], branch: 'main', head,
    snapshot: 'snapshot', offset: query.toEnd ? 100 : 0, hasMore: !query.toEnd, total: query.toEnd ? 101 : null,
  }))
  render(<GitGraphView root="/repo" />)
  const target = await findRow('First loaded commit')
  const scroller = target.closest('[role="row"]')?.closest('.overflow-auto') as HTMLDivElement
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 560 })
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 280 })

  const bottom = screen.getByRole('button', { name: 'git.graph.backToBottom' })
  expect(bottom.nextElementSibling).toBe(screen.getByRole('button', { name: 'git.graph.more' }))
  fireEvent.click(bottom)
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ toEnd: true, offset: 0, ascending: false }))
  // The selected commit also renders its subject in the details pane, so look for the row itself.
  await waitFor(() => expect(screen.getAllByRole('row').some(row => row.textContent?.includes('Last matching commit'))).toBe(true))
  expect(scroller.scrollTop).toBe(280)
})
