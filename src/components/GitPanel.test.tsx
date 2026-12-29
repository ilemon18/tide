// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentTurnChanges, DirEntryInfo, DirPage, GitIdentity, GitStatus, GitIdentityInfo } from '../lib/ipc'
import type { TurnFilter } from '../lib/agentTurnChanges'

const { git, workspace, settings, tabs, actions, drag, ui, source, reviewPaths } = vi.hoisted(() => ({
  source: { root: '/repo', status: 'idle', messages: [] as { id: string; role: string; changes: AgentTurnChanges }[] },
  reviewPaths: vi.fn(),
  git: {
    revisions: {} as Record<string, number>, turnFilter: null as TurnFilter | null, setTurnFilter: vi.fn(),
    statuses: {} as Record<string, GitStatus>, busy: null as string | null,
    pullSummaries: {}, indexPending: {},
    commitSuggestions: {} as Record<string, { chatId: string; messageId: string; fingerprint: string }>,
    setCommitSuggestion: vi.fn(),
    identities: {} as Record<string, GitIdentityInfo>, temporaryIdentity: null as GitIdentity | null,
    temporaryIdentityRoot: null as string | null,
    preferences: {} as Record<string, unknown>, projectPreferences: {} as Record<string, unknown>,
    loadIdentity: vi.fn(), loadPreferences: vi.fn(), loadProjectPreferences: vi.fn(), setTemporaryIdentity: vi.fn(),
    sync: vi.fn(), pull: vi.fn(), push: vi.fn(), fetch: vi.fn(), clearStash: vi.fn(), commit: vi.fn(),
    removeFiles: vi.fn(), ignoreFiles: vi.fn(), discardFiles: vi.fn(),
    loading: {} as Record<string, boolean>, refresh: vi.fn(), stage: vi.fn(), unstage: vi.fn(), discard: vi.fn(), resetConflict: vi.fn(),
    stashChanges: vi.fn(), popStash: vi.fn(), applyPreviousStash: vi.fn(), resetAll: vi.fn(),
  },
  workspace: { roots: [{ id: '/repo', name: 'Repo', isGitRepo: true }] },
  settings: { agentEnabled: true },
  tabs: { tabs: [] as { id?: string; root: string; rel: string; kind: string; dirty: boolean; staged?: boolean }[], activeId: null as string | null, openGitGraph: vi.fn(), openGitSettings: vi.fn(), openDiff: vi.fn(), openFile: vi.fn(), refreshFromDisk: vi.fn() },
  actions: { startGitTask: vi.fn(), gitStagedContext: vi.fn(), readDir: vi.fn(), renameEntryFlow: vi.fn(), deleteEntryFlow: vi.fn(), revealEntry: vi.fn(), openRemoteRepository: vi.fn(), copyText: vi.fn(), newChat: vi.fn(), gitStashCount: vi.fn(), gitStashList: vi.fn(), gitCommitHistory: vi.fn(), gitRemotes: vi.fn(), gitLastMessage: vi.fn() },
  ui: { confirm: vi.fn(), openBranchMenu: vi.fn(), toast: vi.fn(), confirmReq: null },
  drag: { finished: false, begin: vi.fn() },
}))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('../store/git', () => ({ waitForIndexQueue: async () => {}, useGit: Object.assign((select: (state: unknown) => unknown) => select(git), { getState: () => git }) }))
vi.mock('../store/workspace', () => ({ useWorkspace: (select: (state: unknown) => unknown) => select(workspace) }))
vi.mock('../store/settings', () => ({ useSettings: (select: (state: unknown) => unknown) => select(settings) }))
vi.mock('../store/tabs', () => ({ useTabs: Object.assign((select: (state: unknown) => unknown) => select(tabs), { getState: () => tabs }) }))
vi.mock('../store/blame', () => ({ useBlame: { getState: () => ({ clear: vi.fn(), scheduleFetch: vi.fn() }) } }))
vi.mock('../store/agent', () => {
  const state = { newChat: actions.newChat, startGitTask: actions.startGitTask, pages: {}, chats: { source,
    task: { root: '/repo', messages: [{ role: 'assistant', id: 'reply', readOnly: true, completion: 'completed',
      items: [{ type: 'text', text: 'fix: generated message' }] }] },
  } }
  return { useAgent: Object.assign((select: (state: unknown) => unknown) => select(state), { getState: () => state }) }
})
vi.mock('../lib/ipc', () => ({ errorText: String, api: { gitTurnReviewPaths: reviewPaths, gitStagedContext: actions.gitStagedContext, readDir: actions.readDir, gitStashCount: actions.gitStashCount, gitStashList: actions.gitStashList, gitCommitHistory: actions.gitCommitHistory, gitGraphDetail: vi.fn().mockResolvedValue({ parents: ['base'] }), gitGraphFiles: vi.fn().mockResolvedValue({ files: [], hasMore: false }), gitCancelRead: vi.fn().mockResolvedValue(undefined), gitRemotes: actions.gitRemotes, gitLastMessage: actions.gitLastMessage }, errorCode: (error: { code?: string }) => error.code ?? null }))
vi.mock('../lib/actions', () => ({ renameEntryFlow: actions.renameEntryFlow, deleteEntryFlow: actions.deleteEntryFlow, revealEntry: actions.revealEntry, createBranch: vi.fn(), openRemoteRepository: actions.openRemoteRepository }))
vi.mock('../lib/clipboard', () => ({ copyText: actions.copyText }))
vi.mock('../lib/fileDragState', () => ({ beginFilePointerDrag: drag.begin, wasFileDragJustFinished: () => drag.finished }))
vi.mock('../lib/memoryBudget', async () => { const actual = await vi.importActual<typeof import('../lib/memoryBudget')>('../lib/memoryBudget'); return { ...actual, budget: { ...actual.budget, gitPollInterval: () => 10000 } } })
vi.mock('../i18n', () => ({ useT: () => (key: string) => key, GIT_LOCALES: ['en'], GIT_LOCALE_LABELS: { en: 'English' } }))
vi.mock('./GitGraphFiles', () => ({ GitGraphFiles: () => null }))
vi.mock('./GitPatchPreview', () => ({ GitPatchPreview: () => null }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))
import { GitPanel } from './GitPanel'
import { useGitCommitDraft } from '../store/gitCommitDraft'

const entry = (path = 'src/a.ts', extra: Partial<DirEntryInfo> = {}): DirEntryInfo => ({
  path, name: path.split('/').at(-1)!, isDir: false, isSymlink: false, ignored: false, size: 0, mtime: 0, ...extra,
})
beforeEach(() => {
  vi.clearAllMocks()
  useGitCommitDraft.setState({}, true)
  git.turnFilter = null
  git.revisions = {}
  git.setTurnFilter.mockImplementation((target: TurnFilter | null) => { git.turnFilter = target })
  source.messages = []
  source.status = 'idle'
  tabs.tabs = []
  tabs.activeId = null
  reviewPaths.mockReset().mockResolvedValue([])
  actions.readDir.mockReset().mockResolvedValue({ entries: [entry()], hasMore: false })
  actions.gitStashCount.mockReset().mockResolvedValue(2)
  actions.gitRemotes.mockReset().mockResolvedValue([])
  git.busy = null
  git.loading = {}
  git.commitSuggestions = {}
  actions.gitStagedContext.mockResolvedValue({ patch: 'staged', subjects: [], fingerprint: 'same', truncated: false })
  actions.startGitTask.mockResolvedValue('task')
  git.identities = {}
  git.temporaryIdentity = null
  git.temporaryIdentityRoot = null
  git.preferences = {}
  git.projectPreferences = {}
  git.loadPreferences.mockResolvedValue(undefined)
  git.loadProjectPreferences.mockResolvedValue(undefined)
  actions.gitCommitHistory.mockResolvedValue({ messages: ['saved message'], limit: 5 })
  git.commit.mockResolvedValue(true)
  git.stashChanges.mockResolvedValue(true)
  git.popStash.mockResolvedValue(true)
  git.applyPreviousStash.mockResolvedValue(true)
  git.clearStash.mockResolvedValue(true)
  actions.gitStashList.mockResolvedValue({ entries: [{ selector: 'stash@{0}', sha: 'abc', time: 0, message: 'latest' }], hasMore: false })
  git.statuses = { '/repo': {
    isRepo: true, branch: 'main', head: 'abc', ahead: 0, behind: 0,
    changes: [{ path: 'src/a.ts', status: 'M' }], staged: [], untracked: [], conflicts: [],
    operation: null, pendingMessage: '', error: null,
  } }
  settings.agentEnabled = true
  drag.finished = false
  workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: true }]
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

