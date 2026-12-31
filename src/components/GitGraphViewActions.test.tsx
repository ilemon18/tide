// @vitest-environment jsdom
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { api, viewState, patch, copy, confirm, GitGraphView, openGitGT, gitGraphNavigation, jumpToGitCommit, findRow } from './GitGraphView.fixture'

it('shows a detached HEAD badge and preserves local tracking counts on graph refs', async () => {
  const head = 'c'.repeat(40)
  api.gitGraphPage.mockResolvedValue({
    commits: [{ sha: head, parents: [], subject: 'Detached', author: 'User', email: '', time: 1 }],
    refs: [{ name: 'feature', sha: head, kind: 'local', ahead: 3, behind: 2 }],
    branches: ['feature'], branch: '', head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  })
  render(<GitGraphView root="/repo" />)
  expect(await screen.findByText('HEAD')).toBeTruthy()
  expect(screen.getByText('↑3')).toBeTruthy()
  expect(screen.getByText('↓2')).toBeTruthy()
})

it('keeps the open graph available but blocks sidebar navigation while Git is disabled', async () => {
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  viewState.gitEnabled = false
  view.rerender(<GitGraphView root="/repo" />)
  const commit = screen.getByRole('button', { name: 'git.graph.commitLabel' })
  expect(commit.hasAttribute('disabled')).toBe(true)
  fireEvent.click(commit)
  expect(viewState.activityView).toBe('explorer')
  expect(screen.getByRole('textbox', { name: 'git.graph.search' })).toBeTruthy()
  viewState.gitEnabled = true
  view.rerender(<GitGraphView root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.commitLabel' }))
  expect(viewState.activityView).toBe('git')
})

it('toggles tag decorations without reloading history', async () => {
  render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  const count = api.gitGraphPage.mock.calls.length
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.graph.tags' }))
  expect(patch).toHaveBeenCalledWith({ gitGraphTags: false, gitGraphTagMode: 'none' })
  expect(api.gitGraphPage.mock.calls.length).toBe(count)
})

it('persists graph order, remote visibility and all/current scope as shared settings', async () => {
  render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.graph.remote' }))
  expect(patch).toHaveBeenCalledWith({ gitGraphRemote: false, gitGraphRemoteMode: 'none' })
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.newest' }))
  await waitFor(() => expect(screen.getAllByRole('columnheader').at(-1)?.getAttribute('aria-sort')).toBe('ascending'))
  expect(patch).toHaveBeenCalledWith({ gitGraphAscending: true })
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.graph.current' }))
  expect(patch).toHaveBeenCalledWith({ gitGraphScope: 'current' })
})

it('keeps the active scope, search and related-remote filter when a branch reference is already visible', async () => {
  const sha = 'c'.repeat(40)
  const commit = { sha, parents: [], subject: 'Target commit', author: 'User', email: '', time: 1 }
  const ref = { name: 'origin/main', kind: 'remote' as const, sha }
  gitGraphNavigation.set('/repo', {
    scope: 'current', branch: '', returnBranch: 'main', remote: true, remoteMode: 'local', ascending: true,
    tags: false, tagMode: 'none', search: 'Target', selected: '', offset: 0,
  })
  viewState.gitGraphScope = 'current'
  viewState.gitGraphAscending = true
  viewState.gitGraphRemote = true
  viewState.gitGraphRemoteMode = 'local'
  viewState.gitGraphTags = false
  viewState.gitGraphTagMode = 'none'
  api.gitGraphPage.mockResolvedValue({
    commits: [commit], refs: [ref], branches: ['main'], branch: 'main', head: sha,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  })
  render(<GitGraphView root="/repo" />)
  await findRow('Target commit')

  jumpToGitCommit('/repo', sha, { ref: { name: ref.name, kind: ref.kind } })

  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({
    scope: 'current', remote: true, relatedRemotes: true, tags: false, ascending: true, search: 'Target', locate: sha,
  }))
  expect((screen.getByRole('textbox', { name: 'git.graph.search' }) as HTMLInputElement).value).toBe('Target')
  expect(gitGraphNavigation.get('/repo')).toMatchObject({ scope: 'current', remoteMode: 'local', tagMode: 'none' })
  expect(patch).not.toHaveBeenCalledWith({ gitGraphRemote: true, gitGraphRemoteMode: 'all' })
})

