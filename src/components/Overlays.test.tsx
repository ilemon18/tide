// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  overlay: 'quickopen' as 'everywhere' | 'quickopen' | 'projects' | 'commands',
  command: vi.fn(),
  editorState: vi.fn(),
  searchFiles: vi.fn().mockResolvedValue({ files: [] }),
  cancelSearch: vi.fn().mockResolvedValue(undefined),
  byRoot: { '/repo': { files: ['src/a.ts'], builtAt: 1, building: false, truncated: false, error: '' } },
  ensure: vi.fn(),
  tabs: [] as { id?: string; kind: string; rel: string; root: string }[],
  openWorkspace: vi.fn(),
  activeId: '/repo/src/a.ts',
  recent: [] as { name: string; path: string }[],
  openFile: vi.fn().mockResolvedValue(undefined),
  openAt: vi.fn().mockResolvedValue(undefined),
  revealInExplorer: vi.fn(),
  setOverlay: vi.fn(),
  setActiveRoot: vi.fn(),
}))

vi.mock('../lib/ipc', () => ({ api: { searchFiles: mocks.searchFiles, cancelSearch: mocks.cancelSearch }, errorText: String }))
vi.mock('../lib/useShortcut', () => ({ shortcutLabel: () => '' }))
vi.mock('../store/settings', () => ({
  useSettings: (select: (state: { shortcutOverrides: Record<string, never> }) => unknown) =>
    select({ shortcutOverrides: {} }),
}))
vi.mock('../store/workspace', () => {
  const state = { roots: [{ id: '/repo', name: 'Repo' }], recent: mocks.recent, setActiveRoot: mocks.setActiveRoot }
  return { useWorkspace: Object.assign((select: (value: typeof state) => unknown) => select(state), {
    getState: () => state,
  }) }
})
vi.mock('../store/tabs', () => ({
  editorStateKey: () => 'state',
  fileTabId: (root: string, rel: string) => root + '/' + rel,
  useTabs: Object.assign((select: (state: {
    openFile: typeof mocks.openFile
    openAt: typeof mocks.openAt
    jumpToLine: () => void
    activeGroupId: string
    groups: never[]
    tabs: typeof mocks.tabs
    activeId: string
  }) => unknown) =>
    select({
      openFile: mocks.openFile,
      openAt: mocks.openAt,
      jumpToLine: vi.fn(),
      activeGroupId: 'main',
      groups: [],
      tabs: mocks.tabs,
      activeId: mocks.activeId,
    }), { getState: () => ({ activeId: mocks.activeId, openAt: mocks.openAt }) }),
}))
vi.mock('../store/ui', () => ({
  useUi: (select: (state: {
    overlay: typeof mocks.overlay
    setOverlay: typeof mocks.setOverlay
    quickOpenSeed: string
  }) => unknown) =>
    select({ overlay: mocks.overlay, setOverlay: mocks.setOverlay, quickOpenSeed: '' }),
}))
vi.mock('../store/fileIndex', () => ({
  useFileIndex: (select: (state: {
    byRoot: { '/repo': { files: string[]; building: boolean; truncated: boolean } }
    ensure: () => void
  }) => unknown) =>
    select({
      byRoot: mocks.byRoot,
      ensure: mocks.ensure,
    }),
}))
vi.mock('../lib/commands', () => ({ buildCommands: () => [
  { id: 'one', titleKey: 'First', groupKey: 'Group', run: vi.fn() },
  { id: 'two', titleKey: 'Second', groupKey: 'Group', run: mocks.command },
] }))
vi.mock('../lib/actions', () => ({
  newWindow: vi.fn(),
  openFolderDialog: vi.fn(),
  openWorkspace: mocks.openWorkspace,
  removeRoot: vi.fn(),
  revealInExplorer: mocks.revealInExplorer,
}))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./SymbolGlyph', () => ({ SymbolGlyph: () => null }))
vi.mock('../editor/stateCache', () => ({ getEditorState: mocks.editorState }))
vi.mock('../editor/languages', () => ({ resolveLang: () => null }))
vi.mock('../editor/outline', () => ({ outlineFor: () => null, flattenOutline: () => [] }))
vi.mock('../lib/format', () => ({ relativeTime: () => '' }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./FavoriteFilesDialog', () => ({ FavoriteFilesDialog: () => null }))

import { Overlays } from './Overlays'

const originalScrollIntoView = Element.prototype.scrollIntoView
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  mocks.overlay = 'quickopen'
  mocks.activeId = '/repo/src/a.ts'
  mocks.byRoot['/repo'] = { files: ['src/a.ts'], builtAt: 1, building: false, truncated: false, error: '' }
  mocks.tabs.length = mocks.recent.length = 0
  mocks.editorState.mockReset()
  vi.clearAllMocks()
  if (originalScrollIntoView) Element.prototype.scrollIntoView = originalScrollIntoView
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

it('leaves Enter to the focused project action and preserves list navigation', () => {
  mocks.overlay = 'projects'
  render(<Overlays />)
  const action = screen.getByRole('button', { name: 'projects.closeTip' })
  action.focus()
  expect(fireEvent.keyDown(action, { key: 'Enter' })).toBe(true)
  expect(mocks.setOverlay).not.toHaveBeenCalled()
  expect(mocks.setActiveRoot).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(screen.getByRole('button', { name: 'projects.openFolder' }), { key: 'Enter' })).toBe(true)
  fireEvent.keyDown(window, { key: 'Enter' })
  expect(mocks.setActiveRoot).toHaveBeenCalledWith('/repo')
  expect(mocks.setOverlay).toHaveBeenCalledWith(null)
})

it('filters recent projects by name and Windows path without intercepting composition', () => {
  mocks.overlay = 'projects'
  mocks.recent.push({ name: 'Desktop', path: 'C:\\work\\app' }, { name: 'Other', path: '/other/app' })
  render(<Overlays />)
  const input = screen.getByRole('textbox', { name: 'projects.search' })
  fireEvent.change(input, { target: { value: 'desktop' } })
  expect(screen.getByText('Desktop')).toBeTruthy()
  expect(screen.queryByText('Other')).toBeNull()
  fireEvent.change(input, { target: { value: 'work/app' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(mocks.openWorkspace).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.openWorkspace).toHaveBeenCalledExactlyOnceWith('C:\\work\\app')
})

it('searches open tabs while indexing, deduplicates indexed files and retries in place', async () => {
  const tab = { root: '/repo', rel: 'src/active.ts', kind: 'file' }
  mocks.tabs.push(tab, { ...tab })
  mocks.byRoot['/repo'] = { files: [], builtAt: 0, building: true, truncated: false, error: '' }
  const view = render(<Overlays />)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'active' } })
  await waitFor(() => expect(screen.queryByText('quickopen.searching')).toBeNull())
  expect(screen.getAllByText('active.ts')).toHaveLength(1)
  mocks.byRoot['/repo'] = { files: [tab.rel], builtAt: 1, building: false, truncated: false, error: 'Offline' }
  view.rerender(<Overlays />)
  await waitFor(() => expect(screen.queryByText('quickopen.searching')).toBeNull())
  expect(screen.getAllByText('active.ts')).toHaveLength(1)
  mocks.ensure.mockClear()
  fireEvent.click(screen.getByRole('button', { name: 'common.retry' }))
  expect(mocks.ensure).toHaveBeenCalledExactlyOnceWith('/repo')
  expect(screen.getByDisplayValue('active')).toBe(document.activeElement)
})