async function openMenu(path = 'src/a.ts') {
  fireEvent.contextMenu(screen.getByTitle(path), { clientX: 50, clientY: 100 })
  await waitFor(() => expect(actions.readDir).toHaveBeenCalled())
  await act(async () => {})
}
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement

function selectTurn(patch: Partial<AgentTurnChanges> = {}) {
  git.turnFilter = { root: '/repo', chatId: 'source', messageId: 'reply' }
  git.statuses['/repo'].stagedFingerprint = 'index'
  const changes: AgentTurnChanges = {
    snapshot: { worktree: 'before', afterWorktree: 'after' },
    files: [{ path: 'src/a.ts', status: 'M', additions: 1, deletions: 1, binary: false }],
    additions: 1, deletions: 1, truncated: false, ...patch,
  }
  source.messages = [{ id: 'reply', role: 'assistant', changes }]
  return changes
}

it('does not report a clean workspace when the turn filter hides changes', () => {
  selectTurn()
  git.statuses['/repo'].changes = [{ path: 'outside.ts', status: 'M' }]
  render(<GitPanel />)
  expect(screen.queryByTitle('outside.ts')).toBeNull()
  expect(screen.queryByRole('status', { name: 'git.pullSummary.noFiles' })).toBeNull()
  expect(screen.getByRole('status', { name: 'git.turn.empty' })).toBeTruthy()
})

function filterChanges(value: string) {
  fireEvent.click(button('git.filterFiles'))
  const input = screen.getByRole('textbox', { name: 'git.filterFiles' })
  fireEvent.change(input, { target: { value } })
  return input
}

it('filters both rename paths and limits bulk staging without hiding conflicts or opening a diff during IME', () => {
  const status = git.statuses['/repo']
  status.staged = [{ path: 'dst/moved.ts', oldPath: 'src/old.ts', status: 'R' }, { path: 'docs/b.md', status: 'A' }]
  status.untracked = [{ path: 'src/new.ts', status: '?' }, { path: 'docs/a.md', status: '?' }]
  status.conflicts = [{ path: 'docs/conflict.md', status: 'UU' }]
  render(<GitPanel />)
  const input = filterChanges('SRC\\')
  expect(screen.getByTitle('docs/conflict.md')).toBeTruthy()
  expect(screen.queryByTitle('docs/a.md')).toBeNull()
  expect(screen.getByText('moved.ts')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'git.discardAllChanges' })).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.turn.stage' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.turn.unstage' }))
  expect(git.stage).toHaveBeenCalledExactlyOnceWith('/repo', ['src/a.ts', 'src/new.ts'])
  expect(git.unstage).toHaveBeenCalledExactlyOnceWith('/repo', ['dst/moved.ts'])
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(tabs.openDiff).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(tabs.openDiff).toHaveBeenCalledExactlyOnceWith('/repo', 'dst/moved.ts', true)
  fireEvent.change(input, { target: { value: 'dst/' } })
  expect(screen.getByText('moved.ts')).toBeTruthy()
  fireEvent.click(button('git.graph.clearSearch'))
  expect(document.activeElement).toBe(input)
  expect(screen.getByTitle('docs/a.md')).toBeTruthy()
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(document.activeElement).toBe(button('git.filterFiles'))
})

it('protects the full index in a path search, including hidden-only and mixed selections', async () => {
  const status = git.statuses['/repo']
  status.staged = [{ path: 'src/b.ts', status: 'M' }, { path: 'docs/a.md', status: 'M' }]
  status.stagedFingerprint = 'index'
  render(<GitPanel />)
  const input = filterChanges('absent')
  const box = screen.getByPlaceholderText('git.commitPlaceholder')
  fireEvent.change(box, { target: { value: 'message' } })
  expect(screen.getByRole('status', { name: 'git.noMatchingFiles' })).toBeTruthy()
  expect(button('git.commit').disabled).toBe(true)
  fireEvent.change(input, { target: { value: 'src/' } })
  expect(screen.getByText('git.turn.outside')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'git.assist.review' })).toBeNull()
  ui.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
  expect(ui.confirm).toHaveBeenCalledWith(expect.objectContaining({
    confirmOnEnter: false, message: expect.stringContaining('docs/a.md'),
  }))
  expect(git.commit).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(button('git.commit')) })
  expect(git.commit).toHaveBeenCalledExactlyOnceWith('/repo', 'message', { amend: false, skipHooks: false, expectedStaged: 'index' })
  expect(screen.getByTitle('docs/a.md')).toBeTruthy()
})

it('filters both Git lists without replacing the commit draft or staging hidden files', () => {
  const status = git.statuses['/repo']
  status.changes.push({ path: 'src/b.ts', status: 'M' })
  status.staged = [{ path: 'other.ts', status: 'A' }]
  status.untracked = [{ path: 'new.ts', status: '?' }]
  const { rerender } = render(<GitPanel />)
  const box = screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement
  fireEvent.change(box, { target: { value: 'draft' } })
  const turn = selectTurn()
  turn.files.push({ ...turn.files[0], path: 'src/b.ts' }, { ...turn.files[0], path: 'new.ts', status: 'A' })
  turn.revertedPaths = ['src/b.ts']
  rerender(<GitPanel />)
  expect(screen.queryByTitle('src/b.ts')).toBeNull()
  expect(screen.queryByTitle('other.ts')).toBeNull()
  expect(screen.getByText('git.turn.outside')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'git.discardAllChanges' })).toBeNull()
  fireEvent.click(button('git.commitOptions'))
  expect(screen.queryByRole('button', { name: 'git.assist.generate' })).toBeNull()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(button('git.commit').disabled).toBe(true)
  expect(git.stage).not.toHaveBeenCalled()
  expect(git.commit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByTitle('src/a.ts'), { detail: 1 })
  expect(tabs.openDiff).toHaveBeenCalledWith('/repo', 'src/a.ts', false)
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.turn.stage' }))
  expect(git.stage).toHaveBeenCalledExactlyOnceWith('/repo', ['src/a.ts', 'new.ts'])
  fireEvent.click(button('git.turn.showAll'))
  rerender(<GitPanel />)
  expect(screen.getByTitle('other.ts')).toBeTruthy()
  expect(screen.getByTitle('src/b.ts')).toBeTruthy()
  expect(screen.getByPlaceholderText('git.commitPlaceholder')).toBe(box)
  expect(box.value).toBe('draft')
})

