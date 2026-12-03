// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api, t, viewState, patch, copy, gitState } = vi.hoisted(() => ({ gitState: { busy: null as string | null, statuses: {} as Record<string, unknown>, revisions: {} as Record<string, number> }, api: { gitGraphPage: vi.fn(), gitCancelRead: vi.fn(), gitGraphDetail: vi.fn(), gitGraphFiles: vi.fn(), gitGraphDiff: vi.fn(), gitDiffFull: vi.fn(), gitRebaseMessage: vi.fn() }, t: (key: string) => key, viewState: { sidebarVisible: true, activityView: 'explorer', activeRootId: '/repo', gitGraphScope: 'all', gitGraphAscending: false, gitGraphRemote: true, gitGraphTags: true }, patch: vi.fn(), copy: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api, errorCode: () => '', errorText: String }))
vi.mock('../i18n', () => ({ useT: () => t, currentLocale: () => 'en' }))
vi.mock('../store/settings', () => ({ useSettings: Object.assign((select: (state: unknown) => unknown) => select(viewState), { getState: () => ({ ...viewState, patch }) }) }))
vi.mock('../store/git', () => ({ useGit: (select: (state: unknown) => unknown) => select(gitState) }))
vi.mock('../store/tabs', () => ({ useTabs: (select: (state: unknown) => unknown) => select({ diffEpoch: {} }) }))
vi.mock('../store/workspace', () => ({ useWorkspace: Object.assign((select: (state: unknown) => unknown) => select({ ...viewState, roots: [{ id: '/repo', isGitRepo: true }] }), { getState: () => ({ ...viewState, roots: [{ id: '/repo', isGitRepo: true }], setActiveRoot: (id: string) => { viewState.activeRootId = id } }) }) }))
vi.mock('../lib/memory', () => ({ onMemoryReclaim: () => () => {} }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('../lib/clipboard', () => ({ copyText: copy }))
vi.mock('../lib/gitgt', () => ({ openGitGT: vi.fn() }))
vi.mock('../store/ui', () => ({ useUi: Object.assign((select: (state: unknown) => unknown) => select(viewState), { getState: () => ({ ...viewState, setActivityView: (view: string) => { viewState.activityView = view } }) }) }))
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
import { gitGraphNavigation } from '../lib/gitGraphState'
beforeEach(() => {
  vi.clearAllMocks(); vi.spyOn(document, 'hasFocus').mockReturnValue(true); gitGraphNavigation.clear(); Object.assign(viewState, { sidebarVisible: true, activityView: 'explorer', activeRootId: '/repo', gitGraphScope: 'all', gitGraphAscending: false, gitGraphRemote: true, gitGraphTags: true }); patch.mockImplementation((values: Partial<typeof viewState>) => { Object.assign(viewState, values) })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  api.gitGraphPage.mockResolvedValue({ commits: [], refs: [], branches: ['dev', 'main'], branch: 'main', head: '', snapshot: 'snapshot', offset: 0, hasMore: false, total: null })
  api.gitCancelRead.mockResolvedValue(undefined)
  api.gitGraphDetail.mockResolvedValue({ sha: 'a'.repeat(40), parents: [], subject: 'Commit', author: 'User', email: '', time: 0, body: '', authorTime: 0 })
  api.gitGraphFiles.mockResolvedValue({ files: [], hasMore: false })
  api.gitGraphDiff.mockResolvedValue({ patch: '', binary: false })
  api.gitDiffFull.mockResolvedValue({ patch: '', binary: false, truncated: false })
  api.gitRebaseMessage.mockResolvedValue('Commit\n\nFull body')
  gitState.busy = null
  gitState.statuses = {}
  gitState.revisions = {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('lists local branches and queries only the chosen full local ref scope', async () => {
  render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: 'dev' }))
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ scope: 'branch', branch: 'dev', remote: true }))
  expect(screen.queryByRole('menu')).toBeNull()
})
it('reloads history when the repository revision advances', async () => {
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(1))
  gitState.revisions = { '/repo': 1 }
  view.rerender(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalledTimes(2))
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
  const id = api.gitGraphPage.mock.calls[0][1]
  view.unmount()
  expect(api.gitCancelRead).toHaveBeenCalledWith(id)
})

