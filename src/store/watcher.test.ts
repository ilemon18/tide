import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FsChanged } from '../lib/ipc'

const mocks = vi.hoisted(() => ({
  listen: vi.fn(), refreshTree: vi.fn(), refreshDirs: vi.fn(), scheduleRefresh: vi.fn(),
  isIndexPending: vi.fn(() => false), invalidateVerifications: vi.fn(),
  invalidateBranches: vi.fn(), touchRepo: vi.fn(), invalidateChain: vi.fn(), invalidateIndex: vi.fn(), refreshFromDisk: vi.fn(),
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('./agentVerification', () => ({ invalidateVerifications: mocks.invalidateVerifications }))
vi.mock('./workspace', () => ({ useWorkspace: { getState: () => workspace } }))
vi.mock('./git', () => ({ useGit: { getState: () => mocks } }))
vi.mock('./tabs', () => ({ useTabs: { getState: () => mocks } }))
vi.mock('./folderChain', () => ({ useFolderChain: { getState: () => ({ invalidate: mocks.invalidateChain }) } }))
vi.mock('./fileIndex', () => ({
  useFileIndex: { getState: () => ({ byRoot: { '/repo': { files: ['src/one'] } }, invalidate: mocks.invalidateIndex }) },
  indexHasFile: (_index: unknown, rel: string) => rel === 'src/one',
}))
const workspace = {
  roots: [{ id: '/repo', isGitRepo: true, tree: {
    '': { entries: [] },
    src: { entries: [
      { path: 'src/one', isDir: false, isSymlink: false },
      { path: 'src/link', isDir: false, isSymlink: true },
      { path: 'src/dir', isDir: true, isSymlink: false },
    ] },
  } }],
  refreshTree: mocks.refreshTree, refreshDirs: mocks.refreshDirs,
}
let emit: (payload: FsChanged) => void
let watcher: typeof import('./watcher')
beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  vi.clearAllMocks()
  mocks.isIndexPending.mockReturnValue(false)
  mocks.refreshDirs.mockResolvedValue(undefined)
  mocks.refreshTree.mockResolvedValue(undefined)
  mocks.refreshFromDisk.mockResolvedValue(undefined)
  mocks.listen.mockImplementation(async (_name, callback) => {
    emit = (payload) => callback({ payload })
    return () => {}
  })
  watcher = await import('./watcher')
  await watcher.setupFsEvents()
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })
const event = (patch: Partial<FsChanged> = {}): FsChanged => ({
  root: '/repo', git: true, worktree: false, paths: [], rescan: false, ignoreChanged: false, ...patch,
})

it('refreshes Git and diff state without touching the tree for add/commit metadata', async () => {
  emit(event())
  expect(mocks.scheduleRefresh).toHaveBeenCalledWith('/repo')
  expect(mocks.touchRepo).toHaveBeenCalledWith('/repo', true)
  expect(mocks.invalidateBranches).toHaveBeenCalledWith('/repo')
  expect(mocks.refreshTree).not.toHaveBeenCalled()
  expect(mocks.refreshDirs).not.toHaveBeenCalled()
  expect(mocks.invalidateChain).not.toHaveBeenCalled()
  expect(mocks.invalidateIndex).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(400)
  expect(mocks.refreshFromDisk).toHaveBeenCalledWith('/repo', undefined)
})

it('invalidates preview images only for worktree changes and rescans', async () => {
  const { subscribeMarkdownImages } = await import('../editor/markdownDocs')
  const refresh = vi.fn()
  const stop = subscribeMarkdownImages(refresh)
  try {
    emit(event())
    expect(refresh).not.toHaveBeenCalled()
    emit(event({ worktree: true, paths: ['src/icon.png'] }))
    expect(refresh).toHaveBeenCalledWith('/repo', ['src/icon.png'])
    emit(event({ rescan: true }))
    expect(refresh).toHaveBeenLastCalledWith('/repo', undefined)
  } finally {
    stop()
  }
})

it('refreshes Git and open files without directory reads for content-only saves', async () => {
  emit(event({ git: false, worktree: true, contentOnly: true, paths: ['src/one'] }))
  expect(mocks.refreshDirs).not.toHaveBeenCalled()
  expect(mocks.refreshTree).not.toHaveBeenCalled()
  expect(mocks.scheduleRefresh).toHaveBeenCalledWith('/repo')
  await vi.advanceTimersByTimeAsync(400)
  expect(mocks.refreshFromDisk).toHaveBeenCalledWith('/repo', { paths: ['src/one'] })
  expect(mocks.touchRepo).toHaveBeenCalledWith('/repo', false)
})

it.each(['src/new', 'src/link', 'src/dir'])('refreshes uncertain content events for %s', path => {
  emit(event({ git: false, worktree: true, contentOnly: true, paths: ['src/one', path] }))
  expect(mocks.refreshDirs).toHaveBeenCalledWith('/repo', ['src'], { quiet: true })
})

it('skips the duplicate Git status while an optimistic index queue owns the refresh', () => {
  mocks.isIndexPending.mockReturnValue(true)
  emit(event())
  expect(mocks.scheduleRefresh).not.toHaveBeenCalled()
})

it('refreshes affected directories when Git and worktree changes share a batch', async () => {
  emit(event({ worktree: true, paths: ['src/one'] }))
  await Promise.resolve()
  expect(mocks.refreshDirs).toHaveBeenCalledWith('/repo', ['src'], { quiet: true })
  expect(mocks.refreshTree).not.toHaveBeenCalled()
  expect(mocks.invalidateChain).toHaveBeenCalledWith('/repo', 'src')
  expect(mocks.invalidateIndex).not.toHaveBeenCalled()
})

it.each([
  { rescan: true }, { ignoreChanged: true }, { worktree: true, paths: ['src/.gitignore'] },
])('uses a full refresh for incomplete batches or changed ignore rules: %j', (patch) => {
  emit(event(patch))
  expect(mocks.refreshTree).toHaveBeenCalledWith('/repo', { quiet: true })
  expect(mocks.invalidateIndex).toHaveBeenCalledWith('/repo')
})

it('suppresses fetch metadata but still processes worktree changes and loss signals', () => {
  watcher.beginGitMetadataTransition('/repo')
  emit(event())
  expect(mocks.scheduleRefresh).not.toHaveBeenCalled()
  emit(event({ worktree: true, paths: ['src/one'] }))
  expect(mocks.refreshDirs).toHaveBeenCalledTimes(1)
  emit(event({ rescan: true }))
  expect(mocks.refreshTree).toHaveBeenCalledTimes(1)
})

it('keeps branch-transition suppression but never suppresses a rescan', () => {
  watcher.beginBranchTransition('/repo')
  emit(event())
  expect(mocks.scheduleRefresh).not.toHaveBeenCalled()
  emit(event({ rescan: true }))
  expect(mocks.refreshTree).toHaveBeenCalledWith('/repo', { quiet: true })
})

it('merges mixed worktree batches during checkout and processes them after its debounce tail', async () => {
  watcher.beginBranchTransition('/repo')
  emit(event({ worktree: true, paths: ['src/one'] }))
  emit(event({ worktree: true, paths: ['new.ts'] }))
  expect(mocks.refreshDirs).not.toHaveBeenCalled()
  watcher.endBranchTransition('/repo')
  await vi.advanceTimersByTimeAsync(800)
  expect(mocks.refreshDirs).toHaveBeenCalledWith('/repo', ['src', ''], { quiet: true })
  expect(mocks.invalidateIndex).toHaveBeenCalledWith('/repo')
  await vi.advanceTimersByTimeAsync(400)
  expect(mocks.refreshFromDisk).toHaveBeenCalledWith('/repo', { paths: ['src/one', 'new.ts'] })
})

it('processes ignore rule changes even during a branch transition', () => {
  watcher.beginBranchTransition('/repo')
  emit(event({ ignoreChanged: true }))
  expect(mocks.refreshTree).toHaveBeenCalledWith('/repo', { quiet: true })
})

it('reconciles pure .git events that arrive during a branch or metadata grace tail', async () => {
  watcher.beginBranchTransition('/repo')
  watcher.endBranchTransition('/repo')
  emit(event())
  expect(mocks.scheduleRefresh).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(800)
  expect(mocks.scheduleRefresh).toHaveBeenCalledTimes(1)
  expect(mocks.invalidateBranches).toHaveBeenCalledTimes(1)
  expect(mocks.refreshTree).not.toHaveBeenCalled()

  mocks.scheduleRefresh.mockClear()
  mocks.invalidateBranches.mockClear()

  watcher.beginGitMetadataTransition('/repo')
  watcher.endGitMetadataTransition('/repo')
  emit(event())
  expect(mocks.scheduleRefresh).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(800)
  expect(mocks.scheduleRefresh).toHaveBeenCalledTimes(1)
  expect(mocks.invalidateBranches).toHaveBeenCalledTimes(1)
  expect(mocks.refreshTree).not.toHaveBeenCalled()
})

it('refreshes cached descendants in one batch without matching sibling name prefixes', async () => {
  const root = workspace.roots[0]
  const previous = root.tree
  const extra = ['tools', 'src/pkg', 'src/pkg/nested', 'src/pkg2']
  root.tree = { ...previous, ...Object.fromEntries(extra.map(dir => [dir, { entries: [] }])) }
  try {
    emit(event({ git: false, worktree: true, paths: ['src/pkg', 'src/pkg', 'tools/x'] }))
    await Promise.resolve()
    const affected = ['src', 'tools', 'src/pkg', 'src/pkg/nested']
    expect(mocks.invalidateChain).toHaveBeenCalledTimes(1)
    expect(mocks.invalidateChain).toHaveBeenCalledWith('/repo', new Set(affected))
    expect(mocks.refreshDirs).toHaveBeenCalledTimes(1)
    expect(mocks.refreshDirs).toHaveBeenCalledWith('/repo', affected, { quiet: true })
    expect(mocks.refreshTree).not.toHaveBeenCalled()
  } finally {
    root.tree = previous
  }
})

it('invalidates project checks for worktree edits and rescans, including during branch transitions', () => {
  emit(event())
  expect(mocks.invalidateVerifications).not.toHaveBeenCalled()
  emit(event({ git: false, worktree: true, paths: ['src/one'] }))
  expect(mocks.invalidateVerifications).toHaveBeenCalledExactlyOnceWith('/repo')
  emit(event({ rescan: true }))
  watcher.beginBranchTransition('/repo')
  emit(event({ worktree: true, paths: ['src/one'] }))
  expect(mocks.invalidateVerifications).toHaveBeenCalledTimes(3)
  watcher.endBranchTransition('/repo')
})
