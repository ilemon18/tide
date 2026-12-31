// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { restorePanes, restoredTerminals, savePanes, saveTerminals, sessionPath } from './editorSessionProject'
import { flushUntitledDrafts, loadUntitledDrafts, saveUntitledDrafts, selectUntitledOwner } from './untitledDrafts'
import type { Tab, TabGroup } from '../store/tabs'
import type { TerminalTab } from '../store/terminal'
import type { ProjectLayout } from './ipc'
import { forgetScrollForTab, recallScroll, rememberScroll } from '../editor/scrollMemory'

const root = '/repo'
const tabs = [
  { id: 'one', kind: 'file', root, rel: 'src/one.ts' },
  { id: 'two', kind: 'file', root, rel: 'src/two.ts' },
  { id: 'chat:c', kind: 'chat', root },
  { id: 'outside', kind: 'file', root, rel: '', external: true },
  { id: 'other', kind: 'file', root: '/other', rel: 'src/one.ts' },
] as Tab[]
const groups: TabGroup[] = [
  { id: 'primary', order: ['two', 'one'], activeId: 'two' },
  { id: 'secondary', order: ['one', 'chat:c'], activeId: 'chat:c' },
]
const layout: ProjectLayout = {
  panes: savePanes(root, tabs, groups), orientation: 'column', ratio: 0.6, focus: 'secondary', expanded: [],
}

afterEach(() => {
  localStorage.clear()
  selectUntitledOwner(null, true)
  vi.useRealTimers()
})

it('restores a mirrored file, both selections and the active conversation without authorizing new tabs', () => {
  expect(restorePanes(root, layout, tabs, [])).toEqual({
    groups, activeGroupId: 'secondary', activeId: 'chat:c', splitOrientation: 'column',
  })
  const surviving = restorePanes(root, layout, [tabs[1], tabs[3], tabs[4]], [
    { id: 'primary', order: ['two', 'outside'], activeId: 'outside' },
  ])
  expect(surviving?.groups).toEqual([{ id: 'primary', order: ['two', 'outside'], activeId: 'two' }])
  expect(surviving?.splitOrientation).toBeNull()
  expect(restorePanes('/other', layout, tabs.slice(0, 3), [])).toBeUndefined()
})

it('keeps the two reading positions of a mirrored file independent', () => {
  rememberScroll('primary:one', 10)
  rememberScroll('secondary:one', 80)
  const panes = savePanes(root, tabs, groups)
  forgetScrollForTab('one')
  restorePanes(root, { ...layout, panes }, tabs, [])
  expect(recallScroll('primary:one')?.top).toBe(10)
  expect(recallScroll('secondary:one')?.top).toBe(80)
  forgetScrollForTab('one')
})

it('restores only project-relative startup directories and never copies commands, output or PTY identity', () => {
  const terminal = { id: 'task', root, rel: 'frontend', ptyId: 'live', service: true, command: 'run a script', pinned: 'left' } as TerminalTab
  const saved = saveTerminals(root, [terminal, { ...terminal, root: '/other' }], 'task')!
  expect(saved).toEqual([{ rel: 'frontend', selected: true, pinned: 'left' }])
  const result = restoredTerminals(root, { ...layout, terminals: [
    ...saved, { rel: '../other', selected: true }, { rel: '/elsewhere', selected: true },
  ] })
  expect(result?.tabs).toHaveLength(1)
  expect(result?.tabs[0]).toMatchObject({ rel: 'frontend', root, ptyId: null, exited: true, restored: true })
  expect(result?.tabs[0]).not.toHaveProperty('command')
  expect(result?.activeId).toBe(result?.tabs[0].id)
  expect(sessionPath('C:/outside')).toBe(false)
})

it('isolates scratch text across worktrees and cancels a pending write on handoff', () => {
  vi.useFakeTimers()
  const original = [{ seq: 1, text: 'first' }]
  const other = [{ seq: 1, text: 'second' }]
  selectUntitledOwner(root, true)
  expect(flushUntitledDrafts(original)).toBe(true)
  saveUntitledDrafts([{ seq: 1, text: 'stale' }])
  selectUntitledOwner('/worktree', false)
  expect(loadUntitledDrafts()).toEqual([])
  expect(flushUntitledDrafts(other)).toBe(true)
  vi.runAllTimers()
  expect(loadUntitledDrafts()).toEqual(other)
  selectUntitledOwner(root, false)
  expect(loadUntitledDrafts()).toEqual(original)
  flushUntitledDrafts([])
  expect(loadUntitledDrafts()).toEqual([])
  selectUntitledOwner('/worktree', true)
  expect(loadUntitledDrafts()).toEqual(other)
})
