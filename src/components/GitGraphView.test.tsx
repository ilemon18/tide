// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api, t, viewState, patch, copy, gitState, confirm, branchMutation } = vi.hoisted(() => ({ gitState: { busy: null as string | null, statuses: {} as Record<string, unknown>, branches: {} as Record<string, unknown>, identities: {} as Record<string, unknown>, revisions: {} as Record<string, number>, historyRevisions: {} as Record<string, number>, loadBranches: vi.fn(), loadIdentity: vi.fn() }, api: { gitGraphPage: vi.fn(), gitCancelRead: vi.fn(), gitGraphDetail: vi.fn(), gitGraphFiles: vi.fn(), gitGraphDiff: vi.fn(), gitDiffFull: vi.fn(), gitRebaseMessage: vi.fn(), gitReturnPreview: vi.fn(), gitResetReturn: vi.fn() }, t: (key: string) => key, viewState: { sidebarVisible: true, activityView: 'explorer', activeRootId: '/repo', gitGraphScope: 'all', gitGraphAscending: false, gitGraphRemote: true, gitGraphTags: true, gitGraphRemoteMode: 'all', gitGraphTagMode: 'all' }, patch: vi.fn(), copy: vi.fn(), confirm: vi.fn(), branchMutation: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api, errorCode: () => '', errorText: String }))
vi.mock('../i18n', () => ({ useT: () => t, currentLocale: () => 'en' }))
vi.mock('../store/settings', () => ({ useSettings: Object.assign((select: (state: unknown) => unknown) => select(viewState), { getState: () => ({ ...viewState, patch }) }) }))
vi.mock('../store/git', () => ({ useGit: (select: (state: unknown) => unknown) => select(gitState), branchMutation }))
vi.mock('../store/tabs', () => ({ useTabs: (select: (state: unknown) => unknown) => select({ diffEpoch: {} }) }))
vi.mock('../store/workspace', () => ({ useWorkspace: Object.assign((select: (state: unknown) => unknown) => select({ ...viewState, roots: [{ id: '/repo', isGitRepo: true }] }), { getState: () => ({ ...viewState, roots: [{ id: '/repo', isGitRepo: true }], setActiveRoot: (id: string) => { viewState.activeRootId = id } }) }) }))
vi.mock('../lib/memory', () => ({ onMemoryReclaim: () => () => {} }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('../lib/clipboard', () => ({ copyText: copy }))
vi.mock('../lib/gitgt', () => ({ openGitGT: vi.fn() }))
vi.mock('../store/ui', () => ({ useUi: Object.assign((select: (state: unknown) => unknown) => select(viewState), { getState: () => ({ ...viewState, confirm, setActivityView: (view: string) => { viewState.activityView = view } }) }) }))
vi.mock('./GitHistoryDialogs', () => ({ GitHistoryDialogs: () => null }))
vi.mock('./GitRepositoryDialog', () => ({ GitRepositoryDialog: () => null }))
vi.mock('./GitDialogs', () => ({ GitDialogs: () => null }))
vi.mock('./GitAvatar', () => ({ GitAvatar: () => null }))
vi.mock('./GitSettings', () => ({ GitSettings: () => null }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./GitPatchPreview', () => ({ GitPatchPreview: () => null }))
vi.mock('./GitBlameView', () => ({ GitBlameView: () => null }))
import { GitGraphView } from './GitGraphView'
import { openGitGT } from '../lib/gitgt'
import { gitGraphNavigation, jumpToGitCommit } from '../lib/gitGraphState'
import { graphLaneX } from '../lib/gitGraphLayout'
beforeEach(() => {
  vi.clearAllMocks(); vi.spyOn(document, 'hasFocus').mockReturnValue(true); gitGraphNavigation.clear(); Object.assign(viewState, { sidebarVisible: true, activityView: 'explorer', activeRootId: '/repo', gitGraphScope: 'all', gitGraphAscending: false, gitGraphRemote: true, gitGraphTags: true, gitGraphRemoteMode: 'all', gitGraphTagMode: 'all' }); patch.mockImplementation((values: Partial<typeof viewState>) => { Object.assign(viewState, values) })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  api.gitGraphPage.mockResolvedValue({ commits: [], refs: [], branches: ['dev', 'main'], branch: 'main', head: '', snapshot: 'snapshot', offset: 0, hasMore: false, total: null })
  api.gitCancelRead.mockResolvedValue(undefined)
  api.gitGraphDetail.mockResolvedValue({ sha: 'a'.repeat(40), parents: [], subject: 'Commit', author: 'User', email: '', time: 0, body: '', authorTime: 0 })
  api.gitGraphFiles.mockResolvedValue({ files: [], hasMore: false })
  api.gitGraphDiff.mockResolvedValue({ patch: '', binary: false })
  api.gitDiffFull.mockResolvedValue({ patch: '', binary: false, truncated: false })
  api.gitRebaseMessage.mockResolvedValue('Commit\n\nFull body')
  api.gitReturnPreview.mockResolvedValue({ branch: 'main', head: 'a'.repeat(40), target: 'a'.repeat(40), fingerprint: 'fingerprint' })
  api.gitResetReturn.mockResolvedValue('')
  confirm.mockResolvedValue(true)
  branchMutation.mockImplementation(async (_root: string, _action: string, run: () => Promise<unknown>) => { await run(); return true })
  gitState.busy = null
  gitState.statuses = {}
  gitState.branches = {}
  gitState.identities = {}
  gitState.revisions = {}
  gitState.historyRevisions = {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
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
  const headRow = await screen.findByText('Current HEAD')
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
  const headRow = await screen.findByText('Current HEAD')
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
  const headRow = await screen.findByText('Current HEAD')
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
  const row = await screen.findByText('Current HEAD')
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
it('reloads history only when the graph revision advances, not on worktree edits', async () => {
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(1))
  gitState.revisions = { '/repo': 1 }
  view.rerender(<GitGraphView root="/repo" />)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(api.gitGraphPage).toHaveBeenCalledTimes(1)
  gitState.historyRevisions = { '/repo': 1 }
  view.rerender(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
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
  await screen.findByText('Before')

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
  await screen.findByText('Before')

  let finish!: (value: unknown) => void
  api.gitGraphPage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.graph.remote' }))
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  expect(screen.getAllByText('Before').length).toBeGreaterThan(0)
  expect(screen.getByText('diff.loading')).toBeTruthy()

  finish(page(after, 'After'))
  await screen.findAllByText('After')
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
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: 'Selected', locate: sha }))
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
  gitState.statuses = { '/repo': status('src/a.ts') }
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  fireEvent.click(screen.getByText('git.graph.working'))
  expect((await screen.findAllByText('src/a.ts')).length).toBeGreaterThan(0)

  gitState.statuses = { '/repo': status('src/b.ts') }
  view.rerender(<GitGraphView root="/repo" />)
  expect((await screen.findAllByText('src/b.ts')).length).toBeGreaterThan(0)
})

it('defaults to all history, newest first, with remotes and tags visible', async () => {
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  expect(api.gitGraphPage.mock.calls[0][2]).toMatchObject({ scope: 'all', remote: true, ascending: false })
  expect(screen.getByRole('checkbox', { name: 'git.graph.remote' }).getAttribute('aria-checked')).toBe('true')
  expect(screen.getByRole('checkbox', { name: 'git.graph.tags' }).getAttribute('aria-checked')).toBe('true')
  expect(screen.queryByRole('button', { name: 'git.tags.sync' })).toBeNull()
  const search = screen.getByRole('textbox', { name: 'git.graph.search' }) as HTMLInputElement
  expect(search.parentElement?.className).toContain('flex-[0_1_clamp(120px,22cqi,280px)]')
  expect(search.title).toBe('git.graph.search')
  const scopePicker = screen.getByRole('button', { name: 'git.graph.graph' })
  expect(scopePicker.className).toContain('w-[clamp(120px,16cqi,190px)]')
  expect(scopePicker.getAttribute('data-tip')).toBe('git.graph.all')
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
  await screen.findByText('Selected commit')
  await screen.findByText('git.graph.working')

  fireEvent.click(screen.getAllByRole('row').find(row => row.textContent?.includes('Selected commit'))!)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.newest' }))

  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ ascending: true, locate: selected }))
})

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
  await screen.findByText('Jump target')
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
  await screen.findByText('Previous HEAD')

  api.gitGraphPage.mockResolvedValueOnce(page(nextHead, 'Updated HEAD'))
  gitState.statuses = { '/repo': status(nextHead) }
  view.rerender(<GitGraphView root="/repo" />)

  await screen.findAllByText('Updated HEAD')
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
  expect(api.gitGraphPage.mock.calls[1][2]).toMatchObject({ locate: nextHead })
  expect(screen.getAllByRole('row').find(row => row.textContent?.includes('Updated HEAD'))?.getAttribute('aria-selected')).toBe('true')
})