// The selector mocks have no store subscriptions. Give memoized RepoSection
// fresh props so it reads changes without remounting or losing the commit draft.
function refreshRepo(rerender: (element: React.ReactElement) => void) {
  workspace.roots = workspace.roots.map(root => ({ ...root }))
  rerender(<GitPanel />)
}

it('shows partial staging and unsaved edits without changing snapshot review marks', () => {
  const turn = selectTurn({ reviewedPaths: ['src/a.ts'] })
  git.statuses['/repo'].staged = [{ path: 'src/a.ts', status: 'M' }, { path: 'extra.ts', status: 'A' }]
  tabs.activeId = 'staged'
  tabs.tabs = [{ id: 'staged', root: '/repo', rel: 'src/a.ts', kind: 'diff', staged: true, dirty: false }]
  const { rerender } = render(<GitPanel />)
  expect(screen.getAllByLabelText('git.turn.reviewFile')).toHaveLength(2)
  expect(screen.getAllByRole('option', { current: true })).toEqual([
    within(screen.getByRole('listbox', { name: 'git.section.staged' })).getByTitle('src/a.ts'),
  ])
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.turn.unstage' }))
  expect(git.unstage).toHaveBeenCalledExactlyOnceWith('/repo', ['src/a.ts'])
  git.statuses['/repo'] = { ...git.statuses['/repo'], changes: [] }
  tabs.tabs = [{ root: '/repo', rel: 'src/a.ts', kind: 'file', dirty: true }]
  refreshRepo(rerender)
  expect(screen.getAllByLabelText('git.turn.reviewFile')).toHaveLength(1)
  expect(turn.reviewedPaths).toEqual(['src/a.ts'])
  fireEvent.click(screen.getByTitle('src/a.ts'), { detail: 1 })
  expect(tabs.openDiff).toHaveBeenCalledWith('/repo', 'src/a.ts', true)
})

it('refreshes a dirty path on revision changes and ignores old snapshot reads', async () => {
  const turn = selectTurn()
  let finish!: (paths: string[]) => void
  reviewPaths.mockReturnValueOnce(new Promise<string[]>(resolve => { finish = resolve }))
  const { rerender } = render(<GitPanel />)
  await waitFor(() => expect(reviewPaths).toHaveBeenCalledWith('/repo', turn.snapshot, turn.files, true))
  git.revisions['/repo'] = 1
  refreshRepo(rerender)
  await act(async () => finish(['src/a.ts']))
  await waitFor(() => expect(reviewPaths).toHaveBeenCalledTimes(2))
  expect(screen.queryByText('git.turn.reviewCount')).toBeNull()
  reviewPaths.mockResolvedValueOnce(['src/a.ts'])
  git.revisions['/repo'] = 2
  refreshRepo(rerender)
  expect(await screen.findByText('git.turn.reviewCount')).toBeTruthy()
  expect(screen.getByLabelText('git.turn.reviewFile')).toBeTruthy()
  source.status = 'running'
  refreshRepo(rerender)
  expect(screen.queryByText('git.turn.files')).toBeNull()
  expect(git.setTurnFilter).toHaveBeenCalledWith(null)
})

it('explains missing snapshots and truncated lists, and preserves conflicts when the turn is clean', () => {
  selectTurn({ stale: true, truncated: true })
  const { rerender } = render(<GitPanel />)
  expect(screen.getByText('git.turn.unavailable')).toBeTruthy()
  expect(screen.getByText('git.turn.truncated')).toBeTruthy()
  git.statuses['/repo'] = { ...git.statuses['/repo'], changes: [], conflicts: [{ path: 'other.ts', status: 'UU' }] }
  refreshRepo(rerender)
  expect(screen.queryByRole('status', { name: 'git.turn.empty' })).toBeNull()
  expect(screen.getByTitle('other.ts')).toBeTruthy()
  expect(reviewPaths).not.toHaveBeenCalled()
})

it('confirms hidden staged files for shortcut and button commits and rejects an intervening restage', async () => {
  selectTurn()
  const status = git.statuses['/repo']
  status.changes = []
  status.staged = [{ path: 'src/a.ts', status: 'M' }, { path: 'other.ts', status: 'M' }]
  status.stagedOutsideRoot = 1
  const { rerender } = render(<GitPanel />)
  const box = screen.getByPlaceholderText('git.commitPlaceholder')
  fireEvent.change(box, { target: { value: 'draft' } })
  ui.confirm.mockResolvedValueOnce(false)
  await act(async () => { fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true }) })
  expect(ui.confirm).toHaveBeenCalledWith(expect.objectContaining({
    title: 'git.turn.confirm', confirmOnEnter: false, message: expect.stringContaining('other.ts\ngit.turn.outsideRoot'),
  }))
  expect(git.commit).not.toHaveBeenCalled()
  ui.confirm.mockImplementationOnce(async () => {
    git.statuses['/repo'] = { ...status, stagedFingerprint: 'new' }
    return true
  })
  await act(async () => { fireEvent.click(button('git.commit')) })
  expect(git.commit).not.toHaveBeenCalled()
  expect(ui.toast).toHaveBeenCalledWith('error.git.stagedChanged', 'info')
  refreshRepo(rerender)
  ui.confirm.mockResolvedValueOnce(true)
  await act(async () => { fireEvent.click(button('git.commit')) })
  expect(git.commit).toHaveBeenCalledExactlyOnceWith('/repo', 'draft', { amend: false, skipHooks: false, expectedStaged: 'new' })
  expect(git.setTurnFilter).toHaveBeenCalledWith(null)
})

it('keeps a failed commit draft and filter when only turn files are staged', async () => {
  selectTurn()
  git.statuses['/repo'].changes = []
  git.statuses['/repo'].staged = [{ path: 'src/a.ts', status: 'M' }]
  git.commit.mockResolvedValueOnce(false)
  reviewPaths.mockRejectedValueOnce(new Error('snapshot unavailable'))
  render(<GitPanel />)
  expect(await screen.findByText('git.turn.unavailable')).toBeTruthy()
  const box = screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement
  fireEvent.change(box, { target: { value: 'draft' } })
  await act(async () => { fireEvent.click(button('git.commit')) })
  expect(ui.confirm).not.toHaveBeenCalled()
  expect(git.commit).toHaveBeenCalledExactlyOnceWith('/repo', 'draft', { amend: false, skipHooks: false, expectedStaged: 'index' })
  expect(git.setTurnFilter).not.toHaveBeenCalled()
  expect(box.value).toBe('draft')
})

it('does not reuse a turn from another project even with the same file names', () => {
  selectTurn()
  git.turnFilter = { root: '/other', chatId: 'source', messageId: 'reply' }
  render(<GitPanel />)
  expect(git.setTurnFilter).toHaveBeenCalledWith(null)
  expect(screen.queryByText('git.turn.files')).toBeNull()
  expect(screen.getByTitle('src/a.ts')).toBeTruthy()
  expect(reviewPaths).not.toHaveBeenCalled()
})

it('opens one diff on the first click and the file menu on double-click', async () => {
  render(<GitPanel />)
  const row = screen.getByTitle('src/a.ts')
  fireEvent.click(row, { detail: 1 })
  fireEvent.click(row, { detail: 2 })
  fireEvent.doubleClick(row, { clientX: 50, clientY: 100 })
  expect(tabs.openDiff).toHaveBeenCalledExactlyOnceWith('/repo', 'src/a.ts', false)
  await screen.findByRole('button', { name: 'explorer.rename' })
  expect(button('git.stage')).toBeTruthy()
  expect(button('explorer.copyRelativePath')).toBeTruthy()
})