it('widens only remote visibility when the related filter does not render the requested remote ref', async () => {
  const sha = 'd'.repeat(40)
  const commit = { sha, parents: [], subject: 'Target commit', author: 'User', email: '', time: 1 }
  const exactRef = { name: 'origin/topic', kind: 'remote' as const, sha }
  gitGraphNavigation.set('/repo', {
    scope: 'all', branch: '', returnBranch: 'main', remote: true, remoteMode: 'local', ascending: true,
    tags: false, tagMode: 'none', search: 'No match', selected: '', offset: 0,
  })
  viewState.gitGraphAscending = true
  viewState.gitGraphRemote = true
  viewState.gitGraphRemoteMode = 'local'
  viewState.gitGraphTags = false
  viewState.gitGraphTagMode = 'none'
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits: query.search ? [] : [commit],
    refs: query.search ? [] : [query.relatedRemotes ? { ...exactRef, name: 'origin/other' } : exactRef],
    branches: ['main'], branch: 'main', head: sha, snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  }))
  render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(1))

  jumpToGitCommit('/repo', sha, { ref: { name: exactRef.name, kind: exactRef.kind } })

  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({
    scope: 'all', remote: true, relatedRemotes: false, tags: false, ascending: true, search: '', locate: sha,
  }))
  expect(api.gitGraphPage.mock.calls.length).toBe(4)
  expect(patch).toHaveBeenCalledWith({ gitGraphRemote: true, gitGraphRemoteMode: 'all' })
})

it('enables local tags without widening the current-branch scope for a hidden tag jump', async () => {
  const sha = 'e'.repeat(40)
  const commit = { sha, parents: [], subject: 'Tagged HEAD', author: 'User', email: '', time: 1 }
  const tag = { name: 'release', kind: 'tag' as const, sha }
  gitGraphNavigation.set('/repo', {
    scope: 'current', branch: '', returnBranch: 'main', remote: false, remoteMode: 'none', ascending: false,
    tags: false, tagMode: 'none', search: '', selected: '', offset: 0,
  })
  viewState.gitGraphScope = 'current'
  viewState.gitGraphRemote = false
  viewState.gitGraphRemoteMode = 'none'
  viewState.gitGraphTags = false
  viewState.gitGraphTagMode = 'none'
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits: [commit], refs: query.tags ? [tag] : [], branches: ['main'], branch: 'main', head: sha,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  }))
  render(<GitGraphView root="/repo" />)

  jumpToGitCommit('/repo', sha, { ref: { name: tag.name, kind: tag.kind } })

  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({
    scope: 'current', remote: false, tags: true, remoteTags: false, ascending: false, search: '', locate: sha,
  }))
  expect(patch).toHaveBeenCalledWith({ gitGraphTags: true, gitGraphTagMode: 'local' })
})

it('widens the scope for a branch jump outside the current branch while preserving sort and ref filters', async () => {
  const current = 'f'.repeat(40), target = 'a'.repeat(40)
  const currentCommit = { sha: current, parents: [], subject: 'Current HEAD', author: 'User', email: '', time: 2 }
  const targetCommit = { sha: target, parents: [], subject: 'Other branch target', author: 'User', email: '', time: 1 }
  const ref = { name: 'feature', kind: 'local' as const, sha: target }
  gitGraphNavigation.set('/repo', {
    scope: 'current', branch: '', returnBranch: 'main', remote: false, remoteMode: 'none', ascending: true,
    tags: false, tagMode: 'none', search: '', selected: '', offset: 0,
  })
  viewState.gitGraphScope = 'current'
  viewState.gitGraphAscending = true
  viewState.gitGraphRemote = false
  viewState.gitGraphRemoteMode = 'none'
  viewState.gitGraphTags = false
  viewState.gitGraphTagMode = 'none'
  api.gitGraphPage.mockImplementation(async (_root, _id, query) => ({
    commits: query.scope === 'all' ? [targetCommit] : [currentCommit], refs: query.scope === 'all' ? [ref] : [],
    branches: ['main', 'feature'], branch: 'main', head: current, snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  }))
  render(<GitGraphView root="/repo" />)
  await screen.findAllByText('Current HEAD')

  jumpToGitCommit('/repo', target, { ref: { name: ref.name, kind: ref.kind } })

  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({
    scope: 'all', remote: false, tags: false, ascending: true, search: '', locate: target, includeLocateTarget: true,
  }))
  await findRow('Other branch target')
  expect(gitGraphNavigation.get('/repo')).toMatchObject({ scope: 'all', ascending: true, remoteMode: 'none', tagMode: 'none' })
})

