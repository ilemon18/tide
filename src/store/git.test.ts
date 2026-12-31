// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import type { GitStatus } from '../lib/ipc'

const { api, workspace, ui, tabs } = vi.hoisted(() => ({
  api: {
    gitStatus: vi.fn(),
    gitStage: vi.fn(),
    gitUnstage: vi.fn(),
    gitDiscard: vi.fn(),
    gitCommit: vi.fn(),
    gitContinue: vi.fn(),
    gitBranches: vi.fn(),
    gitFetch: vi.fn(),
    gitPull: vi.fn(), gitPullBranch: vi.fn(), gitPullSummary: vi.fn(),
    gitPush: vi.fn(),
    gitUndoCommit: vi.fn(),
    gitStash: vi.fn(),
    gitStashPop: vi.fn(),
    gitResetAll: vi.fn(),
    gitTurnRevert: vi.fn(),
    gitTaskRevert: vi.fn(),
    gitProjectPreferences: vi.fn(), gitSetProjectPreferences: vi.fn(),
    gitRemoveFiles: vi.fn(), gitIgnoreFiles: vi.fn(), gitForcePush: vi.fn(), gitIdentity: vi.fn(), gitPreferences: vi.fn(), gitSetPreferences: vi.fn(),
  },
  workspace: {
    roots: [{ id: '/repo', name: 'Repo', isGitRepo: true }],
    setGitRepo: vi.fn(() => false),
    refreshTree: vi.fn(),
  },
  ui: {
    confirm: vi.fn(),
    toast: vi.fn(),
    showGitFailure: vi.fn(),
    confirmReq: null,
  },
  tabs: {
    tabs: [] as Array<Record<string, unknown>>,
    groups: [] as Array<Record<string, unknown>>,
    save: vi.fn(),
    onDeleted: vi.fn(),
    refreshFromDisk: vi.fn(),
    suspend: vi.fn(),
  },
}))

vi.mock('../lib/ipc', () => ({
  api,
  errorText: (error: unknown) => String(error),
}))
const switches = vi.hoisted(() => ({ gitEnabled: true }))
vi.mock('./settings', () => ({ useSettings: { getState: () => switches } }))
vi.mock('./workspace', () => ({ useWorkspace: { getState: () => workspace, subscribe: vi.fn(() => () => {}) } }))
vi.mock('../editor/stateCache', () => ({ setGitEditLocked: vi.fn(), gitEditCompartment: { reconfigure: vi.fn() }, gitEditLock: vi.fn() }))
vi.mock('../editor/viewRef', () => ({ getEditorView: () => null }))
vi.mock('./tabs', () => ({
  useTabs: { getState: () => tabs },
  suspendFileSaves: tabs.suspend,
}))
vi.mock('./ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('./watcher', () => ({
  beginBranchTransition: vi.fn(),
  endBranchTransition: vi.fn(),
  beginGitMetadataTransition: vi.fn(),
  endGitMetadataTransition: vi.fn(),
}))
vi.mock('./blame', () => ({ useBlame: { getState: () => ({ clear: vi.fn() }) } }))
vi.mock('./fileIndex', () => ({ useFileIndex: { getState: () => ({ invalidate: vi.fn() }) } }))
vi.mock('../i18n', () => ({ DEFAULT_LOCALE: 'en', DEFAULT_GIT_LOCALE: 'en', t: (key: string) => key }))

import { useGit, commitIdentity, DEFAULT_GIT_PREFERENCES } from './git'
import { setGitCommitDraft, useGitCommitDraft } from './gitCommitDraft'
import { dispatchGitActionOperation } from '../lib/gitActionTriggers'

vi.mock('../lib/gitActionTriggers', () => ({ dispatchGitActionOperation: vi.fn() }))

function status(overrides: Partial<GitStatus> = {}): GitStatus {
  return {
    isRepo: true,
    branch: 'main',
    head: 'abc',
    ahead: 0,
    behind: 0,
    staged: [],
    changes: [],
    untracked: [],
    conflicts: [],
    operation: null,
    pendingMessage: '',
    error: null,
    ...overrides,
  }
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.clearAllMocks()
  useGit.getState().reset()
  workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: true }]
  workspace.refreshTree.mockResolvedValue(undefined)
  ui.confirm.mockResolvedValue(true)
  tabs.tabs = []
  tabs.save.mockReset().mockResolvedValue(true)
  tabs.onDeleted.mockReset()
  tabs.refreshFromDisk.mockReset().mockResolvedValue(undefined)
  tabs.suspend.mockReset().mockResolvedValue(vi.fn())
  api.gitStage.mockResolvedValue(undefined)
  api.gitUnstage.mockResolvedValue(undefined)
  api.gitDiscard.mockResolvedValue(undefined)
  api.gitCommit.mockResolvedValue('')
  api.gitBranches.mockResolvedValue({ current: 'main', detached: false, branches: [] })
  api.gitFetch.mockResolvedValue('')
  api.gitPull.mockResolvedValue({ output: '', range: null })
  api.gitPush.mockResolvedValue('')
  api.gitStash.mockResolvedValue('')
  api.gitStashPop.mockResolvedValue('')
  api.gitResetAll.mockResolvedValue(undefined)
  api.gitTurnRevert.mockResolvedValue({ restored: [], deleted: [], skipped: [], error: null })
  api.gitStatus.mockResolvedValue(status())
  useGit.setState({
    statuses: { '/repo': status({ changes: [{ path: 'a.ts', status: 'M' }] }) },
    busy: null,
    indexPending: {},
    identities: {}, temporaryIdentity: null, temporaryIdentityRoot: null, preferences: DEFAULT_GIT_PREFERENCES, projectPreferences: {},
  })
})