it('offers worktree and tree actions and reuses the existing rename flow', async () => {
  render(<GitPanel />)
  await openMenu()
  expect(button('diff.openFile')).toBeTruthy()
  expect(button(/commands\.agent\.ask/)).toBeTruthy()
  fireEvent.click(button('explorer.rename'))
  expect(actions.renameEntryFlow).toHaveBeenCalledWith('/repo', 'src/a.ts')
  expect(tabs.openDiff).not.toHaveBeenCalled()
})

it.each([
  ['diff.openFile', 'openFile'],
  ['explorer.revealInFolder', 'revealEntry'], ['explorer.copyRelativePath', 'copyText'],
  ['commands.agent.ask', 'newChat'],
] as const)('runs %s on the menu target', async (label, action) => {
  render(<GitPanel />)
  await openMenu()
  fireEvent.click(action === 'newChat' ? button(/commands\.agent\.ask/) : button(label))
  const fn = action === 'openFile' ? tabs.openFile : actions[action]
  if (action === 'newChat') expect(fn).toHaveBeenCalledWith('/repo', [{ rel: 'src/a.ts', isDir: false }])
  else if (action === 'copyText') expect(fn).toHaveBeenCalledWith('src/a.ts', label)
  else expect(fn).toHaveBeenCalledWith('/repo', 'src/a.ts')
})

it('shows staged actions and opens the staged diff from its menu', async () => {
  git.statuses['/repo'].staged = git.statuses['/repo'].changes
  git.statuses['/repo'].changes = []
  render(<GitPanel />)
  await openMenu()
  expect(button('git.unstage')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'git.stage' })).toBeNull()
  fireEvent.click(button('git.openChanges'))
  expect(tabs.openDiff).toHaveBeenCalledWith('/repo', 'src/a.ts', true)
})

it('retains path and Git actions for a deleted file without disk actions', async () => {
  git.statuses['/repo'].changes[0].status = 'D'
  actions.readDir.mockResolvedValue({ entries: [], hasMore: false })
  render(<GitPanel />)
  await openMenu()
  expect(button('git.stage').disabled).toBe(false)
  expect(button('git.discardChanges')).toBeTruthy()
  expect(button('explorer.copyName')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'diff.openFile' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'explorer.rename' })).toBeNull()
  expect(screen.queryByRole('button', { name: /commands\.agent\.ask/ })).toBeNull()
})

it('uses worktree metadata even when a staged deletion has a replacement file', async () => {
  git.statuses['/repo'].staged = [{ path: 'src/a.ts', status: 'D' }]
  git.statuses['/repo'].changes = []
  render(<GitPanel />)
  await openMenu()
  expect(button('diff.openFile')).toBeTruthy()
  expect(button('explorer.rename')).toBeTruthy()
})

it('offers Apply previous stash and Reset All in the more-actions menu', async () => {
  const { container } = render(<GitPanel />)
  fireEvent.click(container.querySelector('[data-tip="git.moreActions"]') as HTMLElement)
  await waitFor(() => expect(actions.gitStashCount).toHaveBeenCalledWith('/repo'))
  fireEvent.click(await screen.findByRole('button', { name: 'git.stash.applyPrevious' }))
  expect(git.applyPreviousStash).toHaveBeenCalledWith('/repo')

  fireEvent.click(container.querySelector('[data-tip="git.moreActions"]') as HTMLElement)
  fireEvent.click(await screen.findByRole('button', { name: 'git.resetAll' }))
  expect(git.resetAll).toHaveBeenCalledWith('/repo')
})

it('offers a refresh after an initial status read ends without a snapshot', () => {
  git.statuses = {}
  git.loading['/repo'] = false
  render(<GitPanel />)
  expect(screen.queryByText('git.loading')).toBeNull()
  fireEvent.click(button('common.retry'))
  expect(git.refresh).toHaveBeenCalledWith('/repo', true)
})

it('keeps Apply previous stash available but disables Reset All without tracked changes', async () => {
  git.statuses['/repo'].changes = []
  const { container, rerender } = render(<GitPanel />)
  const empty = screen.getByRole('status', { name: 'git.pullSummary.noFiles' })
  git.loading['/repo'] = true
  rerender(<GitPanel />)
  expect(screen.getByRole('status', { name: 'git.pullSummary.noFiles' })).toBe(empty)
  fireEvent.click(container.querySelector('[data-tip="git.moreActions"]') as HTMLElement)
  await screen.findByRole('button', { name: 'git.resetAll' })
  expect(button('git.stash.applyPrevious').disabled).toBe(false)
  expect(button('git.resetAll').disabled).toBe(true)
})

it('offers commit identity, remote repository and Git settings in the more-actions menu', async () => {
  git.identities = {
    '/repo': {
      global: { name: 'Global', email: 'global@example.invalid' },
      effective: { name: 'ilemon18', email: 'ilemon18@example.invalid' },
      useGlobal: false,
    },
  }
  const { container } = render(<GitPanel />)
  const openMore = () => fireEvent.click(container.querySelector('[data-tip="git.moreActions"]') as HTMLElement)

  openMore()
  const identity = await screen.findByRole('button', { name: /^git\.commitIdentity/ })
  expect(identity.textContent).toContain('ilemon18')
  expect(identity.textContent).not.toContain('ilemon18@example.invalid')
  fireEvent.click(identity)
  expect(await screen.findByRole('dialog', { name: 'git.commitIdentity' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))

  openMore()
  fireEvent.click(await screen.findByRole('button', { name: 'git.viewRemote' }))
  expect(actions.openRemoteRepository).toHaveBeenCalledExactlyOnceWith('/repo')

  openMore()
  fireEvent.click(await screen.findByRole('button', { name: 'git.settings.title' }))
  expect(tabs.openGitSettings).toHaveBeenCalledExactlyOnceWith('/repo')
  expect(screen.queryByRole('dialog', { name: 'git.settings.title' })).toBeNull()
})

it('shows the temporary identity name and scope in the more-actions menu', async () => {
  git.identities = {
    '/repo': {
      global: { name: 'Global', email: 'global@example.invalid' },
      effective: { name: 'Project', email: 'project@example.invalid' },
      useGlobal: false,
    },
  }
  git.temporaryIdentity = { name: 'Temporary', email: 'temporary@example.invalid' }
  git.temporaryIdentityRoot = '/repo'
  const { container } = render(<GitPanel />)
  fireEvent.click(container.querySelector('[data-tip="git.moreActions"]') as HTMLElement)
  const identity = await screen.findByRole('button', { name: /^git\.commitIdentity/ })
  expect(identity.textContent).toContain('Temporary')
  expect(identity.textContent).toContain('git.temporaryIdentity')
  expect(identity.textContent).not.toContain('temporary@example.invalid')
})

it('disables the commit identity entry in the more-actions menu while Git is busy', async () => {
  git.busy = 'commit'
  const { container } = render(<GitPanel />)
  fireEvent.click(container.querySelector('[data-tip="git.moreActions"]') as HTMLElement)
  const identity = await screen.findByRole<HTMLButtonElement>('button', { name: /^git\.commitIdentity/ })
  expect(identity.disabled).toBe(true)
  expect(button('git.viewRemote').disabled).toBe(false)
  expect(button('git.settings.title').disabled).toBe(false)
})

it('shows conflict actions and opens the worktree on single click', async () => {
  git.statuses['/repo'].conflicts = [{ path: 'src/a.ts', status: 'UU' }]
  git.statuses['/repo'].changes = []
  render(<GitPanel />)
  fireEvent.click(screen.getByTitle('src/a.ts'))
  expect(tabs.openFile).toHaveBeenCalledWith('/repo', 'src/a.ts')
  await openMenu()
  expect(button('git.regenerateMarkers')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'git.discardChanges' })).toBeNull()
  fireEvent.click(button('git.markResolved'))
  expect(git.stage).toHaveBeenCalledWith('/repo', ['src/a.ts'])
})

