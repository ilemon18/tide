// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { state, sync, languages } = vi.hoisted(() => ({
  state: {
    git: {
      statuses: {
        '/repo': {
          isRepo: true, branch: 'main', ahead: 0, behind: 0, operation: null,
        },
      } as Record<string, {
        isRepo: boolean; branch: string; ahead: number; behind: number; operation: null;
        conflicts?: Array<{ path: string }>;
        changes?: Array<{ path: string }>;
        staged?: Array<{ path: string }>;
        untracked?: Array<{ path: string }>;
      }>,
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
  sync: vi.fn(),
  languages: { languageLabel: vi.fn(() => 'Text') },
}))

vi.mock('../store/git', () => ({
  useGit: Object.assign(
    (select: (value: typeof state.git) => unknown) => select(state.git),
    { getState: () => ({ sync }) },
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
  IS_PRIMARY_WINDOW: true,
  useWorkspace: (select: (value: typeof state.workspace) => unknown) => select(state.workspace),
}))
vi.mock('../lib/useShortcut', () => ({ useShortcutTip: (_id: string, fallback: string) => fallback }))
vi.mock('../lib/memoryDisplay', () => ({
  memoryMegabytes: (bytes: number) => Math.round(bytes / 1024 / 1024),
  watchForegroundMemory: (sample: () => void) => {
    sample()
    return vi.fn()
  },
}))
vi.mock('../lib/ipc', () => ({ api: { appMemoryBytes: vi.fn().mockResolvedValue(1024) } }))
vi.mock('../lib/formatters', () => ({
  resolveTool: vi.fn(),
  sourceLabel: vi.fn(),
  toolVersionLabel: vi.fn(),
}))
vi.mock('../lib/prettier', () => ({ BUNDLED_PRETTIER_VERSION: '0.0.0' }))
vi.mock('../lib/actions', () => ({ openSettings: vi.fn() }))
vi.mock('../editor/languages', () => languages)
vi.mock('../theme/palettes', () => ({ themeLabel: () => 'Theme' }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./GoLive', () => ({ GoLive: () => null }))
vi.mock('./UpdateBadge', () => ({ UpdateBadge: () => <span data-testid="update-badge" /> }))
vi.mock('./Icon', () => ({ Icon: ({ name, className }: { name: string; className?: string }) => <span data-icon={name} className={className} /> }))

import { StatusBar } from './StatusBar'
import { openSettings } from '../lib/actions'

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  state.settings.favoriteFilesVisible = true
  state.tabs.tabs = []
  state.tabs.activeId = null
  state.git.busy = null
  state.git.statuses['/repo'] = { isRepo: true, branch: 'main', ahead: 0, behind: 0, operation: null, conflicts: [] }
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('keeps branch controls available with Source Control hidden and syncs the active repository', () => {
  const { container } = render(<StatusBar />)

  expect(container.querySelector('[data-tip="status.switchBranchTip"]')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'favorites.openTip' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'status.syncTip' }))

  expect(sync).toHaveBeenCalledExactlyOnceWith('/repo')
})

it('opens About when the memory readout is double-clicked', async () => {
  render(<StatusBar />)
  const memory = await screen.findByRole('button', { name: /status.openAboutTip/ })
  fireEvent.click(memory)
  expect(openSettings).not.toHaveBeenCalled()
  fireEvent.doubleClick(memory)
  expect(openSettings).toHaveBeenCalledExactlyOnceWith('about')
})

it('draws Sync as a borderless circular-arrows icon and drops the separate pull and fetch buttons', () => {
  const { container } = render(<StatusBar />)
  const syncButton = screen.getByRole('button', { name: 'status.syncTip' })
  expect(syncButton.querySelector('[data-icon="sync"]')).toBeTruthy()
  expect(container.querySelector('[data-icon="arrow-down"]')).toBeNull()
  expect(container.querySelector('[data-icon="refresh"]')).toBeNull()
  expect(container.querySelector('[data-icon="git-pull"]')).toBeNull()
})

it('hides the pulls-then-pushes label while the branch sits level with upstream', () => {
  render(<StatusBar />)
  expect(screen.getByRole('button', { name: 'status.syncTip' }).textContent).toBe('')
})

it('labels Sync with pulls then pushes and a direction arrow on each count', () => {
  state.git.statuses['/repo'] = { isRepo: true, branch: 'main', ahead: 2, behind: 1, operation: null, conflicts: [] }
  render(<StatusBar />)
  expect(screen.getByRole('button', { name: 'status.syncTip' }).textContent).toBe('1↓ 2↑')
})

it('spells out the zero on the side that has nothing to move', () => {
  state.git.statuses['/repo'] = { isRepo: true, branch: 'main', ahead: 2, behind: 0, operation: null, conflicts: [] }
  render(<StatusBar />)
  expect(screen.getByRole('button', { name: 'status.syncTip' }).textContent).toBe('0↓ 2↑')
})

it('hides the direction label behind a conflict', () => {
  state.git.statuses['/repo'] = { isRepo: true, branch: 'main', ahead: 2, behind: 0, operation: null, conflicts: [{ path: 'a.ts' }] }
  render(<StatusBar />)
  expect(screen.getByRole('button', { name: 'status.syncConflictTip' }).textContent).not.toContain('↓')
})

it('spins the sync glyph itself while a sync is running', () => {
  state.git.busy = 'pull'
  render(<StatusBar />)
  const glyph = screen.getByRole('button', { name: 'status.syncTip' }).querySelector('[data-icon]')
  expect(glyph?.getAttribute('data-icon')).toBe('sync')
  expect(glyph?.className).toContain('animate-spin')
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

it('hosts the update badge at the right of the status bar', () => {
  render(<StatusBar />)
  expect(screen.getByTestId('update-badge')).toBeTruthy()
})