it('clears the graph search and keeps focus in the input', async () => {
  render(<GitGraphView root="/repo" />)
  const search = screen.getByRole('textbox', { name: 'git.graph.search' }) as HTMLInputElement
  fireEvent.change(search, { target: { value: 'fix parser' } })
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: 'fix parser' }))

  fireEvent.click(screen.getByRole('button', { name: 'git.graph.clearSearch' }))
  expect(search.value).toBe('')
  expect(document.activeElement).toBe(search)
  await waitFor(() => expect(api.gitGraphPage.mock.calls.at(-1)?.[2]).toMatchObject({ search: '' }))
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
  const rows = await screen.findAllByRole('row')
  expect(screen.getByText('↑12').className).toContain('text-accent-fg')
  expect(screen.getByText('↓23').className).toContain('text-accent-fg')
  const scroller = rows[0].closest('.overflow-auto') as HTMLDivElement
  scroller.scrollTo = ((options?: ScrollToOptions) => { scroller.scrollTop = options?.top ?? 0 }) as typeof scroller.scrollTo
  scroller.scrollTop = 84
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.locateBranch' }))
  expect(scroller.scrollTop).toBe(28)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.backToTop' }))
  expect(scroller.scrollTop).toBe(0)
})

it('toggles tag decorations without reloading history and keeps column adjustments for reopening', async () => {
  const view = render(<GitGraphView root="/repo" />)
  await waitFor(() => expect(api.gitGraphPage).toHaveBeenCalled())
  const count = api.gitGraphPage.mock.calls.length
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.graph.tags' }))
  expect(patch).toHaveBeenCalledWith({ gitGraphTags: false })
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
  expect(patch).toHaveBeenCalledWith({ gitGraphRemote: false })
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.date' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.graph.oldest' }))
  expect(patch).toHaveBeenCalledWith({ gitGraphAscending: true })
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.graph' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.graph.current' }))
  expect(patch).toHaveBeenCalledWith({ gitGraphScope: 'current' })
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
  const row = await screen.findByRole('row')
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

it('toggles the Commit sidebar and keeps only four shared column boundaries', async () => {
  const view = render(<GitGraphView root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.commitLabel' }))
  expect(patch).toHaveBeenLastCalledWith({ sidebarVisible: true })
  expect(viewState.activityView).toBe('git')
  view.rerender(<GitGraphView root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.commitLabel' }))
  expect(patch).toHaveBeenLastCalledWith({ sidebarVisible: false })
  expect(screen.getAllByRole('separator').filter(node => node.getAttribute('aria-orientation') === 'vertical')).toHaveLength(4)
})
it('copies full SHA and the eight-character Commit Id separately', async () => {
  const sha = 'a'.repeat(40)
  api.gitGraphPage.mockResolvedValue({ commits: [{ sha, parents: [], subject: 'Commit', author: 'User', email: '', time: 0 }], refs: [], branches: ['main'], branch: 'main', head: sha, snapshot: 'snapshot', offset: 0, hasMore: false, total: null })
  render(<GitGraphView root="/repo" />)
  const row = await screen.findByRole('row')
  fireEvent.contextMenu(row)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.copySha' }))
  expect(copy).toHaveBeenLastCalledWith(sha, 'git.graph.copySha')
  fireEvent.contextMenu(row)
  fireEvent.click(screen.getByRole('button', { name: 'git.graph.copyCommitId' }))
  expect(copy).toHaveBeenLastCalledWith(sha.slice(0, 8), 'git.graph.copyCommitId')
})