it('opens a Quick Open file with one centred Explorer reveal', async () => {
  render(<Overlays />)

  fireEvent.click(await screen.findByText('a.ts'))

  await waitFor(() =>
    expect(mocks.openFile).toHaveBeenCalledWith('/repo', 'src/a.ts', { revealInTree: false }),
  )
  await waitFor(() =>
    expect(mocks.revealInExplorer).toHaveBeenCalledWith('/repo', 'src/a.ts', false, { center: true }),
  )
  expect(mocks.revealInExplorer).toHaveBeenCalledTimes(1)
})

it('keeps the keyboard selection when indexing adds a higher ranked file', async () => {
  mocks.tabs.push(...['foo1.ts', 'foo2.ts'].map(rel => ({ kind: 'file', root: '/repo', rel })))
  mocks.byRoot['/repo'] = { files: [], builtAt: 0, building: true, truncated: false, error: '' }
  const view = render(<Overlays />)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'foo' } })
  await waitFor(() => expect(screen.queryByText('quickopen.searching')).toBeNull())
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  mocks.byRoot['/repo'] = { files: ['foo.ts', 'foo1.ts', 'foo2.ts'], builtAt: 1, building: false, truncated: false, error: '' }
  view.rerender(<Overlays />)
  await screen.findByText('foo.ts')
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.openFile).toHaveBeenCalledWith('/repo', 'foo2.ts', { revealInTree: false })
})

it('skips the tree reveal when a late Quick Open read did not activate the file', async () => {
  render(<Overlays />)
  fireEvent.click(screen.getByText('a.ts'))
  mocks.activeId = '/repo/another.ts'
  await mocks.openFile.mock.results[0].value
  expect(mocks.revealInExplorer).not.toHaveBeenCalled()
})

it('opens a file and its line as one navigation step', async () => {
  render(<Overlays />)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'a.ts:42:7' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.openAt).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByText('quickopen.searching')).toBeNull())
  fireEvent.click(await screen.findByText('a.ts'))
  expect(mocks.openAt).toHaveBeenCalledExactlyOnceWith('/repo', 'src/a.ts', 42, 7, undefined, { caret: true })
  expect(mocks.openFile).not.toHaveBeenCalled()
})