it('disables mutations while Git is busy but keeps copying available', async () => {
  git.busy = 'commit'
  render(<GitPanel />)
  await openMenu()
  expect(button('git.stage').disabled).toBe(true)
  expect(button('git.discardChanges').disabled).toBe(true)
  expect(button('explorer.rename').disabled).toBe(true)
  expect(button('git.deleteFile').disabled).toBe(true)
  expect(button('explorer.copyRelativePath').disabled).toBe(false)
})

it('keeps symlink rename/delete actions but hides file opening and Agent entry points', async () => {
  actions.readDir.mockResolvedValue({ entries: [entry('src/a.ts', { isSymlink: true })], hasMore: false })
  render(<GitPanel />)
  await openMenu()
  expect(button('explorer.rename')).toBeTruthy()
  expect(button('git.deleteFile')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'diff.openFile' })).toBeNull()
  expect(screen.queryByRole('button', { name: /commands\.agent\.ask/ })).toBeNull()
})

it('does not expose file operations for an untracked directory placeholder', async () => {
  git.statuses['/repo'].changes = []
  git.statuses['/repo'].untracked = [{ path: 'nested/', status: '?' }]
  actions.readDir.mockResolvedValue({ entries: [entry('nested', { isDir: true })], hasMore: false })
  render(<GitPanel />)
  await openMenu('nested/')
  expect(button('explorer.copyRelativePath')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'git.stage' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'git.deleteFile' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'common.delete' })).toBeNull()
})

it('hides Agent actions when the feature is disabled', async () => {
  settings.agentEnabled = false
  render(<GitPanel />)
  await openMenu()
  expect(screen.queryByRole('button', { name: /commands\.agent\.ask/ })).toBeNull()
})

it('keeps discard off untracked rows, where it would only delete the file', () => {
  git.statuses['/repo'].changes = []
  git.statuses['/repo'].untracked = [{ path: 'src/a.ts', status: '?' }]
  render(<GitPanel />)
  const row = screen.getByTitle('src/a.ts')
  fireEvent.pointerEnter(row)
  const scoped = within(row)
  // Untracked has no index entry to restore from: staging stays, the destructive action does not
  expect(scoped.getByRole('button', { name: 'git.stage' })).toBeTruthy()
  expect(scoped.queryByRole('button', { name: 'git.discardChanges' })).toBeNull()
})

it('isolates inline action buttons and ignores completed drags', () => {
  render(<GitPanel />)
  const row = screen.getByTitle('src/a.ts')
  fireEvent.pointerEnter(row)
  const scoped = within(row)
  const stage = scoped.getByRole('button', { name: 'git.stage' })
  expect(scoped.queryByText('M')).toBeNull()
  fireEvent.focus(stage)
  fireEvent.pointerLeave(row)
  expect(scoped.getByText('M')).toBeTruthy()
  expect(scoped.getByRole('button', { name: 'git.moreActions' })).toBeTruthy()
  expect(scoped.queryByRole('button', { name: 'diff.openFile' })).toBeNull()
  // A tracked change exposes discard inline, ahead of stage
  const discard = scoped.getByRole('button', { name: 'git.discardChanges' })
  fireEvent.click(discard)
  expect(git.discardFiles).toHaveBeenCalledWith('/repo', ['src/a.ts'])
  fireEvent.click(stage)
  fireEvent.doubleClick(stage)
  expect(git.stage).toHaveBeenCalledOnce()
  expect(tabs.openDiff).not.toHaveBeenCalled()
  expect(actions.readDir).not.toHaveBeenCalled()
  drag.finished = true
  fireEvent.click(row)
  fireEvent.doubleClick(row)
  expect(tabs.openDiff).not.toHaveBeenCalled()
  expect(actions.readDir).not.toHaveBeenCalled()
})

it('opens secondary file actions from the row more menu', async () => {
  render(<GitPanel />)
  const row = screen.getByTitle('src/a.ts')
  fireEvent.pointerEnter(row)
  fireEvent.click(within(row).getByRole('button', { name: 'git.moreActions' }))
  await waitFor(() => expect(actions.readDir).toHaveBeenCalled())
  await act(async () => {})
  // The hover button and the menu entry share a label; the menu is the one inside the popup
  const menu = document.querySelector('[data-context-menu]') as HTMLElement
  expect(within(menu).getByRole('button', { name: 'git.discardChanges' })).toBeTruthy()
  expect(tabs.openDiff).not.toHaveBeenCalled()
})

it('discards metadata for a dismissed menu and does not reopen it', async () => {
  let resolve!: (page: Partial<DirPage>) => void
  actions.readDir.mockReturnValue(new Promise(done => { resolve = done }))
  render(<GitPanel />)
  fireEvent.contextMenu(screen.getByTitle('src/a.ts'))
  expect(button('git.stage').disabled).toBe(true)
  expect(button('git.openChanges').disabled).toBe(true)
  fireEvent.keyDown(document, { key: 'Escape' })
  await act(async () => { resolve({ entries: [entry()], hasMore: false }) })
  expect(screen.queryByRole('button', { name: 'explorer.rename' })).toBeNull()
})

it('keeps Git actions available after an entire parent directory was removed', async () => {
  git.statuses['/repo'].changes[0].status = 'D'
  actions.readDir.mockRejectedValue({ code: 'io.notFound' })
  render(<GitPanel />)
  await openMenu()
  expect(button('git.stage').disabled).toBe(false)
  expect(button('git.openChanges').disabled).toBe(false)
  expect(screen.queryByRole('button', { name: 'explorer.rename' })).toBeNull()
})

it('keeps only reading path actions available when metadata is inaccessible', async () => {
  actions.readDir.mockRejectedValue({ code: 'io.permissionDenied' })
  render(<GitPanel />)
  await openMenu()
  expect(button('git.stage').disabled).toBe(true)
  expect(button('git.openChanges').disabled).toBe(true)
  expect(button('explorer.copyAbsolutePath').disabled).toBe(false)
  expect(screen.queryByRole('button', { name: 'diff.openFile' })).toBeNull()
})

it('Shift selects a range and the context stage action targets the whole range without opening diffs', async () => {
  git.statuses['/repo'].changes = ['src/a.ts', 'src/b.ts', 'src/c.ts'].map(path => ({ path, status: 'M' }))
  actions.readDir.mockResolvedValue({ entries: [entry(), entry('src/b.ts'), entry('src/c.ts')], hasMore: false })
  render(<GitPanel />)
  fireEvent.click(screen.getByTitle('src/a.ts'), { detail: 1 })
  tabs.openDiff.mockClear()
  fireEvent.click(screen.getByTitle('src/c.ts'), { detail: 1, shiftKey: true })
  expect(tabs.openDiff).not.toHaveBeenCalled()
  await openMenu('src/b.ts')
  fireEvent.click(button('git.stage'))
  expect(git.stage).toHaveBeenCalledWith('/repo', ['src/a.ts', 'src/b.ts', 'src/c.ts'])
})
it('uses the native batch remove flow', async () => {
  git.statuses['/repo'].changes = [{ path: 'src/a.ts', status: 'D' }]
  git.statuses['/repo'].untracked = [{ path: 'src/b.ts', status: '?' }]
  actions.readDir.mockResolvedValue({ entries: [entry('src/b.ts')], hasMore: false })
  render(<GitPanel />)
  await openMenu('src/b.ts')
  fireEvent.click(button('git.deleteFile'))
  expect(git.removeFiles).toHaveBeenCalledWith('/repo', ['src/b.ts'])
})
it('combines incoming and outgoing counts in the repository sync button', () => {
  git.statuses['/repo'] = { ...git.statuses['/repo'], behind: 1, ahead: 2 }
  render(<GitPanel />)
  const sync = button('status.syncTip')
  expect(sync.textContent).toBe('1↓ 2↑')
  fireEvent.click(sync)
  expect(git.sync).toHaveBeenCalledExactlyOnceWith('/repo')
  expect(button('git.refreshTip')).toBeTruthy()
})

