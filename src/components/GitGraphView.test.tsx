// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { api, viewState, gitState, GitAvatar, GitGraphView, findRow } from './GitGraphView.fixture'

it('moves the virtual history window without rendering the selected commit details again', async () => {
  const commits = Array.from({ length: 100 }, (_, i) => ({
    sha: i === 0 ? 'a'.repeat(40) : i.toString(16).padStart(40, '0'),
    parents: [], subject: `History ${i}`, author: 'User', email: '', time: 2,
  }))
  api.gitGraphPage.mockResolvedValue({ commits, refs: [], branches: ['main'], branch: 'main',
    head: commits[0].sha, snapshot: 'snapshot', offset: 0, hasMore: false, total: commits.length })
  render(<GitGraphView root="/repo" />)
  const row = await findRow('History 0')
  await waitFor(() => expect(GitAvatar).toHaveBeenCalled())
  const scroller = row.closest('.overflow-auto') as HTMLDivElement
  vi.mocked(GitAvatar).mockClear()
  scroller.scrollTop = 56 * 28
  fireEvent.scroll(scroller)
  expect(screen.getByText('History 56')).toBeTruthy()
  expect(GitAvatar).not.toHaveBeenCalled()
})
it.each([true, false])('locates a selected local branch tip after deep scrolling (oldest first: %s)', async ascending => {
  const tip = 'd'.repeat(40)
  viewState.gitGraphAscending = ascending
  gitState.branches = { '/repo': { branches: [{ name: 'dev', kind: 'local', sha: tip, current: false, upstream: '', time: 1, subject: '' }] } }
  const tipIndex = ascending ? 47 : 0
  const branchCommits = Array.from({ length: 48 }, (_, index) => ({
    sha: index === tipIndex ? tip : index.toString(16).padStart(40, '0'),
    parents: [], subject: index === tipIndex ? 'dev tip' : `dev commit ${index}`,
    author: 'User', email: '', time: index,
  }))
  const head = 'a'.repeat(40)
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits: query.scope === 'branch' ? branchCommits : [{ sha: head, parents: [], subject: 'Current HEAD', author: 'User', email: '', time: 2 }],
    refs: [], branches: ['dev', 'main'], branch: 'main', head, baseline: query.scope === 'branch' ? tip : head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: query.scope === 'branch' ? branchCommits.length : 1,
  }))
  render(<GitGraphView root="/repo" />)
  const headRow = await findRow('Current HEAD')
  const scroller = headRow.closest('[role="row"]')?.closest('.overflow-auto') as HTMLDivElement
  scroller.scrollTo = ((options?: ScrollToOptions) => { scroller.scrollTop = options?.top ?? 0 }) as typeof scroller.scrollTo
  scroller.scrollTop = 560
  fireEvent.scroll(scroller)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: 'dev' }))
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ scope: 'branch', branch: 'dev', remote: true, ascending, locate: tip }))
  expect((await screen.findAllByText('dev tip')).some(node => node.closest('[role="row"]'))).toBe(true)
  await waitFor(() => expect(scroller.scrollTop).toBe(tipIndex * 28))
  expect(screen.queryByRole('menu')).toBeNull()
})

it('locates a selected remote branch from the page baseline when cached branch data has no SHA', async () => {
  const tip = 'e'.repeat(40)
  const head = 'a'.repeat(40)
  viewState.gitGraphAscending = true
  gitState.branches = { '/repo': { branches: [
    { name: 'main', kind: 'local', sha: head, current: true, upstream: 'origin/main', time: 2, subject: '' },
    { name: 'origin/main', kind: 'remote', sha: '', current: false, upstream: '', time: 1, subject: '' },
  ] } }
  const branchCommits = Array.from({ length: 40 }, (_, index) => ({
    sha: index === 39 ? tip : (index + 10).toString(16).padStart(40, '0'),
    parents: [], subject: index === 39 ? 'remote tip' : `remote commit ${index}`,
    author: 'User', email: '', time: index,
  }))
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits: query.scope === 'branch'
      ? query.locate === tip ? branchCommits : []
      : [{ sha: head, parents: [], subject: 'Current HEAD', author: 'User', email: '', time: 2 }],
    refs: [], branches: ['main'], branch: 'main', head,
    baseline: query.scope === 'branch' ? tip : head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: query.scope === 'branch' ? branchCommits.length : 1,
  }))
  render(<GitGraphView root="/repo" />)
  const headRow = await findRow('Current HEAD')
  const scroller = headRow.closest('[role="row"]')?.closest('.overflow-auto') as HTMLDivElement
  scroller.scrollTo = ((options?: ScrollToOptions) => { scroller.scrollTop = options?.top ?? 0 }) as typeof scroller.scrollTo
  scroller.scrollTop = 420
  fireEvent.scroll(scroller)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: 'origin/main' }))
  await waitFor(() => expect(api.gitGraphPage.mock.calls.some(([, , query]) =>
    query.scope === 'branch' && query.branch === 'refs/remotes/origin/main' && query.locate === tip,
  )).toBe(true))
  expect((await screen.findAllByText('remote tip')).some(node => node.closest('[role="row"]'))).toBe(true)
  await waitFor(() => expect(scroller.scrollTop).toBe(39 * 28))
})