it('keeps a turn filter local to its root and refreshes identical rows after restaging', async () => {
  const filter = { root: '/repo', chatId: 'chat', messageId: 'reply' }
  useGit.getState().setTurnFilter(filter)
  useGit.getState().forget('/other')
  expect(useGit.getState().turnFilter).toBe(filter)
  const staged = [{ path: 'a.ts', status: 'M' }]
  api.gitStatus.mockResolvedValueOnce(status({ staged, stagedFingerprint: 'first' }))
    .mockResolvedValueOnce(status({ staged, stagedFingerprint: 'second' }))
  await useGit.getState().refresh('/repo', true)
  await useGit.getState().refresh('/repo', false, true)
  expect(useGit.getState().statuses['/repo'].stagedFingerprint).toBe('second')
  useGit.getState().forget('/repo')
  expect(useGit.getState().turnFilter).toBeNull()
})

it('confirms staged files outside the workspace and pins the reviewed index when continuing', async () => {
  const merge = status({
    operation: { kind: 'merge', canSkip: false, label: 'Merge' },
    pendingMessage: 'Merge feature', stagedOutsideRoot: 1, stagedFingerprint: 'reviewed',
  })
  useGit.setState({ statuses: { '/repo': merge } })
  const proceed = () => useGit.getState().continueOperation('/repo', 'Edited merge message')
  ui.confirm.mockResolvedValueOnce(false)
  expect(await proceed()).toBe(false)
  expect(ui.confirm).toHaveBeenCalledWith(expect.objectContaining({
    message: 'git.turn.outsideRoot', confirmOnEnter: false,
  }))
  expect(api.gitContinue).not.toHaveBeenCalled()
  expect(useGit.getState().busy).toBeNull()
  expect(await proceed()).toBe(true)
  expect(api.gitContinue).toHaveBeenCalledExactlyOnceWith('/repo', 'Edited merge message', 'reviewed', null)
})

it('stops if an optimistic index resolves to a different operation', async () => {
  const merge = status({ operation: { kind: 'merge', canSkip: false, label: 'Merge' } })
  useGit.setState({ statuses: { '/repo': merge } })
  api.gitStatus.mockResolvedValueOnce(status({ stagedFingerprint: 'changed' }))
  expect(await useGit.getState().continueOperation('/repo', 'Merge')).toBe(false)
  expect(api.gitContinue).not.toHaveBeenCalled()
  expect(ui.toast).toHaveBeenCalledWith('error.git.stagedChanged', 'info')
  expect(useGit.getState().busy).toBeNull()
})

it('moves staged rows optimistically without taking the global busy lock', async () => {
  const write = deferred()
  api.gitStage.mockReturnValue(write.promise)

  const pending = useGit.getState().stage('/repo', ['a.ts'])
  const optimistic = useGit.getState().statuses['/repo']
  expect(optimistic.staged).toEqual([{ path: 'a.ts', status: 'M' }])
  expect(optimistic.changes).toEqual([])
  expect(useGit.getState().busy).toBeNull()
  expect(useGit.getState().isIndexPending('/repo')).toBe(true)

  write.resolve()
  await pending
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(1))
  expect(useGit.getState().isIndexPending('/repo')).toBe(false)
})

it('moves a newly added file back to untracked when unstaged', async () => {
  useGit.setState({
    statuses: { '/repo': status({ staged: [{ path: 'new.ts', status: 'A' }] }) },
  })
  const pending = useGit.getState().unstage('/repo', ['new.ts'])
  expect(useGit.getState().statuses['/repo'].staged).toEqual([])
  expect(useGit.getState().statuses['/repo'].untracked).toEqual([{ path: 'new.ts', status: '?' }])
  await pending
})

it('unstages both sides of a rename after a queued restage, leaving copy sources and unrelated rows alone', async () => {
  const move = { path: 'new.ts', status: 'R', oldPath: 'old.ts' }
  const keep = { path: 'keep.ts', status: 'R', oldPath: 'keep-old.ts' }
  useGit.setState({ statuses: { '/repo': status({
    staged: [move, keep, { path: 'copied.ts', status: 'C', oldPath: 'source.ts' }],
    changes: [{ path: 'new.ts', status: 'M' }],
  }) } })
  const write = deferred()
  api.gitStage.mockReturnValueOnce(write.promise)
  const staging = useGit.getState().stage('/repo', ['new.ts'])
  const unstaging = useGit.getState().unstage('/repo', ['new.ts', 'copied.ts', 'new.ts'])
  expect(useGit.getState().statuses['/repo']).toMatchObject({
    staged: [keep],
    changes: [{ path: 'old.ts', status: 'D' }],
    untracked: [{ path: 'copied.ts', status: '?' }, { path: 'new.ts', status: '?' }],
  })
  write.resolve()
  await Promise.all([staging, unstaging])
  expect(api.gitUnstage).toHaveBeenCalledExactlyOnceWith('/repo', ['new.ts', 'copied.ts', 'old.ts'])
})

it('serializes rapid index mutations and coalesces their status refresh', async () => {
  useGit.setState({
    statuses: {
      '/repo': status({
        changes: [
          { path: 'a.ts', status: 'M' },
          { path: 'b.ts', status: 'M' },
        ],
      }),
    },
  })
  const first = deferred()
  const second = deferred()
  api.gitStage.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

  const one = useGit.getState().stage('/repo', ['a.ts'])
  const two = useGit.getState().stage('/repo', ['b.ts'])
  await vi.waitFor(() => expect(api.gitStage).toHaveBeenCalledTimes(1))
  expect(useGit.getState().statuses['/repo'].staged.map((file) => file.path)).toEqual(['a.ts', 'b.ts'])

  first.resolve()
  await vi.waitFor(() => expect(api.gitStage).toHaveBeenCalledTimes(2))
  second.resolve()
  await Promise.all([one, two])
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(1))
})

