// @vitest-environment jsdom
import { EditorState } from '@codemirror/state'
import { history, undoDepth } from '@codemirror/commands'
import { afterEach, expect, it, vi } from 'vitest'
import { palettes } from '../theme/palettes'
import * as cmTheme from '../theme/cmTheme'
import { budget } from '../lib/memoryBudget'
import { signals } from './signals'
import { mirrorKey } from './stateKeys'
import { enforceEditorBudget, cacheEditorState, createFileState, dropEditorState, getEditorState, currentThemeExtension, setEditorLook, themeCompartment, gitEditCompartment, gitEditLock } from './stateCache'

afterEach(() => { vi.restoreAllMocks(); setEditorLook(palettes.tide, 13, 'jetbrains') })
it('reconfigures weight and italic without losing dirty text or undo history', () => {
  const build = vi.spyOn(cmTheme, 'buildEditorTheme')
  setEditorLook(palettes.tide, 13, 'fira', 400, false)
  const initial = currentThemeExtension()
  expect(currentThemeExtension()).toBe(initial)
  let state = EditorState.create({ doc: 'original', extensions: [history(), themeCompartment.of(initial)] })
  state = state.update({ changes: { from: 0, insert: 'edited ' } }).state
  setEditorLook(palettes.tide, 13, 'fira', 700, true)
  const styled = currentThemeExtension()
  expect(styled).not.toBe(initial)
  expect(build).toHaveBeenLastCalledWith(palettes.tide, expect.objectContaining({ fontWeight: 700, fontItalic: true }))
  state = state.update({ effects: themeCompartment.reconfigure(styled) }).state
  expect(state.doc.toString()).toBe('edited original')
  expect(undoDepth(state)).toBe(1)
})

it('worktree integration locks editing temporarily without changing text or undo history', () => {
  let state = EditorState.create({ doc: 'base', extensions: [history(), gitEditCompartment.of([])] })
  state = state.update({ changes: { from: 0, insert: 'edit ' } }).state
  state = state.update({ effects: gitEditCompartment.reconfigure(gitEditLock(true)) }).state
  expect(state.facet(EditorState.readOnly)).toBe(true)
  state = state.update({ effects: gitEditCompartment.reconfigure(gitEditLock(false)) }).state
  expect(state.facet(EditorState.readOnly)).toBe(false)
  expect(state.doc.toString()).toBe('edit base')
  expect(undoDepth(state)).toBe(1)
})

it('retains the live buffer if a disk replacement loses ownership during language loading', async () => {
  const id = 'late-read'
  const opts = {
    id, root: '/repo', rel: 'note.txt', content: 'old', tier: 'full' as const, readOnly: false,
    tabSize: 2, wordWrap: false, inlineBlame: false,
  }
  const initial = await createFileState(opts)
  const live = initial.update({ changes: { from: 0, insert: 'new edit' } }).state
  let owned = true
  try {
    const reading = createFileState(opts, () => owned)
    cacheEditorState(id, live)
    owned = false
    expect(await reading).toBeNull()
    expect(getEditorState(id)).toBe(live)
  } finally {
    dropEditorState(id)
  }
})

it('reclaims both states of a saved background tab without evicting a newer buffer', async () => {
  const limit = 600_000
  const opts = {
    root: '/repo', rel: 'note.txt', content: 'x'.repeat(limit / 2 + 1), tier: 'full' as const, readOnly: false,
    tabSize: 2, wordWrap: false, inlineBlame: false,
  }
  const protectedTabs = new Set(['split', 'dirty', 'newer'])
  const snapshot = vi.spyOn(signals, 'pinnedEditorTabs').mockReturnValue(protectedTabs)
  vi.spyOn(budget, 'editorChars').mockReturnValue(limit)
  try {
    await createFileState({ ...opts, id: 'split' })
    await createFileState({ ...opts, id: mirrorKey('split'), tabId: 'split' })
    const dirty = await createFileState({ ...opts, id: 'dirty' })
    const newer = await createFileState({ ...opts, id: 'newer' })
    protectedTabs.delete('split')
    protectedTabs.delete('newer')
    snapshot.mockClear()
    enforceEditorBudget()
    expect(snapshot).toHaveBeenCalledOnce()
    expect(getEditorState('split')).toBeNull()
    expect(getEditorState(mirrorKey('split'))).toBeNull()
    expect(getEditorState('dirty')).toBe(dirty)
    expect(getEditorState('newer')).toBe(newer)
  } finally {
    for (const id of ['split', 'dirty', 'newer']) dropEditorState(id)
  }
})