it('prefers the selected branch snapshot tip when the cached branch list is stale', async () => {
  const stale = 'b'.repeat(40), tip = 'c'.repeat(40), head = 'a'.repeat(40)
  viewState.gitGraphAscending = true
  gitState.branches = { '/repo': { branches: [{ name: 'dev', kind: 'local', sha: stale, current: false, upstream: '', time: 1, subject: '' }] } }
  const scopeCommits = [
    { sha: stale, parents: [], subject: 'Cached tip', author: 'User', email: '', time: 1 },
    { sha: tip, parents: [stale], subject: 'Fresh tip', author: 'User', email: '', time: 2 },
  ]
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits: query.scope === 'branch' ? scopeCommits : [{ sha: head, parents: [], subject: 'Current HEAD', author: 'User', email: '', time: 3 }],
    refs: [], branches: ['dev', 'main'], branch: 'main', head,
    baseline: query.scope === 'branch' ? tip : head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: query.scope === 'branch' ? 2 : 1,
  }))
  render(<GitGraphView root="/repo" />)
  const headRow = await findRow('Current HEAD')
  const scroller = headRow.closest('[role="row"]')?.closest('.overflow-auto') as HTMLDivElement
  scroller.scrollTo = ((options?: ScrollToOptions) => { scroller.scrollTop = options?.top ?? 0 }) as typeof scroller.scrollTo
  scroller.scrollTop = 400
  fireEvent.scroll(scroller)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: 'dev' }))

  await waitFor(() => expect(api.gitGraphPage.mock.calls.some(([, , query]) =>
    query.scope === 'branch' && query.branch === 'dev' && query.locate === stale,
  )).toBe(true))
  expect((await screen.findAllByText('Fresh tip')).some(node => node.closest('[role="row"]'))).toBe(true)
  await waitFor(() => expect(scroller.scrollTop).toBe(28))
})

it.each([
  { label: 'All', option: 'all', scope: 'all', relatedRemotes: false },
  { label: 'Current', option: 'current', scope: 'current', relatedRemotes: false },
  { label: 'Related', option: 'related', scope: 'all', relatedRemotes: true },
])('relocates HEAD after switching to the $label scope', async ({ option, scope, relatedRemotes }) => {
  const head = 'f'.repeat(40), previous = 'e'.repeat(40)
  if (option === 'all') viewState.gitGraphScope = 'current'
  const commits = [
    { sha: head, parents: [previous], subject: 'Current HEAD', author: 'User', email: '', time: 2 },
    { sha: previous, parents: [], subject: 'Previous', author: 'User', email: '', time: 1 },
  ]
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits, refs: [{ name: 'main', sha: head, kind: 'local', head: true, ahead: 0, behind: 0 }],
    branches: ['main'], branch: 'main', head, baseline: head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: commits.length,
  }))
  render(<GitGraphView root="/repo" />)
  const row = await findRow('Current HEAD')
  const scroller = row.closest('[role="row"]')?.closest('.overflow-auto') as HTMLDivElement
  scroller.scrollTo = ((options?: ScrollToOptions) => { scroller.scrollTop = options?.top ?? 0 }) as typeof scroller.scrollTo
  scroller.scrollTop = 420
  fireEvent.scroll(scroller)
  const previousReads = api.gitGraphPage.mock.calls.length

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: `git.graph.${option}` }))

  await waitFor(() => expect(api.gitGraphPage.mock.calls.slice(previousReads).some(([, , query]) =>
    query.scope === scope && query.locate === head && query.relatedRemotes === relatedRemotes,
  )).toBe(true))
  await waitFor(() => expect(scroller.scrollTop).toBe(0))
})

it('keeps detached HEAD in the Current scope when locating it', async () => {
  const head = 'f'.repeat(40)
  viewState.gitGraphScope = 'all'
  gitState.statuses = { '/repo': {
    isRepo: true, branch: '', head, ahead: 0, behind: 0,
    staged: [], changes: [], untracked: [], conflicts: [], operation: null, pendingMessage: '', error: null,
  } }
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits: [{ sha: head, parents: [], subject: 'Detached HEAD', author: 'User', email: '', time: 1 }],
    refs: [], branches: [], branch: '', head, baseline: head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  }))
  render(<GitGraphView root="/repo" />)
  await screen.findAllByText('Detached HEAD')

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.graph.current' }))
  await waitFor(() => expect(api.gitGraphPage.mock.calls.some(([, , query]) =>
    query.scope === 'current' && query.locate === head,
  )).toBe(true))
  expect(api.gitGraphPage.mock.calls.slice(1).some(([, , query]) => query.scope === 'all')).toBe(false)
})