it('restores authoritative rows after a failed optimistic mutation', async () => {
  api.gitStage.mockRejectedValue(new Error('index locked'))
  api.gitStatus.mockResolvedValue(status({ changes: [{ path: 'a.ts', status: 'M' }] }))

  await useGit.getState().stage('/repo', ['a.ts'])
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(1))
  expect(ui.showGitFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'Error: index locked', root: '/repo' }))
  expect(useGit.getState().statuses['/repo'].changes).toEqual([{ path: 'a.ts', status: 'M' }])
  expect(useGit.getState().statuses['/repo'].staged).toEqual([])
})

it('suspends open file saves, stashes and force-reloads them', async () => {
  tabs.tabs = [
    { id: 't1', root: '/repo', rel: 'a.ts', kind: 'file', external: false, dirty: false },
    { id: 't2', root: '/other', rel: 'b.ts', kind: 'file', external: false, dirty: false },
  ]

  await useGit.getState().stashChanges('/repo')

  expect(tabs.suspend).toHaveBeenCalledWith('/repo', ['a.ts'])
  expect(api.gitStash).toHaveBeenCalledWith('/repo')
  expect(tabs.refreshFromDisk).toHaveBeenCalledWith('/repo', { force: true, paths: ['a.ts'] })
  expect(useGit.getState().busy).toBeNull()
  expect(ui.toast).toHaveBeenCalledWith('toast.gitStashed', 'success')
})

it('saves dirty project files before stashing and aborts when a save fails', async () => {
  tabs.tabs = [
    { id: 't1', root: '/repo', rel: 'a.ts', kind: 'file', external: false, dirty: true },
  ]
  tabs.save.mockResolvedValue(false)

  await useGit.getState().stashChanges('/repo')

  expect(tabs.save).toHaveBeenCalledWith('t1')
  expect(api.gitStash).not.toHaveBeenCalled()
  expect(useGit.getState().busy).toBeNull()
})

it('closes tabs of staged-added files removed by a stash', async () => {
  useGit.setState({
    statuses: {
      '/repo': status({ staged: [{ path: 'new.ts', status: 'A' }], changes: [] }),
    },
  })
  tabs.tabs = [
    { id: 't1', root: '/repo', rel: 'new.ts', kind: 'file', external: false, dirty: false },
  ]

  await useGit.getState().stashChanges('/repo')

  expect(tabs.onDeleted).toHaveBeenCalledWith('/repo', 'new.ts')
  expect(tabs.refreshFromDisk).not.toHaveBeenCalled()
})

it('refreshes the worktree after a conflicted stash pop and still reports the error', async () => {
  api.gitStashPop.mockRejectedValue(new Error('conflict'))
  tabs.tabs = [
    { id: 't1', root: '/repo', rel: 'a.ts', kind: 'file', external: false, dirty: false },
  ]

  await useGit.getState().popStash('/repo')

  expect(ui.showGitFailure).toHaveBeenCalledWith(expect.objectContaining({ message: 'Error: conflict', root: '/repo' }))
  expect(api.gitStatus).toHaveBeenCalled()
  expect(tabs.refreshFromDisk).toHaveBeenCalledWith('/repo', { force: true, paths: ['a.ts'] })
  expect(useGit.getState().busy).toBeNull()
})

it('requires confirmation before resetting all changes', async () => {
  ui.confirm.mockResolvedValue(false)
  await useGit.getState().resetAll('/repo')
  expect(api.gitResetAll).not.toHaveBeenCalled()

  ui.confirm.mockResolvedValue(true)
  tabs.tabs = [
    { id: 't1', root: '/repo', rel: 'a.ts', kind: 'file', external: false, dirty: false },
  ]
  await useGit.getState().resetAll('/repo')
  expect(ui.confirm).toHaveBeenCalledWith(expect.objectContaining({
    danger: true,
    confirmOnEnter: false,
  }))
  expect(api.gitResetAll).toHaveBeenCalledWith('/repo')
  expect(tabs.refreshFromDisk).toHaveBeenCalledWith('/repo', { force: true, paths: ['a.ts'] })
})

it('makes commit wait for queued index work', async () => {
  const write = deferred()
  api.gitStage.mockReturnValue(write.promise)
  const stagePromise = useGit.getState().stage('/repo', ['a.ts'])
  const commitPromise = useGit.getState().commit('/repo', 'message')
  expect(api.gitCommit).not.toHaveBeenCalled()
  expect(useGit.getState().busy).toBe('commit')

  write.resolve()
  await stagePromise
  await vi.waitFor(() => expect(api.gitCommit).toHaveBeenCalledOnce())
  await commitPromise
})

it('clears only the submitted draft on success, preserving subsequent edits even when the text matches', async () => {
  const { commit } = useGit.getState()
  const draft = () => useGitCommitDraft.getState()['/repo']
  setGitCommitDraft('/repo', 'message')
  const pending = deferred()
  api.gitCommit.mockReturnValueOnce(pending.promise)
  const saving = commit('/repo', 'message')
  await vi.waitFor(() => expect(api.gitCommit).toHaveBeenCalledOnce())
  setGitCommitDraft('/repo', 'next')
  setGitCommitDraft('/repo', 'message')
  const edited = draft()
  pending.resolve()
  expect(await saving).toBe(true)
  expect(draft()).toBe(edited)
  api.gitCommit.mockRejectedValueOnce(new Error('hook failed'))
  expect(await commit('/repo', 'message')).toBe(false)
  expect(draft()?.message).toBe('message')
  expect(await commit('/repo', 'message')).toBe(true)
  expect(draft()).toBeUndefined()
})

