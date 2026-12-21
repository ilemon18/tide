import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setMemoryProfile } from './memoryBudget'

const mocks = vi.hoisted(() => ({
  trimEditorStates: vi.fn(),
  clearImportCache: vi.fn(),
  clearCompletionCache: vi.fn(),
  reclaimAgentMemory: vi.fn(),
  dropBlameCache: vi.fn(),
  dropOtherTabs: vi.fn(),
  clearCommitDetails: vi.fn(),
  forgetIndex: vi.fn(),
  resetChains: vi.fn(),
  trimChains: vi.fn(),
  dropResults: vi.fn(),
  trimTerminalBacklogs: vi.fn(),
  pruneCaches: vi.fn(),
  tabs: {
    tabs: [{ id: 'file:/repo', kind: 'file', external: false, root: '/repo', rel: 'src/a.ts' }],
    activeId: 'file:/repo',
  },
  roots: [{ id: '/repo' }],
}))

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ onFocusChanged: vi.fn().mockResolvedValue(() => {}) }) }))
vi.mock('../editor/stateCache', () => ({ trimEditorStates: mocks.trimEditorStates }))
vi.mock('../editor/importLinks', () => ({ clearImportCache: mocks.clearImportCache }))
vi.mock('../editor/smartComplete', () => ({ clearCompletionCache: mocks.clearCompletionCache }))
vi.mock('../store/agent', () => ({ reclaimAgentMemory: mocks.reclaimAgentMemory }))
vi.mock('../store/blame', () => ({ dropBlameCache: mocks.dropBlameCache, useBlame: { getState: () => ({ dropOtherTabs: mocks.dropOtherTabs }) } }))
vi.mock('../store/commitHover', () => ({ clearCommitDetails: mocks.clearCommitDetails }))
vi.mock('../store/fileIndex', () => ({ useFileIndex: { getState: () => ({ forget: mocks.forgetIndex }) } }))
vi.mock('../store/folderChain', () => ({
  useFolderChain: { getState: () => ({ reset: mocks.resetChains, trim: mocks.trimChains }) },
}))
vi.mock('../store/search', () => ({ useSearch: { getState: () => ({ dropResults: mocks.dropResults }) } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => mocks.tabs } }))
vi.mock('../store/terminal', () => ({ trimTerminalBacklogs: mocks.trimTerminalBacklogs }))
vi.mock('../store/workspace', () => ({
  useWorkspace: { getState: () => ({ roots: mocks.roots, pruneCaches: mocks.pruneCaches }) },
}))

import { onMemoryReclaim, reclaimMemory } from './memory'

beforeEach(() => {
  vi.clearAllMocks()
  setMemoryProfile('normal')
})

describe('reclaimMemory', () => {
  it('keeps visible search, tree and documents while tightening an active profile', () => {
    setMemoryProfile('light')
    reclaimMemory('profile')
    expect(mocks.trimEditorStates).not.toHaveBeenCalled()
    expect(mocks.dropResults).not.toHaveBeenCalled()
    expect(mocks.resetChains).not.toHaveBeenCalled()
    expect(mocks.trimChains).toHaveBeenCalledOnce()
    expect(mocks.trimTerminalBacklogs).toHaveBeenCalledOnce()
    expect(mocks.pruneCaches).toHaveBeenCalledWith(undefined)
    expect(mocks.reclaimAgentMemory).toHaveBeenCalledWith('profile')
  })

  it('drops documents and visible caches on hidden while preserving the active file chain', () => {
    setMemoryProfile('light')
    const listener = vi.fn()
    const stop = onMemoryReclaim(listener)
    reclaimMemory('hidden')
    stop()
    expect(listener).toHaveBeenCalledWith('hidden')
    expect(mocks.trimEditorStates).toHaveBeenCalledWith('file:/repo')
    expect(mocks.dropResults).toHaveBeenCalledOnce()
    expect(mocks.forgetIndex).toHaveBeenCalledWith('/repo')
    expect(mocks.resetChains).toHaveBeenCalledOnce()
    expect(mocks.pruneCaches).toHaveBeenCalledWith({ collapse: true, keepRoot: '/repo', keepRel: 'src/a.ts' })
    expect(mocks.reclaimAgentMemory).toHaveBeenCalledWith('hidden')
  })

  it('keeps editor state on idle and trims only rebuildable caches', () => {
    const listener = vi.fn()
    const stop = onMemoryReclaim(listener)
    reclaimMemory('idle')
    stop()
    expect(listener).toHaveBeenCalledWith('idle')
    expect(mocks.trimEditorStates).not.toHaveBeenCalled()
    expect(mocks.dropResults).not.toHaveBeenCalled()
    expect(mocks.trimChains).toHaveBeenCalledOnce()
    expect(mocks.reclaimAgentMemory).toHaveBeenCalledWith('idle')
  })
})
