// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ActivityBarVisibility } from '../lib/activityBar'

const { state, actions } = vi.hoisted(() => ({
  state: {
    git: { statuses: {} as Record<string, unknown>, busy: null as string | null },
    workspace: {
      roots: [{ id: '/repo', name: 'Repo', isGitRepo: true }],
      activeRootId: '/repo' as string | null,
    },
    terminal: { visible: false },
    tasks: { problems: { '/repo': [] as unknown[] } },
    settings: {
      patch: vi.fn(),
    },
  },
  actions: {
    openWelcome: vi.fn(),
    openGitGraph: vi.fn(),
    openRecentFile: vi.fn(),
    toggleTerminal: vi.fn(),
  },
}))

vi.mock('../store/git', () => ({ useGit: (select: (value: typeof state.git) => unknown) => select(state.git) }))
vi.mock('../store/workspace', () => ({
  useWorkspace: (select: (value: typeof state.workspace) => unknown) => select(state.workspace),
}))
vi.mock('../store/terminal', () => ({
  useTerminal: (select: (value: typeof state.terminal) => unknown) => select(state.terminal),
}))
vi.mock('../store/tasks', () => ({
  useTaskStore: (select: (value: typeof state.tasks) => unknown) => select(state.tasks),
}))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ openWelcome: actions.openWelcome, openGitGraph: actions.openGitGraph, openRecentFile: actions.openRecentFile }) } }))
vi.mock('../store/settings', () => {
  const useSettings = Object.assign(
    (select: (value: typeof state.settings) => unknown) => select(state.settings),
    { getState: () => state.settings },
  )
  return { useSettings }
})
vi.mock('../lib/useShortcut', () => ({
  useShortcutTip: (_id: string, fallback: string) => fallback,
}))
vi.mock('../lib/actions', () => ({ toggleTerminal: actions.toggleTerminal }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: ({ name }: { name: string }) => <span data-icon={name} /> }))

import { ActivityBar } from './ActivityBar'

const visibleAll: ActivityBarVisibility = {
  welcome: true,
  git: true,
  structure: true,
  tasks: true,
}

function renderBar(overrides: Partial<React.ComponentProps<typeof ActivityBar>> = {}) {
  return render(
    <ActivityBar
      view="explorer"
      onChange={vi.fn()}
      welcomeActive={false}
      visibility={visibleAll}
      onOpenSettings={vi.fn()}
      {...overrides}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  state.git.statuses = {}
  state.workspace.roots = [{ id: '/repo', name: 'Repo', isGitRepo: true }]
  state.workspace.activeRootId = '/repo'
})

afterEach(() => cleanup())

it('opens the welcome tab once and ignores the second click of a double-click', () => {
  renderBar()
  const welcome = screen.getByRole('button', { name: 'activity.welcomeTip' })
  fireEvent.click(welcome, { detail: 1 })
  fireEvent.click(welcome, { detail: 2 })
  expect(actions.openWelcome).toHaveBeenCalledOnce()
})

it('opens the active project file and Source Control graph before repository status loads', () => {
  const onChange = vi.fn()
  renderBar({ onChange })
  fireEvent.click(screen.getByRole('button', { name: 'activity.explorerTip' }))
  expect(actions.openRecentFile).toHaveBeenCalledExactlyOnceWith('/repo')
  expect(onChange).toHaveBeenCalledExactlyOnceWith('explorer')
  fireEvent.click(screen.getByRole('button', { name: 'activity.gitTip' }))
  expect(actions.openGitGraph).toHaveBeenCalledExactlyOnceWith('/repo')
  expect(onChange).toHaveBeenLastCalledWith('git')
})

it('keeps Explorer and Search visible when every hideable item is hidden', () => {
  renderBar({
    visibility: { welcome: false, git: false, structure: false, tasks: false },
  })
  expect(screen.getByRole('button', { name: 'activity.explorerTip' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'activity.searchTip' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'activity.welcomeTip' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'activity.gitTip' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'activity.structureTip' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'activity.tasksTip' })).toBeNull()
})

it('double-click opens a checked visibility menu that can restore hidden items', () => {
  const { container } = renderBar({
    visibility: { welcome: false, git: false, structure: false, tasks: false },
  })
  fireEvent.click(container.querySelector('.tide-activity-bar')!, { detail: 2, clientX: 60, clientY: 40 })

  const welcome = screen.getByRole('button', { name: 'activity.welcomeTip' })
  expect(welcome.getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByRole('button', { name: 'activity.gitTip' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'activity.structureTip' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'activity.tasksTip' })).toBeTruthy()

  fireEvent.click(welcome)
  expect(state.settings.patch).toHaveBeenCalledExactlyOnceWith({ activityBarWelcomeVisible: true })
  // keepOpen leaves the checklist available for the next item.
  expect(screen.getByRole('button', { name: 'activity.welcomeTip' })).toBeTruthy()
})

it('toggles the single Tasks and Problems switch from the activity bar menu', () => {
  const { container } = renderBar()
  fireEvent.click(container.querySelector('.tide-activity-bar')!, { detail: 2, clientX: 60, clientY: 40 })

  // The visible bar icon and the menu row share this label; the row is the checkable toggle.
  fireEvent.click(screen.getByRole('button', { name: 'activity.tasksTip', pressed: true }))
  expect(state.settings.patch).toHaveBeenCalledExactlyOnceWith({ tasksEnabled: false })
})

it('hides the task icon when tasks are disabled', () => {
  renderBar({ visibility: { ...visibleAll, tasks: false } })
  expect(screen.queryByRole('button', { name: 'activity.tasksTip' })).toBeNull()
})
it('keeps Source Control available for an ordinary directory without opening a graph', () => {
  state.workspace.roots = [
    { id: '/repo', name: 'Repo', isGitRepo: true },
    { id: '/ordinary', name: 'Ordinary', isGitRepo: false },
  ]
  state.workspace.activeRootId = '/ordinary'
  const onChange = vi.fn()
  renderBar({ onChange })
  const git = screen.getByRole('button', { name: 'activity.gitTip' })
  fireEvent.click(git)
  expect(onChange).toHaveBeenCalledWith('git')
  expect(actions.openGitGraph).not.toHaveBeenCalled()
})

it('does not highlight the active view icon when sidebarVisible is false', () => {
  renderBar({ view: 'explorer', sidebarVisible: false })
  const explorer = screen.getByRole('button', { name: 'activity.explorerTip' })
  expect(explorer.className).not.toContain('bg-row-selected')
})

it('right-click opens the visibility menu without toggling views', () => {
  const onChange = vi.fn()
  const { container } = renderBar({
    onChange,
    visibility: { welcome: false, git: false, structure: false, tasks: false },
  })
  fireEvent.contextMenu(container.querySelector('.tide-activity-bar')!, { clientX: 60, clientY: 40 })
  expect(onChange).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'activity.welcomeTip' })).toBeTruthy()
})
