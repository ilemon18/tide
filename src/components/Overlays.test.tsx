// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openFile: vi.fn().mockResolvedValue(undefined),
  openAt: vi.fn().mockResolvedValue(undefined),
  revealInExplorer: vi.fn(),
  setOverlay: vi.fn(),
}))

vi.mock('../lib/useShortcut', () => ({ shortcutLabel: () => '' }))
vi.mock('../store/settings', () => ({
  useSettings: (select: (state: { shortcutOverrides: Record<string, never> }) => unknown) =>
    select({ shortcutOverrides: {} }),
}))
vi.mock('../store/workspace', () => ({
  useWorkspace: (select: (state: { roots: { id: string; name: string }[] }) => unknown) =>
    select({ roots: [{ id: '/repo', name: 'Repo' }] }),
}))
vi.mock('../store/tabs', () => ({
  editorStateKey: () => 'state',
  useTabs: (select: (state: {
    openFile: typeof mocks.openFile
    openAt: typeof mocks.openAt
    jumpToLine: () => void
    activeGroupId: string
    groups: never[]
    tabs: never[]
    activeId: null
  }) => unknown) =>
    select({
      openFile: mocks.openFile,
      openAt: mocks.openAt,
      jumpToLine: vi.fn(),
      activeGroupId: 'main',
      groups: [],
      tabs: [],
      activeId: null,
    }),
}))
vi.mock('../store/ui', () => ({
  useUi: (select: (state: {
    overlay: 'quickopen'
    setOverlay: typeof mocks.setOverlay
    quickOpenSeed: string
  }) => unknown) =>
    select({ overlay: 'quickopen', setOverlay: mocks.setOverlay, quickOpenSeed: '' }),
}))
vi.mock('../store/fileIndex', () => ({
  useFileIndex: (select: (state: {
    byRoot: { '/repo': { files: string[]; building: boolean; truncated: boolean } }
    ensure: () => void
  }) => unknown) =>
    select({
      byRoot: { '/repo': { files: ['src/a.ts'], building: false, truncated: false } },
      ensure: vi.fn(),
    }),
}))
vi.mock('../lib/fuzzy', () => ({ fuzzyMatch: () => ({ score: 1 }) }))
vi.mock('../lib/commands', () => ({ buildCommands: () => [] }))
vi.mock('../lib/actions', () => ({
  newWindow: vi.fn(),
  openFolderDialog: vi.fn(),
  openWorkspace: vi.fn(),
  removeRoot: vi.fn(),
  revealInExplorer: mocks.revealInExplorer,
}))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./SymbolGlyph', () => ({ SymbolGlyph: () => null }))
vi.mock('../editor/stateCache', () => ({ getEditorState: () => null }))
vi.mock('../editor/languages', () => ({ resolveLang: () => null }))
vi.mock('../editor/outline', () => ({ computeOutline: () => null, flattenOutline: () => [] }))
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
  vi.clearAllMocks()
  if (originalScrollIntoView) Element.prototype.scrollIntoView = originalScrollIntoView
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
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

it('opens a file and its line as one navigation step', async () => {
  render(<Overlays />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a.ts:42:7' } })
  fireEvent.click(await screen.findByText('a.ts'))
  expect(mocks.openAt).toHaveBeenCalledExactlyOnceWith('/repo', 'src/a.ts', 42, 7, undefined, { caret: true })
  expect(mocks.openFile).not.toHaveBeenCalled()
})