it.each([
  ['fetch', 'git.fetchAllTip'],
  ['pull', 'git.pull'],
  ['push', 'git.pushing'],
] as const)('keeps %s progress accessible without a second visible status row', (action, label) => {
  git.busy = action
  render(<GitPanel />)
  const status = screen.getByText(label)
  expect(status.getAttribute('role')).toBe('status')
  expect(status.classList.contains('sr-only')).toBe(true)
  expect(button('status.syncTip').getAttribute('aria-disabled')).toBe('true')
})

it('hides sync counts and prevents sync during a merge', () => {
  git.statuses['/repo'] = {
    ...git.statuses['/repo'], behind: 1, operation: { kind: 'merge', label: 'Merge', canSkip: false },
  }
  render(<GitPanel />)
  const sync = button('status.syncConflictTip')
  expect(sync.textContent).toBe('')
  fireEvent.click(sync)
  expect(git.sync).not.toHaveBeenCalled()
})

it.each([
  ['git.pull', 'pull'],
  ['git.push', 'push'],
  ['git.fetchAllTip', 'fetch'],
] as const)('keeps %s available through the repository menu only', async (label, action) => {
  const { container } = render(<GitPanel />)
  const toolbar = within(container.querySelector<HTMLElement>('.git-panel-tools')!)
  expect(toolbar.queryByRole('button', { name: label })).toBeNull()
  fireEvent.click(toolbar.getByRole('button', { name: 'git.moreActions' }))
  fireEvent.click(await screen.findByRole('button', { name: label }))
  expect(git[action]).toHaveBeenCalledExactlyOnceWith('/repo')
  expect(git.sync).not.toHaveBeenCalled()
})

it('disables all path and filename copies for a multi-file selection', async () => {
  git.statuses['/repo'].changes = ['src/a.ts', 'src/b.ts'].map(path => ({ path, status: 'M' }))
  render(<GitPanel />)
  fireEvent.click(screen.getByTitle('src/a.ts'), { detail: 1 })
  fireEvent.click(screen.getByTitle('src/b.ts'), { detail: 1, shiftKey: true })
  await openMenu('src/a.ts')
  for (const label of ['explorer.copyRelativePath', 'explorer.copyAbsolutePath', 'explorer.copyName']) {
    expect(button(label).disabled).toBe(true)
    fireEvent.click(button(label))
  }
  expect(actions.copyText).not.toHaveBeenCalled()
})
it('opens a local-branch picker from the complete branch name', () => {
  git.statuses['/repo'].branch = 'feature/a-long-branch-name'
  render(<GitPanel />)
  const branch = button('feature/a-long-branch-name')
  expect(branch.dataset.tip).toBe('feature/a-long-branch-name')
  fireEvent.click(branch)
  expect(ui.openBranchMenu).toHaveBeenCalledWith({ root: '/repo', localOnly: true })
})
it('reads history only on opening and does not requery when the panel rerenders', async () => {
  const { rerender } = render(<GitPanel />)
  expect(actions.gitCommitHistory).not.toHaveBeenCalled()
  fireEvent.click(button('git.commitOptions'))
  expect(actions.gitCommitHistory).not.toHaveBeenCalled()
  fireEvent.click(button('git.commitHistory'))
  await screen.findByText('saved message')
  rerender(<GitPanel />)
  fireEvent.click(screen.getByRole('button', { name: 'saved message' }))
  expect(actions.gitCommitHistory).toHaveBeenCalledExactlyOnceWith('/repo')
  expect((screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement).value).toBe('saved message')
})

it('keeps commit options available beside a disabled commit button', () => {
  git.statuses['/repo'].changes = []
  git.statuses['/repo'].staged = [{ path: 'src/a.ts', status: 'M' }]
  render(<GitPanel />)
  const commit = button('git.commit')
  const options = button('git.commitOptions')
  expect(commit.disabled).toBe(true)
  expect(options.disabled).toBe(false)
  expect(screen.queryByRole('button', { name: 'git.commitHistory' })).toBeNull()
  fireEvent.click(options)
  expect(button('git.commitHistory').disabled).toBe(false)
  expect(button('git.clearCommitMessage').disabled).toBe(true)
  fireEvent.click(options)
  expect(options.getAttribute('aria-expanded')).toBe('false')
})

it('keeps the focused commit draft and its selection when switching themes', () => {
  const root = document.documentElement
  const previous = root.dataset.theme
  try {
    root.dataset.theme = 'one-ui-9-light'
    const { rerender } = render(<GitPanel />)
    const input = screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement
    input.focus()
    fireEvent.change(input, { target: { value: 'subject\nbody' } })
    input.setSelectionRange(8, 12)
    for (const theme of ['dark-modern', 'liquid-glass-dark', 'tide']) {
      root.dataset.theme = theme
      rerender(<GitPanel />)
      expect(document.activeElement).toBe(input)
      expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('body')
      expect(button('git.commitOptions').disabled).toBe(false)
    }
  } finally {
    if (previous === undefined) delete root.dataset.theme
    else root.dataset.theme = previous
  }
})

it('keeps ordinary drafts across sidebar switches, isolated from operations, other roots and skip-checks', () => {
  const status = git.statuses['/repo']
  const { rerender, unmount } = render(<GitPanel />)
  fireEvent.change(screen.getByPlaceholderText('git.commitPlaceholder'), { target: { value: 'work in progress' } })
  git.statuses['/repo'] = { ...status, operation: { kind: 'merge', label: 'Merge', canSkip: false }, pendingMessage: 'merge feature' }
  refreshRepo(rerender)
  const operation = screen.getByPlaceholderText('git.commitPlaceholderOp') as HTMLTextAreaElement
  expect(operation.value).toBe('merge feature')
  fireEvent.change(operation, { target: { value: 'resolved' } })
  git.statuses['/repo'] = { ...git.statuses['/repo'], pendingMessage: 'merge next' }
  refreshRepo(rerender)
  expect(operation.value).toBe('merge next')
  git.statuses['/repo'] = { ...status }
  refreshRepo(rerender)
  expect((screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement).value).toBe('work in progress')
  fireEvent.click(button('git.commitOptions'))
  fireEvent.click(button('git.skipHooksOption'))
  unmount()
  git.statuses['/other'] = { ...status }
  workspace.roots.push({ id: '/other', name: 'Other', isGitRepo: true })
  render(<GitPanel />)
  expect(screen.getAllByPlaceholderText('git.commitPlaceholder').map(box => (box as HTMLTextAreaElement).value)).toEqual(['work in progress', ''])
  expect(screen.queryByRole('button', { name: 'git.commitSkipChecks' })).toBeNull()
})

