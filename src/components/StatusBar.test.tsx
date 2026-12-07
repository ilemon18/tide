// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { state, pull, languages } = vi.hoisted(() => ({
  state: {
    git: {
      statuses: {
        '/repo': { isRepo: true, branch: 'main', ahead: 0, behind: 0, operation: null },
      },
      busy: null as string | null,
    },
    tabs: {
      tabs: [] as Array<{ id: string; kind: string; dirty: boolean; preview?: boolean }>,
      activeId: null as string | null,
      formatActive: vi.fn(),
      formatting: false,
      cursors: {},
    },
    settings: {
      activityBarGitVisible: false,
      appearance: 'system',
      palette: { dark: true, ui: { accent: '#4488ff' } },
      formatMode: 'off',
      tabSize: 2,
      favoriteFilesVisible: true,
      toggleAppearance: vi.fn(),
    },
    ui: { openThemeMenu: vi.fn(), openBranchMenu: vi.fn(), setOverlay: vi.fn() },
    workspace: {
      roots: [{ id: '/repo', name: 'Repo', isGitRepo: true }],
      activeRootId: '/repo',
    },
  },
  pull: vi.fn(),
  languages: { languageLabel: vi.fn(() => 'Text') },
}))

vi.mock('../store/git', () => ({
  useGit: Object.assign(
    (select: (value: typeof state.git) => unknown) => select(state.git),
    { getState: () => ({ pull }) },
  ),
}))
vi.mock('../store/tabs', () => ({
  useTabs: Object.assign(
    (select: (value: typeof state.tabs) => unknown) => select(state.tabs),
    { getState: () => ({ openGitGraph: vi.fn() }) },
  ),
}))
vi.mock('../store/settings', () => ({
  useSettings: Object.assign(
    (select?: (value: typeof state.settings) => unknown) =>
      select ? select(state.settings) : state.settings,
    { getState: () => state.settings },
  ),
}))
vi.mock('../store/ui', () => ({
  useUi: (select: (value: typeof state.ui) => unknown) => select(state.ui),
}))
vi.mock('../store/workspace', () => ({
  useWorkspace: (select: (value: typeof state.workspace) => unknown) => select(state.workspace),
}))
vi.mock('../lib/useShortcut', () => ({ useShortcutTip: (_id: string, fallback: string) => fallback }))
vi.mock('../lib/memoryDisplay', () => ({
  memoryMegabytes: (bytes: number) => Math.round(bytes / 1024 / 1024),
  watchForegroundMemory: () => vi.fn(),
}))
vi.mock('../lib/ipc', () => ({ api: { appMemoryBytes: vi.fn().mockResolvedValue(1024) } }))
vi.mock('../lib/formatters', () => ({
  resolveTool: vi.fn(),
  sourceLabel: vi.fn(),
  toolVersionLabel: vi.fn(),
}))
vi.mock('../lib/prettier', () => ({ BUNDLED_PRETTIER_VERSION: '0.0.0' }))
vi.mock('../lib/actions', () => ({ fetchRemote: vi.fn(), openSettings: vi.fn() }))
vi.mock('../editor/languages', () => languages)
vi.mock('../theme/palettes', () => ({ themeLabel: () => 'Theme' }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./GoLive', () => ({ GoLive: () => null }))
vi.mock('./Icon', () => ({ Icon: ({ name }: { name: string }) => <span data-icon={name} /> }))

import { StatusBar } from './StatusBar'

beforeEach(() => {
  state.settings.favoriteFilesVisible = true
  state.tabs.tabs = []
  state.tabs.activeId = null
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('keeps branch controls available with Source Control hidden and pulls the active repository', () => {
  const { container } = render(<StatusBar />)

  expect(container.querySelector('[data-tip="status.switchBranchTip"]')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'favorites.openTip' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'status.pullTip' }))

  expect(pull).toHaveBeenCalledExactlyOnceWith('/repo')
})

it('draws Pull as a borderless down arrow and keeps the same action', () => {
  const { container } = render(<StatusBar />)
  const pull = screen.getByRole('button', { name: 'status.pullTip' })
  expect(pull.querySelector('[data-icon="arrow-down"]')).toBeTruthy()
  expect(container.querySelector('[data-icon="download"]')).toBeNull()
  expect(container.querySelector('[data-icon="git-pull"]')).toBeNull()
})

it('omits the language cell when there is no file type to report', () => {
  const { rerender } = render(<StatusBar />)
  expect(screen.queryByText('Text')).toBeNull()
  expect(screen.queryByText('status.plainText')).toBeNull()

  for (const kind of ['welcome', 'chat', 'git-graph']) {
    state.tabs.tabs = [{ id: 'tab', kind, dirty: false }]
    state.tabs.activeId = 'tab'
    rerender(<StatusBar />)
    expect(screen.queryByText('Text')).toBeNull()
    expect(screen.queryByText('status.plainText')).toBeNull()
  }
  expect(languages.languageLabel).not.toHaveBeenCalled()
})

it('keeps the plain-text label for an untitled text tab', () => {
  state.tabs.tabs = [{ id: 'draft', kind: 'untitled', dirty: false }]
  state.tabs.activeId = 'draft'
  render(<StatusBar />)
  expect(screen.getByText('status.plainText')).toBeTruthy()
  expect(languages.languageLabel).not.toHaveBeenCalled()
})

it('hides the favorite files entry when the preference is off', () => {
  state.settings.favoriteFilesVisible = false
  render(<StatusBar />)
  expect(screen.queryByRole('button', { name: 'favorites.openTip' })).toBeNull()
})
