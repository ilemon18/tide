// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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
      agentEnabled: true, notificationCenterEnabled: true,
      appearance: 'system',
      palette: { dark: true, ui: { accent: '#4488ff' } },
      formatMode: 'off',
      tabSize: 2,
      favoriteFilesVisible: true,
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
vi.mock('../store/tabs', async () => {
  const { create } = await import('zustand')
  return { useTabs: create(() => ({ ...state.tabs, openGitGraph: vi.fn() })) }
})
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
vi.mock('./AgentTaskCenter', () => ({ default: () => <button data-testid="task-center" /> }))

import { useTabs, type Tab } from '../store/tabs'
import { StatusBar } from './StatusBar'
import { openSettings } from '../lib/actions'

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  state.settings.notificationCenterEnabled = true
  state.settings.favoriteFilesVisible = true
  useTabs.setState({ tabs: [], activeId: null, cursors: {} })
  state.git.busy = null
  state.git.statuses['/repo'] = { isRepo: true, branch: 'main', ahead: 0, behind: 0, operation: null, conflicts: [] }
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('updates the caret without recomputing the active file details', async () => {
  useTabs.setState({ activeId: 'a', tabs: [{ id: 'a', kind: 'file', rel: 'a.ts', dirty: true } as Tab] })
  render(<StatusBar />)
  await screen.findByRole('button', { name: /status.openSettingsTip/ })
  expect(screen.getByText('status.unsaved')).toBeTruthy()
  expect(languages.languageLabel).toHaveBeenCalled()
  languages.languageLabel.mockClear()
  act(() => useTabs.setState({ cursors: { a: { line: 4, col: 2 } } }))
  expect(screen.getByRole('button', { name: 'status.cursor' })).toBeTruthy()
  expect(languages.languageLabel).not.toHaveBeenCalled()
})

it('keeps branch controls available with Source Control hidden and syncs the active repository', () => {
  const { container } = render(<StatusBar />)

  expect(container.querySelector('[data-tip="status.switchBranchTip"]')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'favorites.openTip' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'flow.history' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'status.syncTip' }))

  expect(sync).toHaveBeenCalledExactlyOnceWith('/repo')
})

it('opens the theme picker directly without a more menu or a light/dark toggle', () => {
  render(<StatusBar />)
  expect(screen.queryByRole('button', { name: 'status.more' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'status.appearanceToggleTip' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'status.themeTip' }))
  expect(state.ui.openThemeMenu).toHaveBeenCalledOnce()
})

it('opens settings when the memory readout is clicked', async () => {
  render(<StatusBar />)
  const memory = await screen.findByRole('button', { name: /status.openSettingsTip/ })
  fireEvent.click(memory)
  expect(openSettings).toHaveBeenCalledExactlyOnceWith()
})

it('hides the favorite files entry when the preference is off', () => {
  state.settings.favoriteFilesVisible = false
  render(<StatusBar />)
  expect(screen.queryByRole('button', { name: 'favorites.openTip' })).toBeNull()
})

it('hosts the update badge and task center', async () => {
  render(<StatusBar />)
  expect(screen.getByTestId('update-badge')).toBeTruthy()
  expect(await screen.findByTestId('task-center')).toBeTruthy()
})

it('offers reversible split controls alongside notifications', () => {
  const zoom = vi.fn()
  const view = render(<StatusBar onZoom={zoom} />)
  fireEvent.click(screen.getByRole('button', { name: 'layout.maxPane' }))
  expect(zoom).toHaveBeenCalledOnce()
  view.rerender(<StatusBar zoomed onZoom={zoom} />)
  expect(screen.getByRole('button', { name: 'layout.restorePane', pressed: true })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'notifications.title' }))
  expect(state.ui.setOverlay).toHaveBeenCalledWith('notifications')
  state.settings.notificationCenterEnabled = false
  view.rerender(<StatusBar onZoom={zoom} />)
  expect(screen.queryByRole('button', { name: 'notifications.title' })).toBeNull()
  expect(screen.getByRole('button', { name: 'layout.maxPane' })).toBeTruthy()
})