it('keeps the HEAD location when the remote visibility filter reloads the graph', async () => {
  const first = 'e'.repeat(40), head = 'f'.repeat(40)
  api.gitGraphPage.mockResolvedValue({
    commits: [
      { sha: first, parents: [head], subject: 'Previous', author: 'User', email: '', time: 1 },
      { sha: head, parents: [], subject: 'Current', author: 'User', email: '', time: 2 },
    ],
    refs: [], branches: ['main'], branch: 'main', head, snapshot: 'snapshot', offset: 0, hasMore: false, total: 2,
  })
  render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(3))
  const scroller = screen.getAllByRole('row')[1].closest('.overflow-auto') as HTMLDivElement
  scroller.scrollTo = ((options?: ScrollToOptions) => { scroller.scrollTop = options?.top ?? 0 }) as typeof scroller.scrollTo
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.graph.remote' }))
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(scroller.scrollTop).toBe(28))
  expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ locate: head })
  expect(screen.getAllByRole('row').find(row => row.textContent?.includes('Current'))?.getAttribute('aria-selected')).toBe('true')
})

it('keeps detached HEAD recovery in the tools menu and offers both reset toolbar actions', async () => {
  const head = 'a'.repeat(40)
  api.gitGraphPage.mockResolvedValue({ commits: [{ sha: head, parents: [], subject: 'Detached', author: 'User', email: '', time: 1 }], refs: [], branches: ['main'], branch: '', head, snapshot: 'snapshot', offset: 0, hasMore: false, total: 1 })
  api.gitReturnPreview.mockResolvedValue({ branch: 'main', head, target: head, fingerprint: 'fingerprint' })
  gitGraphNavigation.set('/repo', { scope: 'all', branch: '', returnBranch: 'main', remote: true, ascending: false, search: '', selected: head, offset: 0 })
  render(<GitGraphView root="/repo" />)
  await findRow('Detached')
  expect(screen.queryByRole('button', { name: 'git.graph.return' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.resetLabel' }))
  expect(screen.getByRole('button', { name: 'git.undoLastCommit' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'git.resetAll' })).toBeTruthy()

  fireEvent.keyDown(document, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.tools' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.graph.resetPrimary' }))
  await waitFor(() => expect(api.gitResetReturn).toHaveBeenCalledWith('/repo', expect.objectContaining({ branch: 'main', head })))
  expect(api.gitReturnPreview).toHaveBeenCalledWith('/repo', 'main')
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'git.graph.resetPrimary', danger: true }))
})

it('offers separate full-message and full-ID copies and keeps merge and branch actions', async () => {
  const sha = 'a'.repeat(40)
  api.gitGraphPage.mockResolvedValue({ commits: [{ sha, parents: [], subject: 'Commit', author: 'User', email: '', time: 0 }], refs: [], branches: ['main'], branch: 'main', head: sha, snapshot: 'snapshot', offset: 0, hasMore: false, total: null })
  render(<GitGraphView root="/repo" />)
  const row = await findRow('Commit')
  fireEvent.contextMenu(row)
  expect(screen.getByRole('button', { name: 'git.graph.merge' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'git.graph.branch' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.copyMessage' }))
  await waitFor(() => expect(api.gitRebaseMessage).toHaveBeenCalledWith('/repo', expect.any(String), sha))
})

it('pins the GitGT full-client link at the bottom of the More menu', async () => {
  render(<GitGraphView root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.tools' }))

  const link = await screen.findByRole('menuitem', { name: 'git.about.menuNotice' })
  fireEvent.click(link)
  expect(openGitGT).toHaveBeenCalledOnce()
})

it('copies full SHA and the eight-character Commit Id separately', async () => {
  const sha = 'a'.repeat(40)
  api.gitGraphPage.mockResolvedValue({ commits: [{ sha, parents: [], subject: 'Commit', author: 'User', email: '', time: 0 }], refs: [], branches: ['main'], branch: 'main', head: sha, snapshot: 'snapshot', offset: 0, hasMore: false, total: null })
  render(<GitGraphView root="/repo" />)
  const row = await findRow('Commit')
  fireEvent.contextMenu(row)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.copySha' }))
  expect(copy).toHaveBeenLastCalledWith(sha, 'git.graph.copySha')
  fireEvent.contextMenu(row)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.copyCommitId' }))
  expect(copy).toHaveBeenLastCalledWith(sha.slice(0, 8), 'git.graph.copyCommitId')
})