it('does not open an old result when Enter is pressed during a new large search', async () => {
  mocks.byRoot['/repo'].files = Array.from({ length: 1000 }, (_, i) => `src/old/${i}.ts`)
  const view = render(<Overlays />)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'old' } })
  await waitFor(() => expect(screen.queryByText('quickopen.searching')).toBeNull())
  expect(screen.getByText('0.ts')).toBeTruthy()
  mocks.byRoot = { '/repo': { ...mocks.byRoot['/repo'], building: true } }
  view.rerender(<Overlays />)
  expect(screen.getByText('0.ts')).toBeTruthy()
  mocks.byRoot['/repo'].building = false
  fireEvent.change(input, { target: { value: 'new' } })
  expect(screen.getByText('quickopen.searching')).toBeTruthy()
  fireEvent.click(screen.getByText('0.ts'))
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.openFile).not.toHaveBeenCalled()
  expect(mocks.setOverlay).not.toHaveBeenCalled()
})

it('prioritizes recently executed commands when the palette reopens', () => {
  mocks.overlay = 'commands'
  const first = render(<Overlays />)
  fireEvent.click(screen.getByText('Second'))
  first.unmount()
  render(<Overlays />)
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  expect(mocks.command).toHaveBeenCalledTimes(2)
})

it('keeps the Quick Open query across search scopes and waits for IME completion', () => {
  render(<Overlays />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'second' } })
  fireEvent.click(screen.getByRole('button', { name: 'everywhere.title' }))
  const input = screen.getByRole('combobox')
  fireEvent.click(screen.getByRole('button', { name: 'everywhere.symbols' }))
  fireEvent.keyDown(input, { key: 'Tab' })
  expect((input as HTMLInputElement).value).toBe('second')
  expect(screen.getByRole('option', { name: /Second/ })).toBeTruthy()
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(mocks.command).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.command).toHaveBeenCalledOnce()
  expect(mocks.searchFiles).not.toHaveBeenCalled()
})

it('cancels superseded text reads and opens only a current match', async () => {
  mocks.overlay = 'everywhere'
  let release!: (value: unknown) => void
  mocks.searchFiles.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
  const result = (file: string) => ({ files: [{ file, matches: [{ line: 5, column: 8, length: 3, preview: "🌊 " + file, previewStart: 3, previewLength: 3 }] }] })
  mocks.searchFiles.mockResolvedValueOnce(result('new.ts'))
  render(<Overlays />)
  fireEvent.click(screen.getByRole('button', { name: 'everywhere.text' }))
  const input = screen.getByRole('combobox')
  fireEvent.change(input, { target: { value: 'old' } })
  await waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledOnce())
  fireEvent.change(input, { target: { value: 'new' } })
  expect(mocks.cancelSearch).toHaveBeenCalledWith(mocks.searchFiles.mock.calls[0][2].scan)
  release(result('old.ts'))
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.openAt).not.toHaveBeenCalled()
  await screen.findByText('new')
  expect(screen.queryByRole('option', { name: /old.ts/ })).toBeNull()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.openAt).toHaveBeenCalledWith('/repo', 'new.ts', 5, 8, 3)
})

it('uses prefixes only in All and returns on an empty backspace outside composition', () => {
  mocks.overlay = 'everywhere'
  render(<Overlays />)
  const input = screen.getByRole('combobox') as HTMLInputElement
  for (const [prefix, scope] of [['@', 'symbols'], ['>', 'commands'], ['#', 'text']]) {
    fireEvent.change(input, { target: { value: prefix + 'abc' } })
    expect(input.value).toBe('abc')
    expect(screen.getByRole('listbox', { name: 'everywhere.' + scope })).toBeTruthy()
    fireEvent.change(input, { target: { value: '#literal' } })
    expect(input.value).toBe('#literal')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Backspace', isComposing: true })
    expect(screen.getByRole('listbox', { name: 'everywhere.' + scope })).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Backspace' })
    expect(screen.getByRole('listbox', { name: 'everywhere.all' })).toBeTruthy()
  }
})

it('selects the active editor seed and keeps it when narrowing from a group header', async () => {
  mocks.overlay = 'everywhere'
  mocks.tabs.push({ id: mocks.activeId, kind: 'file', root: '/repo', rel: 'src/a.ts' })
  mocks.editorState.mockReturnValue({ selection: { main: { from: 2, to: 6 } }, sliceDoc: () => 'a.ts' })
  render(<Overlays />)
  const input = screen.getByRole('combobox') as HTMLInputElement
  expect(input.value).toBe('a.ts')
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4])
  const results = screen.getByRole('listbox')
  fireEvent.click(await within(results).findByRole('button', { name: 'everywhere.files' }))
  expect(screen.getByRole('listbox', { name: 'everywhere.files' })).toBeTruthy()
  expect(input.value).toBe('a.ts')
  expect(document.activeElement).toBe(input)
})