it('restores undone messages with the sidebar closed and drops drafts only for closed projects', async () => {
  const { undoLastCommit, forget, reset } = useGit.getState()
  api.gitUndoCommit.mockResolvedValue({ status: status(), message: 'undone' })
  await undoLastCommit('/repo')
  expect(useGitCommitDraft.getState()['/repo']?.message).toBe('undone')
  setGitCommitDraft('/repo', 'my draft')
  await undoLastCommit('/repo')
  expect(useGitCommitDraft.getState()['/repo']?.message).toBe('my draft')
  setGitCommitDraft('/other', 'other')
  forget('/repo')
  expect(useGitCommitDraft.getState()).toEqual({ '/other': { message: 'other' } })
  reset()
  expect(useGitCommitDraft.getState()).toEqual({})
})

it('reverts a turn by suspending saves, reloading restored files and dropping created ones', async () => {
  const changes = {
    snapshot: { worktree: 'tree-start', index: 'tree-index', afterWorktree: 'end', afterIndex: 'index-end' },
    files: [
      { path: 'a.ts', status: 'M' as const, additions: 2, deletions: 1, binary: false },
      { path: 'new.ts', status: 'A' as const, additions: 3, deletions: 0, binary: false },
    ],
    additions: 5,
    deletions: 1,
    truncated: false,
  }
  api.gitTurnRevert.mockResolvedValueOnce({ restored: ['a.ts'], deleted: ['new.ts'], skipped: [], error: null })

  expect(await useGit.getState().revertTurnChanges('/repo', changes)).toBe('ok')

  expect(tabs.suspend).toHaveBeenCalledWith('/repo', ['a.ts', 'new.ts'])
  expect(api.gitTurnRevert).toHaveBeenCalledWith('/repo', changes.snapshot, changes.files)
  expect(tabs.onDeleted).toHaveBeenCalledWith('/repo', 'new.ts')
  expect(tabs.refreshFromDisk).toHaveBeenCalledWith('/repo', { force: true, paths: ['a.ts'] })
  expect(api.gitStatus).toHaveBeenCalled()
  expect(useGit.getState().busy).toBeNull()
})

it('suspends saves of both sides of a rename', async () => {
  const changes = {
    snapshot: { worktree: 'tree-start', index: 'tree-index', afterWorktree: 'end', afterIndex: 'index-end' },
    files: [{ path: 'new.ts', oldPath: 'old.ts', status: 'R' as const, additions: 1, deletions: 1, binary: false }],
    additions: 1,
    deletions: 1,
    truncated: false,
  }
  api.gitTurnRevert.mockResolvedValueOnce({ restored: ['old.ts'], deleted: ['new.ts'], skipped: [], error: null })
  await useGit.getState().revertTurnChanges('/repo', changes)
  expect(tabs.suspend).toHaveBeenCalledWith('/repo', ['new.ts', 'old.ts'])
})

it('keeps the files and shows a copyable dialog when the backend reports a partial revert', async () => {
  const changes = {
    snapshot: { worktree: 'tree-start', index: 'tree-index', afterWorktree: 'end', afterIndex: 'index-end' },
    files: [{ path: 'a.ts', status: 'M' as const, additions: 1, deletions: 0, binary: false }],
    additions: 1,
    deletions: 0,
    truncated: false,
  }
  api.gitTurnRevert.mockResolvedValueOnce({
    restored: [], deleted: [], skipped: [], error: { code: 'git.turnRevertBlocked', params: { path: 'a.ts' } },
  })
  expect(await useGit.getState().revertTurnChanges('/repo', changes)).toBe('error')
  expect(ui.showGitFailure).toHaveBeenCalledWith(expect.objectContaining({ root: '/repo' }))
  expect(tabs.refreshFromDisk).not.toHaveBeenCalled()
})

it('reports a pruned baseline as stale without a generic error toast', async () => {
  const changes = {
    snapshot: { worktree: 'tree-start', index: 'tree-index', afterWorktree: 'end', afterIndex: 'index-end' },
    files: [{ path: 'a.ts', status: 'M' as const, additions: 1, deletions: 0, binary: false }],
    additions: 1,
    deletions: 0,
    truncated: false,
  }
  api.gitTurnRevert.mockRejectedValueOnce({ code: 'git.turnSnapshotMissing', params: {} })
  expect(await useGit.getState().revertTurnChanges('/repo', changes)).toBe('stale')
  expect(ui.toast).not.toHaveBeenCalled()
  expect(useGit.getState().busy).toBeNull()
})

it('uses the effective project identity by default regardless of legacy source flags', () => {
  useGit.setState({ identities: { '/repo': { global: { name: 'Global', email: 'g@example.invalid' }, effective: { name: 'Project', email: 'p@example.invalid' }, useGlobal: true } } })
  expect(commitIdentity('/repo')?.name).toBe('Project')
  useGit.setState({ identities: { '/repo': { ...useGit.getState().identities['/repo'], useGlobal: false } } })
  expect(commitIdentity('/repo')?.name).toBe('Project')
  useGit.getState().setTemporaryIdentity('/repo', { name: 'Temp', email: 't@example.invalid' })
  expect(commitIdentity('/repo')?.name).toBe('Temp')
  useGit.getState().forget('/repo')
  expect(useGit.getState().identities['/repo']).toBeUndefined()
  expect(useGit.getState().temporaryIdentity).toBeNull()
  useGit.getState().reset()
  expect(useGit.getState().temporaryIdentity).toBeNull()
})
it('includes temporary identity in commit options without persisting it', async () => {
  useGit.getState().setTemporaryIdentity('/repo', { name: 'Temp', email: 't@example.invalid' })
  await useGit.getState().commit('/repo', 'message', { amend: true, skipHooks: true })
  expect(api.gitCommit).toHaveBeenCalledWith('/repo', 'message', { amend: true, skipHooks: true, identity: { name: 'Temp', email: 't@example.invalid' }, resetAuthor: true })
})
it('shares identity reads and discards stale replies after a forced reload', async () => {
  const old = deferred<unknown>()
  const current = { useGlobal: true, global: {}, effective: {} }
  api.gitIdentity.mockReturnValueOnce(old.promise).mockResolvedValueOnce(current)
  const first = useGit.getState().loadIdentity('/repo')
  const second = useGit.getState().loadIdentity('/repo')
  expect(api.gitIdentity).toHaveBeenCalledOnce()
  await useGit.getState().loadIdentity('/repo', true)
  old.resolve({ useGlobal: false })
  await Promise.all([first, second])
  expect(useGit.getState().identities['/repo']).toBe(current)
})