it('cancels old amend reads on a HEAD change and pins a regular commit to the reviewed index', async () => {
  let finish!: (value: string) => void
  actions.gitLastMessage.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve }))
  const { rerender } = render(<GitPanel />)
  fireEvent.click(button('git.commitOptions'))
  fireEvent.click(button('git.amendOption'))
  fireEvent.click(button('git.skipHooksOption'))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(actions.gitLastMessage).toHaveBeenCalledWith('/repo')
  git.statuses['/repo'] = {
    ...git.statuses['/repo'], head: 'new', stagedFingerprint: 'fresh', staged: [{ path: 'staged.ts', status: 'M' }],
  }
  refreshRepo(rerender)
  await act(async () => finish('old commit'))
  const input = screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement
  expect(input.value).toBe('')
  fireEvent.change(input, { target: { value: 'ordinary' } })
  await act(async () => { fireEvent.click(button('git.commit')) })
  expect(git.commit).toHaveBeenCalledExactlyOnceWith('/repo', 'ordinary', { amend: false, skipHooks: false, expectedStaged: 'fresh' })
})

it('remembers the chosen commit height across mounts and limits it to one through three rows', () => {
  const rows = () => (screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement).rows
  const handle = () => screen.getByRole('separator', { name: 'layout.resize' })
  localStorage.removeItem('tide.git.commitRows')
  const panel = render(<GitPanel />)
  expect(rows()).toBe(1)
  fireEvent.keyDown(handle(), { key: 'ArrowDown' })
  expect(rows()).toBe(2)
  fireEvent.keyDown(handle(), { key: 'ArrowDown', shiftKey: true })
  expect(rows()).toBe(3)
  panel.unmount()
  render(<GitPanel />)
  expect(rows()).toBe(3)
  fireEvent.doubleClick(handle())
  fireEvent.keyDown(handle(), { key: 'ArrowUp' })
  expect(rows()).toBe(1)
  localStorage.removeItem('tide.git.commitRows')
})

it('submits the entire draft beyond the visible rows and ignores shortcuts during composition', async () => {
  git.statuses['/repo'].staged = [{ path: 'a.ts', status: 'M' }]
  render(<GitPanel />)
  const input = screen.getByPlaceholderText('git.commitPlaceholder')
  const message = 'subject\n\nfirst\nsecond\nthird'
  fireEvent.change(input, { target: { value: message } })
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true, isComposing: true })
  expect(git.commit).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter', metaKey: true })
  await waitFor(() => expect(git.commit).toHaveBeenCalledExactlyOnceWith('/repo', message, { amend: false, skipHooks: false }))
})

it('marks the skip-check option red and shows its state in the commit button', async () => {
  git.statuses['/repo'].changes = []
  git.statuses['/repo'].staged = [{ path: 'src/a.ts', status: 'M' }]
  render(<GitPanel />)
  fireEvent.change(screen.getByPlaceholderText('git.commitPlaceholder'), { target: { value: 'message' } })
  fireEvent.click(button('git.commitOptions'))
  const skip = await screen.findByRole('button', { name: 'git.skipHooksOption' })
  expect(skip.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(skip)
  expect(skip.getAttribute('aria-pressed')).toBe('true')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByText('git.skipHooksOption')).toBeNull()
  fireEvent.click(button('git.commitSkipChecks'))
  await waitFor(() => expect(git.commit).toHaveBeenCalledWith('/repo', 'message', { amend: false, skipHooks: true }))
})

it('clears only the commit input and returns focus without modifying history', async () => {
  render(<GitPanel />)
  const input = screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement
  fireEvent.change(input, { target: { value: 'draft message' } })
  fireEvent.click(button('git.commitOptions'))
  fireEvent.click(button('git.clearCommitMessage'))
  expect(input.value).toBe('')
  expect(document.activeElement).toBe(input)
  expect(git.commit).not.toHaveBeenCalled()
  expect(actions.gitCommitHistory).not.toHaveBeenCalled()
})

it('uses checkboxes for staging and unstaging while row selection stays independent', () => {
  const { rerender } = render(<GitPanel />)
  const checkbox = within(screen.getByTitle('src/a.ts')).getByRole('checkbox') as HTMLInputElement
  expect(checkbox.checked).toBe(false)
  fireEvent.click(checkbox)
  expect(git.stage).toHaveBeenCalledExactlyOnceWith('/repo', ['src/a.ts'])
  expect(tabs.openDiff).not.toHaveBeenCalled()
  expect(screen.getByTitle('src/a.ts').getAttribute('aria-selected')).toBe('false')

  git.statuses['/repo'] = { ...git.statuses['/repo'], changes: [], staged: [{ path: 'src/a.ts', status: 'M' }] }
  rerender(<GitPanel key="staged-status" />)
  const staged = within(screen.getByTitle('src/a.ts')).getByRole('checkbox') as HTMLInputElement
  expect(staged.checked).toBe(true)
  fireEvent.click(staged)
  expect(git.unstage).toHaveBeenCalledExactlyOnceWith('/repo', ['src/a.ts'])
  expect(tabs.openDiff).not.toHaveBeenCalled()
})

it('Shift and Ctrl selection only highlight rows, and checking a selected row stages only that file', () => {
  git.statuses['/repo'].changes = ['src/a.ts', 'src/b.ts', 'src/c.ts'].map(path => ({ path, status: 'M' }))
  render(<GitPanel />)
  fireEvent.click(screen.getByTitle('src/a.ts'))
  fireEvent.click(screen.getByTitle('src/b.ts'), { shiftKey: true })
  fireEvent.click(screen.getByTitle('src/c.ts'), { ctrlKey: true })
  for (const path of ['src/a.ts', 'src/b.ts', 'src/c.ts']) {
    const row = screen.getByTitle(path)
    expect(row.getAttribute('aria-selected')).toBe('true')
    expect((within(row).getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  }
  expect(git.stage).not.toHaveBeenCalled()
  fireEvent.click(within(screen.getByTitle('src/b.ts')).getByRole('checkbox'))
  expect(git.stage).toHaveBeenCalledExactlyOnceWith('/repo', ['src/b.ts'])
  expect(screen.getByTitle('src/a.ts').getAttribute('aria-selected')).toBe('true')
})

it('group checkboxes stage or unstage every real file regardless of range selection', () => {
  git.statuses['/repo'].changes = ['src/a.ts', 'src/b.ts'].map(path => ({ path, status: 'M' }))
  git.statuses['/repo'].untracked = [{ path: 'nested/', status: '?' }, { path: 'new.ts', status: '?' }]
  git.statuses['/repo'].staged = [{ path: 'staged.ts', status: 'A' }]
  render(<GitPanel />)
  fireEvent.click(screen.getByTitle('src/a.ts'))
  const stageAll = screen.getByRole('checkbox', { name: 'git.stageAll' })
  expect(stageAll.getAttribute('data-tip')).toBe('git.stageAll')
  expect(screen.queryByRole('button', { name: 'git.stageAll' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'git.unstageAll' })).toBeNull()
  fireEvent.click(stageAll)
  expect(git.stage).toHaveBeenCalledExactlyOnceWith('/repo', ['src/a.ts', 'src/b.ts', 'new.ts'])
  fireEvent.click(screen.getByRole('checkbox', { name: 'git.unstageAll' }))
  expect(git.unstage).toHaveBeenCalledExactlyOnceWith('/repo', ['staged.ts'])
  expect((within(screen.getByTitle('nested/')).getByRole('checkbox') as HTMLInputElement).disabled).toBe(true)
})

it('blocks staging checkboxes while Git is busy and prevents bulk resolution of conflicts', () => {
  git.busy = 'commit'
  const { rerender } = render(<GitPanel />)
  for (const checkbox of screen.getAllByRole('checkbox') as HTMLInputElement[]) {
    expect(checkbox.disabled).toBe(true)
    fireEvent.click(checkbox)
  }
  expect(git.stage).not.toHaveBeenCalled()
  git.busy = null
  git.statuses['/repo'] = { ...git.statuses['/repo'], changes: [], conflicts: [{ path: 'src/a.ts', status: 'UU' }] }
  rerender(<GitPanel key="conflict-status" />)
  expect((screen.getByRole('checkbox', { name: 'git.markResolvedFirst' }) as HTMLInputElement).disabled).toBe(true)
})

it('opens Git Graph only through the dedicated action for a repository', () => {
  render(<GitPanel />)
  expect(tabs.openGitGraph).not.toHaveBeenCalled()
  fireEvent.click(button('git.graph.title'))
  expect(tabs.openGitGraph).toHaveBeenCalledExactlyOnceWith('/repo')
})

it('offers staged actions only with an enabled agent and staged changes', () => {
  const { rerender } = render(<GitPanel />)
  fireEvent.click(button('git.commitOptions'))
  expect(screen.queryByRole('button', { name: 'git.assist.generate' })).toBeNull()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('button', { name: 'git.assist.review' })).toBeNull()
  git.statuses['/repo'] = { ...git.statuses['/repo'], staged: [{ path: 'a.ts', status: 'M' }] }
  settings.agentEnabled = false
  rerender(<GitPanel key="disabled" />)
  fireEvent.click(button('git.commitOptions'))
  expect(screen.queryByRole('button', { name: 'git.assist.generate' })).toBeNull()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('button', { name: 'git.assist.review' })).toBeNull()
  expect(actions.gitStagedContext).not.toHaveBeenCalled()
})

