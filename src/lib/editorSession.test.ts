// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { useTabs, type Tab } from '../store/tabs'
import { useSettings } from '../store/settings'
import { api } from './ipc'
import { armEditorSession, installEditorSession, restoreEditorSession } from './editorSession'
import { checkpoint, readRecovery, setRecoveryWriter } from './editorRecovery'

vi.mock('./ipc', () => ({ api: { saveOpenTabs: vi.fn().mockResolvedValue(undefined) } }))
vi.mock('../i18n', () => ({ t: (key: string) => key }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: vi.fn() }) } }))
vi.mock('../store/workspace', () => ({
  IS_PRIMARY_WINDOW: true,
  useWorkspace: { getState: () => ({ roots: [{ id: '/repo' }] }), subscribe: vi.fn() },
}))
vi.mock('../store/terminal', async () => {
  const { createStore } = await import('zustand/vanilla')
  return { useTerminal: createStore(() => ({ tabs: [], activeId: null })) }
})
vi.mock('../store/settings', async () => {
  const { createStore } = await import('zustand/vanilla')
  return { useSettings: createStore(() => ({ editorRecovery: true })) }
})
vi.mock('../store/tabs', async () => {
  const { createStore } = await import('zustand/vanilla')
  return {
    collectUntitledDrafts: () => [],
    recoveryDocument: () => 'current text',
    useTabs: createStore(() => ({
      tabs: [], groups: [], activeId: null, cursors: {}, openUntitled: vi.fn(), activate: vi.fn(), restoreOpenTabs: vi.fn(),
    })),
  }
})

afterEach(() => {
  setRecoveryWriter()
  vi.useRealTimers()
  localStorage.clear()
})

it('restores tabs from the startup snapshot only for the current project', async () => {
  const session = {
    roots: ['/repo'], activeRoot: '/repo', lastWorkspace: '/repo', recent: [],
    openRoot: '/repo', activeTab: 'a.ts', tabs: [{ rel: 'a.ts', line: 2, col: 1 }],
  }
  const restore = useTabs.getState().restoreOpenTabs
  await restoreEditorSession({ ...session, openRoot: '/other' })
  expect(restore).not.toHaveBeenCalled()
  await restoreEditorSession(session)
  expect(restore).toHaveBeenCalledExactlyOnceWith('/repo', session.tabs, 'a.ts', undefined)
})

it('arms after startup, recovers copies and checkpoints cursor-only changes past the tab limit', () => {
  vi.useFakeTimers()
  const root = '/repo'
  const tabs: Tab[] = Array.from({ length: 25 }, (_, i) => ({
    kind: 'file', id: String(i), name: String(i), root, rel: i + '.ts', dirty: false, readOnly: false,
    pinned: i === 22, wordWrap: false, temporary: false, tier: 'full', mtime: 0,
  }))
  const selected = tabs.at(-1)!
  checkpoint(root, [{ ...tabs[0], dirty: true }], null, () => 'prior text')
  installEditorSession()
  useTabs.setState({ tabs, activeId: selected.id, groups: [
    { id: 'primary', activeId: selected.id, order: ['22', '2', '1', '0', ...tabs.slice(3).filter(tab => !tab.pinned).map(tab => tab.id)] },
    { id: 'secondary', activeId: '1', order: ['1'] },
  ] })
  vi.runAllTimers()
  expect(api.saveOpenTabs).not.toHaveBeenCalled()
  expect(useTabs.getState().openUntitled).not.toHaveBeenCalled()
  armEditorSession()
  expect(useTabs.getState().openUntitled).toHaveBeenCalledExactlyOnceWith({
    text: 'prior text', recoveredFrom: { root, rel: '0.ts' },
  })
  useTabs.setState({ cursors: { [selected.id]: { line: 5, col: 4 } } })
  vi.advanceTimersByTime(1000)
  useTabs.setState({ cursors: { [selected.id]: { line: 9, col: 3 } } })
  vi.advanceTimersByTime(200)
  expect(api.saveOpenTabs).toHaveBeenCalledExactlyOnceWith(root, expect.arrayContaining([
    { rel: selected.rel, line: 9, col: 3, pinned: false, wordWrap: false },
  ]), selected.rel, expect.objectContaining({ panes: expect.any(Array) }))
  const saved = vi.mocked(api.saveOpenTabs).mock.calls[0][1]
  expect(saved.slice(0, 3).map(tab => tab.rel)).toEqual(['22.ts', '2.ts', '1.ts'])
  expect(saved[0].pinned).toBe(true)
  expect(saved.filter(tab => tab.rel === '1.ts')).toHaveLength(1)
  useSettings.setState({ editorRecovery: false })
  expect(readRecovery(root)).toEqual([])
})