it('consumes older scheduled edits but preserves changes during a status read', async () => {
  vi.useFakeTimers()
  try {
    const git = useGit.getState()
    const slow = deferred<GitStatus>()
    api.gitStatus.mockReturnValueOnce(slow.promise)
    git.scheduleRefresh('/repo')
    const first = git.refresh('/repo', true)
    await vi.advanceTimersByTimeAsync(400)
    slow.resolve(status())
    await first
    expect(api.gitStatus).toHaveBeenCalledOnce()
    const waiting = deferred<GitStatus>()
    api.gitStatus.mockReturnValueOnce(waiting.promise)
    git.scheduleRefresh('/repo')
    const read = git.refresh('/repo', true)
    git.scheduleRefresh('/repo')
    waiting.resolve(status())
    await read
    await vi.advanceTimersByTimeAsync(400)
    expect(api.gitStatus).toHaveBeenCalledTimes(3)

    api.gitStatus.mockRejectedValueOnce(new Error('interrupted'))
    git.scheduleRefresh('/repo')
    await git.refresh('/repo', false, true)
    await vi.advanceTimersByTimeAsync(400)
    expect(api.gitStatus).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(400)
    expect(api.gitStatus).toHaveBeenCalledTimes(5)
  } finally {
    vi.useRealTimers()
  }
})

it('skips automatic status refresh when disabled but allows explicit refresh', async () => {
  useGit.setState({ preferences: { ...DEFAULT_GIT_PREFERENCES, autoRefresh: false } })
  await useGit.getState().refresh('/repo')
  expect(api.gitStatus).not.toHaveBeenCalled()
  await useGit.getState().refresh('/repo', true)
  expect(api.gitStatus).toHaveBeenCalledWith('/repo')
})

it('keeps a clean snapshot steady on focus and publishes external changes when they arrive', async () => {
  const manual = useGit.getState().refresh('/repo', true)
  expect(useGit.getState().loading['/repo']).toBe(true)
  await manual
  const clean = useGit.getState()
  const focus = clean.refresh(undefined, false, true)
  expect(useGit.getState().loading['/repo']).toBe(false)
  await focus
  expect(useGit.getState().statuses).toBe(clean.statuses)
  expect(useGit.getState().revisions).toBe(clean.revisions)
  expect(useGit.getState().loading).toBe(clean.loading)

  const changed = status({ untracked: [{ path: 'new.ts', status: '?' }] })
  api.gitStatus.mockResolvedValueOnce(changed)
  await clean.refresh(undefined, false, true)
  expect(useGit.getState().statuses['/repo']).toEqual(changed)
})

it('refreshes status for local events even while background polling is disabled', async () => {
  useGit.setState({ preferences: { ...DEFAULT_GIT_PREFERENCES, autoRefresh: false } })
  await useGit.getState().refresh('/repo', false, true)
  expect(api.gitStatus).toHaveBeenCalledWith('/repo')
})

it('schedules local refreshes while background polling is disabled', async () => {
  vi.useFakeTimers()
  try {
    useGit.setState({ preferences: { ...DEFAULT_GIT_PREFERENCES, autoRefresh: false } })
    useGit.getState().scheduleRefresh('/repo')
    await vi.advanceTimersByTimeAsync(350)
    expect(api.gitStatus).toHaveBeenCalledWith('/repo')
  } finally {
    vi.useRealTimers()
  }
})

it('reruns a queued local refresh after an in-flight read when polling is disabled', async () => {
  const first = deferred<GitStatus>()
  api.gitStatus.mockReturnValueOnce(first.promise).mockResolvedValueOnce(status())
  useGit.setState({ preferences: { ...DEFAULT_GIT_PREFERENCES, autoRefresh: false } })
  const running = useGit.getState().refresh('/repo', true)
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(1))
  await useGit.getState().refresh('/repo', false, true)
  first.resolve(status())
  await running
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(2))
})

it('updates ahead and behind after fetch without merging when not behind', async () => {
  api.gitStatus.mockResolvedValue(status({ behind: 0, ahead: 1 }))
  await useGit.getState().pull('/repo')
  expect(api.gitFetch).toHaveBeenCalledWith('/repo')
  expect(api.gitStatus).toHaveBeenCalledWith('/repo')
  expect(api.gitBranches).toHaveBeenCalledWith('/repo')
  expect(api.gitPull).not.toHaveBeenCalled()
  expect(useGit.getState().statuses['/repo']).toMatchObject({ behind: 0, ahead: 1 })
})

it('pulls only when the fetched branch is behind', async () => {
  api.gitStatus.mockResolvedValue(status({ behind: 1 }))
  await useGit.getState().pull('/repo')
  expect(api.gitFetch).toHaveBeenCalledWith('/repo')
  expect(api.gitPull).toHaveBeenCalledWith('/repo', null)
})

it('sync pulls when behind and skips the push once level with upstream', async () => {
  // The status bar only renders sync for a repo it already read; sync acts on that cached status
  useGit.setState({ statuses: { '/repo': status({ behind: 1 }) } })
  api.gitStatus.mockResolvedValue(status({ behind: 1 }))
  await useGit.getState().sync('/repo')
  expect(api.gitPull).toHaveBeenCalledWith('/repo', null)
  expect(api.gitPush).not.toHaveBeenCalled()
  expect(api.gitFetch).toHaveBeenCalledTimes(1)
})