it('keeps the working marker before commits and disconnected in oldest-first order', async () => {
  const base = 'a'.repeat(40), head = 'b'.repeat(40)
  viewState.gitGraphAscending = true
  gitState.statuses = { '/repo': {
    isRepo: true, branch: 'main', head, ahead: 0, behind: 0,
    staged: [], changes: [{ path: 'src/changed.ts', status: 'M' }], untracked: [], conflicts: [],
    operation: null, pendingMessage: '', error: null,
  } }
  api.gitGraphPage.mockResolvedValue({
    commits: [
      { sha: base, parents: [], subject: 'Oldest commit', author: 'User', email: '', time: 1 },
      { sha: head, parents: [base], subject: 'Current HEAD', author: 'User', email: '', time: 2 },
    ],
    refs: [], branches: ['main'], branch: 'main', head, snapshot: 'snapshot', offset: 0, hasMore: false, total: 2,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findAllByText('Current HEAD')
  await screen.findByText('git.graph.working')
  const rows = [...container.querySelectorAll<HTMLElement>('[role="row"]')]
    .filter(row => row.querySelector('[data-git-graph-cell]'))
  const workingRow = rows.findIndex(row => row.hasAttribute('data-git-working-row'))
  expect(workingRow).toBe(0)
  expect(rows.some(row => row.textContent?.includes('Current HEAD'))).toBe(true)

  expect(container.querySelector('path[data-git-graph-path="edge:*:0"]')).toBeNull()
  expect(container.querySelector(`[data-git-graph-row="${head}"]`)).toBeTruthy()
  expect(container.querySelector('[data-git-sha="*"]')?.getAttribute('cy')).toBe('14')
  expect(container.querySelector(`[data-git-sha="${head}"]`)?.getAttribute('cy')).toBe('70')
})

it('places working changes before HEAD and keeps the connector joined in newest-first order', async () => {
  const base = 'a'.repeat(40), head = 'b'.repeat(40)
  viewState.gitGraphAscending = false
  gitState.statuses = { '/repo': {
    isRepo: true, branch: 'main', head, ahead: 0, behind: 0,
    staged: [], changes: [{ path: 'src/changed.ts', status: 'M' }], untracked: [], conflicts: [],
    operation: null, pendingMessage: '', error: null,
  } }
  api.gitGraphPage.mockResolvedValue({
    commits: [
      { sha: head, parents: [base], subject: 'Current HEAD', author: 'User', email: '', time: 2 },
      { sha: base, parents: [], subject: 'Oldest commit', author: 'User', email: '', time: 1 },
    ],
    refs: [], branches: ['main'], branch: 'main', head, snapshot: 'snapshot', offset: 0, hasMore: false, total: 2,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findByText('Current HEAD')
  await screen.findByText('git.graph.working')
  const rows = [...container.querySelectorAll<HTMLElement>('[role="row"]')]
    .filter(row => row.querySelector('[data-git-graph-cell]'))
  const workingRow = rows.findIndex(row => row.hasAttribute('data-git-working-row'))
  const headRow = rows.findIndex(row => row.textContent?.includes('Current HEAD'))
  expect(workingRow).toBe(0)
  expect(headRow).toBe(workingRow + 1)

  const workingPath = container.querySelector<SVGPathElement>('path[data-git-graph-path="edge:*:0"]')
  const headEntry = container.querySelector<SVGPathElement>(`path[data-git-graph-path="incoming:${head}:0"]`)
  expect(workingPath?.getAttribute('d')).toBe(`M ${graphLaneX(0)} 14 L ${graphLaneX(0)} 28`)
  expect(headEntry?.getAttribute('d')).toBe(`M ${graphLaneX(0)} 28 L ${graphLaneX(0)} 42`)
  expect(container.querySelector('[data-git-sha="*"]')?.getAttribute('cy')).toBe('14')
  expect(container.querySelector(`[data-git-sha="${head}"]`)?.getAttribute('cy')).toBe('42')
})

it('connects working changes through newer refs to the checked-out HEAD', async () => {
  const tip = 'a'.repeat(40), middle = 'b'.repeat(40), head = 'c'.repeat(40), base = 'd'.repeat(40)
  gitState.statuses = { '/repo': {
    isRepo: true, branch: 'test', head, ahead: 0, behind: 0,
    staged: [], changes: [{ path: 'src/changed.ts', status: 'M' }], untracked: [], conflicts: [],
    operation: null, pendingMessage: '', error: null,
  } }
  api.gitGraphPage.mockResolvedValue({
    commits: [
      { sha: tip, parents: [middle], subject: 'Newer ref', author: 'User', email: '', time: 4 },
      { sha: middle, parents: [head], subject: 'Ref before HEAD', author: 'User', email: '', time: 3 },
      { sha: head, parents: [base], subject: 'Checked-out HEAD', author: 'User', email: '', time: 2 },
      { sha: base, parents: [], subject: 'Base', author: 'User', email: '', time: 1 },
    ],
    refs: [{ name: 'test', sha: head, kind: 'local', head: true }],
    branches: ['test'], branch: 'test', head, baseline: head,
    snapshot: 'snapshot', offset: 0, hasMore: false, total: 4,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findByText('Checked-out HEAD')
  await screen.findByText('git.graph.working')
  expect(container.querySelector('[data-git-graph-path="edge:*:0"]')?.getAttribute('d')).toBe('M 22 14 L 22 28')
  expect(container.querySelector(`[data-git-graph-path="through:${tip}:0:0"]`)).toBeTruthy()
  expect(container.querySelector(`[data-git-graph-path="through:${middle}:0:0"]`)).toBeTruthy()
  expect(container.querySelector(`[data-git-graph-path="incoming:${head}:0"]`)).toBeTruthy()
})

it('keeps the uncommitted line connected through a first page without the checked-out HEAD', async () => {
  const tip = 'a'.repeat(40), middle = 'b'.repeat(40), head = 'c'.repeat(40)
  gitState.statuses = { '/repo': {
    isRepo: true, branch: 'main', head, ahead: 0, behind: 0,
    staged: [], changes: [{ path: 'src/changed.ts', status: 'M' }], untracked: [], conflicts: [],
    operation: null, pendingMessage: '', error: null,
  } }
  api.gitGraphPage.mockResolvedValue({
    commits: [
      { sha: tip, parents: [middle], subject: 'Newer side commit', author: 'User', email: '', time: 4 },
      { sha: middle, parents: ['older-side'], subject: 'Side history before HEAD', author: 'User', email: '', time: 3 },
    ],
    refs: [], branches: ['main'], branch: 'main', head, baseline: head,
    snapshot: 'snapshot', offset: 0, hasMore: true, total: 500,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findByText('Newer side commit')
  await screen.findByText('git.graph.working')
  expect(container.querySelector('[data-git-graph-path="edge:*:0"]')?.getAttribute('d')).toBe('M 22 14 L 22 28')
  expect(container.querySelector(`[data-git-graph-path="through:${tip}:0:0"]`)).toBeTruthy()
  expect(container.querySelector(`[data-git-graph-path="through:${middle}:0:0"]`)).toBeTruthy()
  expect(container.querySelector(`[data-git-sha="${head}"]`)).toBeNull()
})

it('keeps working changes visible in oldest-first pages before HEAD has loaded without drawing a ghost lane', async () => {
  const head = 'b'.repeat(40), oldest = 'a'.repeat(40)
  viewState.gitGraphAscending = true
  gitState.statuses = { '/repo': {
    isRepo: true, branch: 'main', head, ahead: 0, behind: 0,
    staged: [], changes: [{ path: 'src/changed.ts', status: 'M' }], untracked: [], conflicts: [],
    operation: null, pendingMessage: '', error: null,
  } }
  api.gitGraphPage.mockResolvedValue({
    commits: [{ sha: oldest, parents: [], subject: 'Oldest page tip', author: 'User', email: '', time: 1 }],
    refs: [], branches: ['main'], branch: 'main', head, snapshot: 'snapshot', offset: 0, hasMore: true, total: 500,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findByText('Oldest page tip')
  await screen.findByText('git.graph.working')
  const rows = [...container.querySelectorAll<HTMLElement>('[role="row"]')]
    .filter(row => row.querySelector('[data-git-graph-cell]'))
  expect(rows.map(row => row.hasAttribute('data-git-working-row'))).toEqual([true, false])
  expect(container.querySelector('[data-git-graph-path^="through:"]')).toBeNull()
  expect(container.querySelector('[data-git-graph-row="*"]')).toBeTruthy()
  expect(container.querySelector('[data-git-graph-path="edge:*:0"]')).toBeNull()
  expect(container.querySelector('[data-git-sha="*"]')?.getAttribute('cy')).toBe('14')
  expect(container.querySelector(`[data-git-sha="${oldest}"]`)?.getAttribute('cy')).toBe('42')
})

it('does not connect working changes to HEAD while viewing another branch', async () => {
  const head = 'b'.repeat(40), otherBranchHead = 'c'.repeat(40)
  gitGraphNavigation.set('/repo', { scope: 'branch', branch: 'feature', returnBranch: 'main', remote: true, ascending: false, tags: true, search: '', selected: '', offset: 0 })
  gitState.statuses = { '/repo': {
    isRepo: true, branch: 'main', head, ahead: 0, behind: 0,
    staged: [], changes: [{ path: 'src/changed.ts', status: 'M' }], untracked: [], conflicts: [],
    operation: null, pendingMessage: '', error: null,
  } }
  gitState.branches = { '/repo': { branches: [{ name: 'feature', kind: 'local', current: false, upstream: '', sha: otherBranchHead, time: 0, subject: '' }] } }
  api.gitGraphPage.mockResolvedValue({
    commits: [{ sha: head, parents: [], subject: 'Checked-out HEAD', author: 'User', email: '', time: 1 }],
    refs: [], branches: ['feature'], branch: 'main', head, snapshot: 'snapshot', offset: 0, hasMore: false, total: 1,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findByText('Checked-out HEAD')
  await screen.findByText('git.graph.working')
  expect(container.querySelector('[data-git-graph-path="edge:*:0"]')).toBeNull()
  expect(container.querySelector('[data-git-sha="*"]')?.getAttribute('cy')).toBe('14')
})

it('uses page lane seeds to omit a false stub at an unrelated branch tip', async () => {
  const checkedHead = 'a'.repeat(40), tip = 'b'.repeat(40)
  gitGraphNavigation.set('/repo', { scope: 'all', branch: '', returnBranch: 'main', remote: true, ascending: false, tags: true, search: '', selected: tip, targetSha: tip, offset: 0 })
  api.gitGraphPage.mockResolvedValue({
    commits: [{ sha: tip, parents: [], subject: 'Finished branch tip', author: 'User', email: '', time: 1 }],
    layoutSeed: [{ sha: 'newer-one', parents: [] }, { sha: 'newer-two', parents: [] }],
    refs: [], branches: ['main'], branch: 'main', head: checkedHead, baseline: checkedHead,
    snapshot: 'snapshot', offset: 2, hasMore: false, total: 3,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findAllByText('Finished branch tip')
  expect(api.gitGraphPage.mock.calls[0][2]).toMatchObject({ includeLayoutSeed: true })
  expect(container.querySelector('[data-git-graph-path^="incoming:"]')).toBeNull()
})

it('does not draw an extra line at an unrelated tip in oldest-first order', async () => {
  const checkedHead = 'a'.repeat(40), tip = 'b'.repeat(40), newerRoot = 'c'.repeat(40)
  viewState.gitGraphAscending = true
  api.gitGraphPage.mockResolvedValue({
    commits: [{ sha: tip, parents: [], subject: 'Oldest independent tip', author: 'User', email: '', time: 1 }],
    layoutSeed: [{ sha: newerRoot, parents: [] }],
    refs: [], branches: ['main'], branch: 'main', head: checkedHead, baseline: checkedHead,
    snapshot: 'snapshot', offset: 0, hasMore: true, total: 2,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findAllByText('Oldest independent tip')
  expect(api.gitGraphPage.mock.calls[0][2]).toMatchObject({ ascending: true, includeLayoutSeed: true })
  expect(container.querySelector(`[data-git-graph-row="${tip}"]`)).toBeTruthy()
  expect(container.querySelector('[data-git-graph-path^="incoming:"]')).toBeNull()
  expect(container.querySelector('[data-git-graph-path^="through:"]')).toBeNull()
})

it('drops an orphan seed lane at the complete oldest-first boundary', async () => {
  const checkedHead = 'a'.repeat(40), tip = 'b'.repeat(40), newer = 'c'.repeat(40), orphan = 'd'.repeat(40)
  viewState.gitGraphAscending = true
  api.gitGraphPage.mockResolvedValue({
    commits: [{ sha: tip, parents: [], subject: 'Oldest commit', author: 'User', email: '', time: 1 }],
    layoutSeed: [{ sha: newer, parents: [orphan] }],
    refs: [], branches: ['main'], branch: 'main', head: checkedHead, baseline: checkedHead,
    snapshot: 'snapshot', offset: 0, hasMore: true, total: 2,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findAllByText('Oldest commit')
  expect(container.querySelector(`[data-git-graph-row="${tip}"]`)).toBeTruthy()
  expect(container.querySelector('[data-git-graph-path^="through:"]')).toBeNull()
  expect(container.querySelector('[data-git-graph-path^="incoming:"]')).toBeNull()
})

it('uses compact server lanes instead of a generic stub when the history seed is large', async () => {
  const checkedHead = 'a'.repeat(40), tip = 'b'.repeat(40)
  viewState.gitGraphAscending = true
  api.gitGraphPage.mockResolvedValue({
    commits: [{ sha: tip, parents: [], subject: 'Oldest independent tip', author: 'User', email: '', time: 1 }],
    layoutLanes: [],
    refs: [], branches: ['main'], branch: 'main', head: checkedHead, baseline: checkedHead,
    snapshot: 'snapshot', offset: 0, hasMore: true, total: 20_001,
  })
  const { container } = render(<GitGraphView root="/repo" />)

  await screen.findAllByText('Oldest independent tip')
  expect(container.querySelector('[data-git-graph-path^="incoming:"]')).toBeNull()
  expect(container.querySelector('[data-git-graph-path^="through:"]')).toBeNull()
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
  const rows = await screen.findAllByRole('row')

  api.gitGraphDetail.mockClear()
  api.gitGraphFiles.mockClear()
  api.gitGraphDiff.mockClear()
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
  await screen.findByText('Current HEAD')
  const search = screen.getByRole('textbox', { name: 'git.graph.search' }) as HTMLInputElement
  fireEvent.change(search, { target: { value: 'needle' } })
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: 'needle' }))

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.clearSearch' }))
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: '', locate: head }))
  expect(await screen.findByText('Current HEAD')).toBeTruthy()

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
  const currentBadge = screen.getByText('main').closest('span.inline-flex') as HTMLSpanElement
  expect(currentBadge.style.backgroundColor).toBe('var(--git-ref-color)')
  expect(currentBadge.style.borderColor).toBe('var(--git-ref-color)')
  expect(ahead.className).toContain('bg-success')
  expect(ahead.className).toContain('border-fg/25')
  expect((ahead as HTMLSpanElement).style.color).toBeTruthy()
  expect(screen.getByText('↓23').className).toContain('bg-warning')
  expect(screen.getByText('↓23').className).toContain('border-fg/25')
  expect((screen.getByText('↓23') as HTMLSpanElement).style.color).toBeTruthy()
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
  const target = await screen.findByText('First loaded commit')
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
  expect(screen.getByText('↑3').className).toContain('bg-success')
  expect(screen.getByText('↓2').className).toContain('bg-warning')
  expect((screen.getByText('↑3') as HTMLElement).style.color).toBeTruthy()
  expect((screen.getByText('↓2') as HTMLElement).style.color).toBeTruthy()
})

it('toggles tag decorations without reloading history and keeps column adjustments for reopening', async () => {
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  const count = api.gitGraphPage.mock.calls.length
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.graph.tags' }))
  expect(patch).toHaveBeenCalledWith({ gitGraphTags: false, gitGraphTagMode: 'none' })
  expect(api.gitGraphPage.mock.calls.length).toBe(count)
  const handle = screen.getAllByRole('separator')[1]
  fireEvent.pointerDown(handle)
  expect(document.activeElement).toBe(handle)
  fireEvent.keyDown(handle, { key: 'ArrowRight' })
  view.unmount()
  expect(gitGraphNavigation.get('/repo')).toMatchObject({ tags: false, columns: expect.any(Array) })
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
  await screen.findByText('Target commit')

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
  await screen.findByText('Other branch target')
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
  await screen.findByText('Detached')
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

it('adjusts file/detail height and retains it for the project view', async () => {
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  const divider = screen.getByRole('separator', { name: 'git.graph.resizeFileDetails' })
  expect(divider.getAttribute('aria-valuenow')).toBe('40')
  fireEvent.pointerDown(divider)
  expect(document.activeElement).toBe(divider)
  fireEvent.keyDown(divider, { key: 'ArrowDown' })
  expect(divider.getAttribute('aria-valuenow')).toBe('43')
  view.unmount()
  expect(gitGraphNavigation.get('/repo')?.filesHeight).toBeCloseTo(0.43)
})

it('offers separate full-message and full-ID copies and keeps merge and branch actions', async () => {
  const sha = 'a'.repeat(40)
  api.gitGraphPage.mockResolvedValue({ commits: [{ sha, parents: [], subject: 'Commit', author: 'User', email: '', time: 0 }], refs: [], branches: ['main'], branch: 'main', head: sha, snapshot: 'snapshot', offset: 0, hasMore: false, total: null })
  render(<GitGraphView root="/repo" />)
  const row = (await screen.findByText('Commit')).closest('[role="row"]')!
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

it('opens the Commit sidebar without collapsing navigation and keeps only four shared column boundaries', async () => {
  const view = render(<GitGraphView root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.commitLabel' }))
  expect(viewState.activityView).toBe('git')
  expect(viewState.sidebarVisible).toBe(true)
  view.rerender(<GitGraphView root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.commitLabel' }))
  expect(viewState.activityView).toBe('git')
  expect(viewState.sidebarVisible).toBe(true)
  expect(screen.getAllByRole('separator').filter(node => node.getAttribute('aria-orientation') === 'vertical')).toHaveLength(4)
})
it('copies full SHA and the eight-character Commit Id separately', async () => {
  const sha = 'a'.repeat(40)
  api.gitGraphPage.mockResolvedValue({ commits: [{ sha, parents: [], subject: 'Commit', author: 'User', email: '', time: 0 }], refs: [], branches: ['main'], branch: 'main', head: sha, snapshot: 'snapshot', offset: 0, hasMore: false, total: null })
  render(<GitGraphView root="/repo" />)
  const row = (await screen.findByText('Commit')).closest('[role="row"]')!
  fireEvent.contextMenu(row)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.copySha' }))
  expect(copy).toHaveBeenLastCalledWith(sha, 'git.graph.copySha')
  fireEvent.contextMenu(row)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.copyCommitId' }))
  expect(copy).toHaveBeenLastCalledWith(sha.slice(0, 8), 'git.graph.copyCommitId')
})