it('disables generate and review together while Git is busy', () => {
  git.statuses['/repo'].staged = [{ path: 'a.ts', status: 'M' }]
  git.busy = 'stage'
  render(<GitPanel />)
  expect(button('git.commitOptions').disabled).toBe(true)
  expect(button('git.assist.review').disabled).toBe(true)
})

it('shares one pending lock between generate and review', async () => {
  git.statuses['/repo'].staged = [{ path: 'a.ts', status: 'M' }]
  let resolve!: (value: { patch: string; subjects: string[]; fingerprint: string; truncated: boolean }) => void
  actions.gitStagedContext.mockReturnValueOnce(new Promise(resolveStaged => { resolve = resolveStaged }))
  render(<GitPanel />)
  fireEvent.click(button('git.commitOptions'))
  fireEvent.click(button('git.assist.generate'))
  fireEvent.click(button('git.commitOptions'))
  await waitFor(() => expect(button('git.assist.generate').disabled).toBe(true))
  expect(button('git.assist.review').disabled).toBe(true)
  fireEvent.click(button('git.assist.review'))
  expect(actions.gitStagedContext).toHaveBeenCalledTimes(1)
  await act(async () => { resolve({ patch: 'staged', subjects: [], fingerprint: 'same', truncated: false }) })
  await waitFor(() => expect(actions.startGitTask).toHaveBeenCalledWith('/repo', {
    kind: 'commit', staged: expect.objectContaining({ patch: 'staged' }),
  }))
})

it.each(['commit', 'review'])('captures the index only on explicit %s and leaves the editor untouched', async kind => {
  git.statuses['/repo'].staged = [{ path: 'a.ts', status: 'M' }]
  render(<GitPanel />)
  const editor = screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement
  fireEvent.change(editor, { target: { value: 'my draft' } })
  expect(actions.gitStagedContext).not.toHaveBeenCalled()
  if (kind === 'commit') fireEvent.click(button('git.commitOptions'))
  fireEvent.click(button(kind === 'commit' ? 'git.assist.generate' : 'git.assist.review'))
  await waitFor(() => expect(actions.startGitTask).toHaveBeenCalledWith('/repo', {
    kind, staged: expect.objectContaining({ patch: 'staged' }),
  }))
  expect(actions.gitStagedContext).toHaveBeenCalledWith('/repo', kind === 'commit')
  expect(editor.value).toBe('my draft')
  expect(git.commit).not.toHaveBeenCalled()
  if (kind === 'commit') expect(git.setCommitSuggestion).toHaveBeenCalledWith('/repo', { chatId: 'task', messageId: 'reply', fingerprint: 'same' })
  else expect(git.setCommitSuggestion).not.toHaveBeenCalled()
})

it('requires confirmation and a matching staged snapshot before replacing a draft', async () => {
  git.statuses['/repo'].staged = [{ path: 'a.ts', status: 'M' }]
  git.commitSuggestions['/repo'] = { chatId: 'task', messageId: 'reply', fingerprint: 'same' }
  render(<GitPanel />)
  const editor = screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement
  fireEvent.change(editor, { target: { value: 'draft' } })
  ui.confirm.mockResolvedValueOnce(false).mockResolvedValue(true)
  fireEvent.click(button('git.assist.apply'))
  await waitFor(() => expect(button('git.assist.apply').disabled).toBe(false))
  expect(editor.value).toBe('draft')
  expect(actions.gitStagedContext).not.toHaveBeenCalled()
  actions.gitStagedContext.mockResolvedValueOnce({ patch: '', subjects: [], fingerprint: 'same', truncated: true })
  fireEvent.click(button('git.assist.apply'))
  await waitFor(() => expect(editor.value).toBe('fix: generated message'))
  expect(git.commit).not.toHaveBeenCalled()
})

it('rejects a draft if the index changed during generation', async () => {
  git.statuses['/repo'].staged = [{ path: 'a.ts', status: 'M' }]
  git.commitSuggestions['/repo'] = { chatId: 'task', messageId: 'reply', fingerprint: 'outdated' }
  render(<GitPanel />)
  fireEvent.click(button('git.assist.apply'))
  await waitFor(() => expect(ui.toast).toHaveBeenCalledWith('error.git.stagedChanged', 'error'))
  expect((screen.getByPlaceholderText('git.commitPlaceholder') as HTMLTextAreaElement).value).toBe('')
  expect(git.setCommitSuggestion).toHaveBeenCalledWith('/repo', null)
  expect(git.commit).not.toHaveBeenCalled()
})

it('shows missing commit requirements in the submit tooltip without an inline hint', () => {
  const { rerender } = render(<GitPanel />)
  const input = screen.getByPlaceholderText('git.commitPlaceholder')
  fireEvent.change(input, { target: { value: 'draft' } })
  expect(screen.queryByText('git.needStage')).toBeNull()
  expect(button('git.commit').getAttribute('data-tip')).toBe('git.needStage')
  expect(button('git.commit').disabled).toBe(true)
  fireEvent.change(input, { target: { value: '' } })
  git.statuses['/repo'].staged = [{ path: 'other.ts', status: 'A' }]
  refreshRepo(rerender)
  expect(screen.queryByText('git.needMessage')).toBeNull()
  expect(button('git.commit').getAttribute('data-tip')).toBe('git.needMessage')
  expect(button('git.commitOptions').getAttribute('data-tip')).toBe('git.commitOptions')
  expect(button('git.commit').disabled).toBe(true)
  fireEvent.change(input, { target: { value: 'draft' } })
  expect(button('git.commit').getAttribute('data-tip')).toBeNull()
  expect(button('git.commit').disabled).toBe(false)
  git.statuses['/repo'] = { ...git.statuses['/repo'], conflicts: [{ path: 'src/a.ts', status: 'UU' }] }
  refreshRepo(rerender)
  expect(button('git.commit').getAttribute('data-tip')).toBe('git.needResolve')
  expect(button('git.commit').disabled).toBe(true)
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })
  expect(git.commit).not.toHaveBeenCalled()
})