it('sync pushes what stays ahead without pulling first', async () => {
  useGit.setState({ statuses: { '/repo': status({ ahead: 2 }) } })
  await useGit.getState().sync('/repo')
  expect(api.gitPush).toHaveBeenCalledWith('/repo')
  expect(api.gitPull).not.toHaveBeenCalled()
  expect(api.gitFetch).not.toHaveBeenCalled()
})

it('sync fetches quietly when the branch sits level with upstream', async () => {
  useGit.setState({ statuses: { '/repo': status() } })
  await useGit.getState().sync('/repo')
  expect(api.gitFetch).toHaveBeenCalledWith('/repo')
  expect(api.gitPull).not.toHaveBeenCalled()
  expect(api.gitPush).not.toHaveBeenCalled()
})

it('sync is a no-op while a merge is in progress', async () => {
  useGit.setState({ statuses: { '/repo': status({ operation: { kind: 'merge', label: 'Merge', canSkip: false }, behind: 1 }) } })
  await useGit.getState().sync('/repo')
  expect(api.gitFetch).not.toHaveBeenCalled()
  expect(api.gitPull).not.toHaveBeenCalled()
  expect(api.gitPush).not.toHaveBeenCalled()
})

it('reruns one coalesced status read and invalidates branches when the branch changed', async () => {
  const first = deferred<GitStatus>()
  api.gitStatus.mockReturnValueOnce(first.promise).mockResolvedValueOnce(status({
    branch: 'next', changes: [{ path: 'a.ts', status: 'M' }],
  }))
  useGit.setState({ branchesAt: { '/repo': 123 }, preferences: { ...DEFAULT_GIT_PREFERENCES, autoRefresh: true } })
  const running = useGit.getState().refresh('/repo', true)
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(1))
  await useGit.getState().refresh('/repo')
  first.resolve(status())
  await running
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(2))
  expect(useGit.getState().statuses['/repo']).toMatchObject({ branch: 'next', changes: [{ path: 'a.ts' }] })
  expect(useGit.getState().branchesAt['/repo']).toBe(0)
})

it('metadata operations keep editors untouched and do not recreate forgotten roots', async () => {
  const pending = deferred<string>()
  api.gitForcePush.mockReturnValue(pending.promise)
  const running = useGit.getState().forcePush('/repo')
  await vi.waitFor(() => expect(api.gitForcePush).toHaveBeenCalled())
  workspace.roots = []
  useGit.getState().forget('/repo')
  pending.resolve('done'); await running
  expect(api.gitStatus).not.toHaveBeenCalled()
  expect(api.gitBranches).not.toHaveBeenCalled()
  expect(tabs.refreshFromDisk).not.toHaveBeenCalled()
  expect(useGit.getState().busy).toBeNull()
})
it('selected discard preserves unselected changes and refreshes only restored files', async () => {
  const discardApi = vi.fn().mockResolvedValue({ restored: ['a.ts'], deleted: [], error: null })
  Object.assign(api, { gitDiscardChanges: discardApi })
  useGit.setState({ statuses: { '/repo': status({ changes: [{ path: 'a.ts', status: 'M' }, { path: 'b.ts', status: 'M' }] }) } })
  await useGit.getState().discardFiles('/repo', ['a.ts'])
  expect(discardApi).toHaveBeenCalledWith('/repo', ['a.ts'], [])
  expect(tabs.refreshFromDisk).toHaveBeenCalledWith('/repo', { force: true, paths: ['a.ts'] })
})
it('does not overwrite a dirty .gitignore when ignoring files', async () => {
  tabs.tabs = [{ id: 'ignore', root: '/repo', rel: '.gitignore', kind: 'file', dirty: true }]
  await useGit.getState().ignoreFiles('/repo', ['new.ts'])
  expect(api.gitIgnoreFiles).not.toHaveBeenCalled()
  expect(ui.toast).toHaveBeenCalledWith('git.ignoreDirty', 'info')
})

it('keeps project preferences isolated and clears them with the closed root', async () => {
  workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: true }, { id: '/other', name: 'Other', isGitRepo: true }]
  api.gitSetProjectPreferences.mockResolvedValue({ ...DEFAULT_GIT_PREFERENCES, autoRefresh: true })
  await useGit.getState().setProjectPreferences('/repo', { autoRefresh: true })
  expect(api.gitSetProjectPreferences).toHaveBeenCalledWith('/repo', { autoRefresh: true })
  expect(api.gitSetPreferences).not.toHaveBeenCalled()
  await useGit.getState().refresh('/other')
  expect(api.gitStatus).not.toHaveBeenCalled()
  await useGit.getState().refresh('/repo')
  expect(api.gitStatus).toHaveBeenCalledWith('/repo')
  useGit.getState().forget('/repo')
  expect(useGit.getState().projectPreferences['/repo']).toBeUndefined()
})

it('does not let an in-flight status response overwrite optimistic index mutations', async () => {
  const stale = deferred<GitStatus>()
  const write = deferred()
  api.gitStatus
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce(status({ staged: [{ path: 'a.ts', status: 'M' }] }))
  api.gitStage.mockReturnValueOnce(write.promise)

  const refreshPromise = useGit.getState().refresh('/repo', true)
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(1))

  const stagePromise = useGit.getState().stage('/repo', ['a.ts'])
  expect(useGit.getState().statuses['/repo'].staged).toEqual([{ path: 'a.ts', status: 'M' }])
  expect(useGit.getState().statuses['/repo'].changes).toEqual([])

  stale.resolve(status({ changes: [{ path: 'a.ts', status: 'M' }], staged: [] }))
  await refreshPromise
  expect(useGit.getState().loading['/repo']).toBe(false)
  expect(useGit.getState().statuses['/repo'].staged).toEqual([{ path: 'a.ts', status: 'M' }])
  expect(useGit.getState().statuses['/repo'].changes).toEqual([])

  write.resolve()
  await stagePromise
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(2))
  expect(useGit.getState().isIndexPending('/repo')).toBe(false)
})

it('deduplicates AM files on unstage and preserves A status / clears conflicts on stage', async () => {
  const unstageWrite = deferred()
  api.gitUnstage.mockReturnValueOnce(unstageWrite.promise)
  useGit.setState({
    statuses: {
      '/repo': status({
        staged: [{ path: 'new.ts', status: 'A' }],
        changes: [{ path: 'new.ts', status: 'M' }],
      }),
    },
  })

  const unstaging = useGit.getState().unstage('/repo', ['new.ts'])
  expect(useGit.getState().statuses['/repo'].staged).toEqual([])
  expect(useGit.getState().statuses['/repo'].changes).toEqual([])
  expect(useGit.getState().statuses['/repo'].untracked).toEqual([{ path: 'new.ts', status: '?' }])
  unstageWrite.resolve()
  await unstaging
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledTimes(1))

  const stageWrite = deferred()
  api.gitStage.mockReturnValueOnce(stageWrite.promise)
  useGit.setState({
    statuses: {
      '/repo': status({
        staged: [{ path: 'new.ts', status: 'A' }],
        changes: [{ path: 'new.ts', status: 'M' }],
        conflicts: [{ path: 'conf.ts', status: 'UU' }],
      }),
    },
  })

  const staging = useGit.getState().stage('/repo', ['new.ts', 'conf.ts'])
  expect(useGit.getState().statuses['/repo'].staged).toEqual([{ path: 'new.ts', status: 'A' }])
  expect(useGit.getState().statuses['/repo'].changes).toEqual([])
  expect(useGit.getState().statuses['/repo'].conflicts).toEqual([])
  stageWrite.resolve()
  await staging
})

it('reconciles queued index refreshes once the exclusive busy lock clears', async () => {
  const write = deferred()
  api.gitStage.mockReturnValueOnce(write.promise)
  const staging = useGit.getState().stage('/repo', ['a.ts'])
  useGit.getState().setBusy('other')

  write.resolve()
  await staging
  expect(api.gitStatus).not.toHaveBeenCalled()

  useGit.getState().setBusy(null)
  await vi.waitFor(() => expect(api.gitStatus).toHaveBeenCalledOnce())
})

it('schedules one bounded retry after a transient status error', async () => {
  vi.useFakeTimers()
  try {
    api.gitStatus
      .mockResolvedValueOnce(status({ error: 'index.lock' }))
      .mockResolvedValueOnce(status({ error: 'index.lock' }))
      .mockResolvedValueOnce(status({ changes: [{ path: 'b.ts', status: 'M' }] }))

    await useGit.getState().refresh('/repo', false, true)
    expect(api.gitStatus).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1500)
    expect(api.gitStatus).toHaveBeenCalledTimes(2)

    // Still failing on retry: bounded to one retry per error streak.
    await vi.advanceTimersByTimeAsync(5000)
    expect(api.gitStatus).toHaveBeenCalledTimes(2)

    // Once a clean status arrives, the retry streak resets.
    await useGit.getState().refresh('/repo', false, true)
    expect(api.gitStatus).toHaveBeenCalledTimes(3)
    expect(useGit.getState().statuses['/repo'].changes).toEqual([{ path: 'b.ts', status: 'M' }])
  } finally {
    vi.useRealTimers()
  }
})

it('advances repository and graph revisions only for the state each one tracks', async () => {
  useGit.setState({ statuses: { '/repo': status() }, revisions: { '/repo': 2 }, historyRevisions: { '/repo': 1 } })
  api.gitStatus.mockResolvedValue(status({ head: 'def' }))
  await useGit.getState().refresh('/repo', false, true)
  expect(useGit.getState().revisions['/repo']).toBe(3)
  // HEAD moved, so commit history must reload too.
  expect(useGit.getState().historyRevisions['/repo']).toBe(2)

  await useGit.getState().refresh('/repo', true)
  expect(useGit.getState().revisions['/repo']).toBe(4)
  expect(useGit.getState().historyRevisions['/repo']).toBe(2)

  useGit.getState().touchRepo('/repo')
  expect(useGit.getState().revisions['/repo']).toBe(5)
  expect(useGit.getState().historyRevisions['/repo']).toBe(2)

  useGit.getState().touchRepo('/repo', true)
  expect(useGit.getState().revisions['/repo']).toBe(6)
  expect(useGit.getState().historyRevisions['/repo']).toBe(3)

  useGit.getState().forget('/repo')
  expect(useGit.getState().revisions['/repo']).toBeUndefined()
  expect(useGit.getState().historyRevisions['/repo']).toBeUndefined()
  useGit.getState().reset()
  expect(useGit.getState().revisions).toEqual({})
})

const renameTurn = {
  snapshot: { worktree: 'base', afterWorktree: 'end', index: 'index', afterIndex: 'index-end' },
  files: [{ path: 'new.ts', oldPath: 'old.ts', status: 'R' as const, additions: 0, deletions: 0, binary: false }],
  additions: 0, deletions: 0, truncated: false,
}

it.each(['old.ts', 'new.ts'])('blocks an unsaved buffer on either rename path after draining saves (%s)', async rel => {
  const resume = vi.fn()
  tabs.suspend.mockImplementationOnce(async () => {
    tabs.tabs = [{ root: '/repo', rel, dirty: true }]
    return resume
  })
  expect(await useGit.getState().revertTurnChanges('/repo', renameTurn)).toBe('error')
  expect(api.gitTurnRevert).not.toHaveBeenCalled()
  expect(ui.toast).toHaveBeenCalledWith('agent.changes.unsaved', 'error')
  expect(resume).toHaveBeenCalled()
  expect(useGit.getState().busy).toBeNull()
})

it('rechecks turn ownership after save suspension and requires both snapshots', async () => {
  const revert = useGit.getState().revertTurnChanges
  expect(await revert('/repo', renameTurn, () => false)).toBe('error')
  expect(await revert('/repo', { ...renameTurn, snapshot: { worktree: 'old' } })).toBe('stale')
  expect(api.gitTurnRevert).not.toHaveBeenCalled()
  expect(useGit.getState().busy).toBeNull()
})

it('pins task ownership through save suspension and reconciles only the selected restored file', async () => {
  const file = { path: 'a.ts', status: 'M' as const, additions: 1, deletions: 1, binary: false }
  const range = { turns: [renameTurn, { ...renameTurn, files: [file] }] }
  const restore = useGit.getState().revertTaskChanges
  const changed = vi.fn().mockReturnValueOnce(true).mockReturnValue(false)
  expect(await restore('/repo', range, file, changed, undefined, 'preview')).toBe('error')
  expect(await restore('/repo', { ...range, incomplete: true }, file, () => true, undefined, 'preview')).toBe('error')
  expect(await restore('/repo', range, file, () => true, [0], '')).toBe('error')
  expect(api.gitTaskRevert).not.toHaveBeenCalled()
  api.gitTaskRevert.mockResolvedValueOnce({ restored: ['a.ts'], deleted: [], skipped: [], error: null })
  expect(await restore('/repo', range, file, () => true, [0, 2], 'preview')).toBe('ok')
  expect(api.gitTaskRevert).toHaveBeenCalledWith('/repo', range, file, [0, 2], 'preview')
  expect(tabs.refreshFromDisk).toHaveBeenCalledWith('/repo', { force: true, paths: ['a.ts'] })
  expect(api.gitTurnRevert).not.toHaveBeenCalled()
})

const pullRange = { before: 'before', after: 'after', upstream: 'incoming', branch: 'main' }
const pulled = { range: pullRange, commitCount: 1, fileCount: 2,
  commits: [{ sha: 'incoming', subject: 'fix: issue' }], files: ['a', 'b'] }

it('reads the pinned pull range after releasing the worktree lock and forgets the result with its root', async () => {
  api.gitStatus.mockResolvedValue(status({ behind: 1 }))
  api.gitPull.mockResolvedValueOnce({ range: pullRange, output: 'raw merge log' })
  api.gitPullSummary.mockImplementationOnce(async () => {
    expect(useGit.getState().busy).toBeNull()
    expect(dispatchGitActionOperation).toHaveBeenCalledWith(expect.objectContaining({
      root: '/repo', condition: 'PULL', branches: ['main'],
    }))
    return pulled
  })
  await useGit.getState().pull('/repo')
  expect(api.gitPullSummary).toHaveBeenCalledWith('/repo', pullRange)
  expect(useGit.getState().pullSummaries['/repo']).toEqual(pulled)
  expect(ui.toast).toHaveBeenCalledWith('git.pullSummary.counts', 'success')
  useGit.getState().forget('/repo')
  expect(useGit.getState().pullSummaries).toEqual({})
})

it('keeps successful branch pulls successful if summary reads fail', async () => {
  api.gitPullBranch.mockResolvedValueOnce({ range: { ...pullRange, branch: 'feature' }, output: '' })
  api.gitPullSummary.mockRejectedValueOnce(new Error('history pruned'))
  expect(await useGit.getState().pullBranch('/repo', { name: 'feature', kind: 'local' })).toBe(true)
  expect(dispatchGitActionOperation).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    root: '/repo', condition: 'PULL', branches: ['feature'],
  }))
  expect(ui.toast).toHaveBeenCalledWith('git.pullSummary.unavailable', 'info')
  expect(ui.showGitFailure).not.toHaveBeenCalled()
})

it('discards late summary results after a newer pull finishes', async () => {
  const first = deferred<typeof pulled>()
  api.gitPullBranch.mockResolvedValue({ range: pullRange, output: '' })
  api.gitPullSummary.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ...pulled, fileCount: 7 })
  const target = { name: 'main', kind: 'local' as const }
  const old = useGit.getState().pullBranch('/repo', target)
  await vi.waitFor(() => expect(api.gitPullSummary).toHaveBeenCalledOnce())
  await useGit.getState().pullBranch('/repo', target)
  first.resolve(pulled)
  await old
  expect(useGit.getState().pullSummaries['/repo'].fileCount).toBe(7)
})

it.each([
  ['origin/main', 'git.pullSummary.current', 'success'],
  ['', 'error.git.noUpstream', 'info'],
])('distinguishes a zero-count pull for upstream "%s"', async (upstream, key, kind) => {
  api.gitBranches.mockResolvedValueOnce({
    current: 'main', detached: false, branches: [{ name: 'main', current: true, kind: 'local', upstream }],
  })
  api.gitStatus.mockResolvedValue(status({ behind: 0 }))
  await useGit.getState().pull('/repo')
  expect(ui.toast).toHaveBeenCalledWith(key, kind)
  expect(dispatchGitActionOperation).toHaveBeenCalledTimes(upstream ? 1 : 0)
  expect(api.gitPull).not.toHaveBeenCalled()
  expect(api.gitPullSummary).not.toHaveBeenCalled()
})

it('skips focus and watcher status reads when Git integration is off', async () => {
  switches.gitEnabled = false
  try {
    api.gitStatus.mockClear()
    await useGit.getState().refresh('/repo', false, true)
    expect(api.gitStatus).not.toHaveBeenCalled()
  } finally {
    switches.gitEnabled = true
  }
})
