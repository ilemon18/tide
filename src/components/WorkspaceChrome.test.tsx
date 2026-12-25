// @vitest-environment jsdom
import React, { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ActivityView } from './ActivityBar'

const { actions, win } = vi.hoisted(() => ({
  actions: {
    revealInExplorer: vi.fn(),
    openProjectDirectory: vi.fn(),
  },
  win: {
    isMaximized: vi.fn().mockResolvedValue(false),
    onResized: vi.fn().mockResolvedValue(() => {}),
    startDragging: vi.fn().mockResolvedValue(undefined),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => win }))
vi.mock('../lib/actions', () => actions)
vi.mock('../lib/useShortcut', () => ({ useShortcutTip: (_id: string, key: string) => key }))
vi.mock('../lib/paths', () => ({ isMac: () => false }))
vi.mock('../i18n', () => {
  const messages: Record<string, string> = {
    'titlebar.projectAria': 'Project {name}',
    'titlebar.minimizeTip': 'Minimize',
    'titlebar.maximizeTip': 'Maximize',
    'titlebar.restoreTip': 'Restore',
    'titlebar.closeTip': 'Close',
    'sidebar.collapse': 'Collapse sidebar',
    'sidebar.expand': 'Expand sidebar',
  }
  return {
    useT: () => (key: string, params: Record<string, string | number> = {}) =>
      (messages[key] ?? key).replace(/\{(\w+)\}/g, (_match: string, name: string) => String(params[name] ?? '')),
  }
})
vi.mock('./ProjectMenu', () => ({
  ProjectMenu: ({ root }: { root: string }) => <div data-testid={`project-menu-${root}`} />,
}))
vi.mock('./Icon', () => ({ Icon: ({ name }: { name: string }) => <span data-icon={name} /> }))

import {
  ProjectChrome,
  WorkspaceNavigation,
} from './WorkspaceChrome'
import {
  WindowCaptionRow,
  WindowCaptionControls,
  WindowChromeProvider,
  usesCustomWindowControls,
} from './WindowChrome'
import { SidebarToggle, useSidebarChrome } from './SidebarChrome'
import { runRuntimeCommand, runtimeCommandAvailable } from '../lib/commandRuntime'
import { startWindowDragFromBlank } from '../lib/windowDrag'

beforeEach(() => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
  win.isMaximized.mockResolvedValue(false)
  win.onResized.mockResolvedValue(() => {})
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

it('keeps the project badge click, double-click and menu actions separate', () => {
  render(<ProjectChrome root={{ id: '/repo', name: 'flash' }} />)
  const badge = screen.getByRole('button', { name: 'Project flash' })

  fireEvent.click(badge, { detail: 1 })
  expect(actions.revealInExplorer).toHaveBeenCalledExactlyOnceWith('/repo', '', true)
  fireEvent.click(badge, { detail: 2 })
  fireEvent.doubleClick(badge)
  expect(actions.revealInExplorer).toHaveBeenCalledTimes(1)
  expect(actions.openProjectDirectory).toHaveBeenCalledExactlyOnceWith('/repo')

  fireEvent.contextMenu(badge, { clientX: 20, clientY: 30 })
  expect(screen.getByTestId('project-menu-/repo')).toBeTruthy()
})

it('draws one custom caption group only for a Windows/Linux Tauri window', async () => {
  expect(usesCustomWindowControls()).toBe(true)
  render(<WindowCaptionControls />)
  expect(screen.getAllByRole('button', { name: 'Minimize' })).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: 'Maximize' })).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1)
  await waitFor(() => expect(win.isMaximized).toHaveBeenCalled())

  fireEvent.click(screen.getByRole('button', { name: 'Minimize' }))
  fireEvent.click(screen.getByRole('button', { name: 'Maximize' }))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(win.minimize).toHaveBeenCalledOnce()
  expect(win.toggleMaximize).toHaveBeenCalledOnce()
  expect(win.close).toHaveBeenCalledOnce()
})

function SidebarLayoutHarness({ view = 'explorer' }: { view?: ActivityView }) {
  const [visible, setVisible] = useState(true)
  const chrome = useSidebarChrome({ available: true, expanded: visible, onChange: setVisible })
  return (
    <WindowChromeProvider
      slots={{
        leadingOwner: visible ? 'nav' : 'primary',
        trailingOwner: null,
        leading: (
          <SidebarToggle
            ref={chrome.buttonRef}
            expanded={visible}
            onToggle={chrome.toggle}
          />
        ),
      }}
    >
      {!visible ? (
        <WindowCaptionRow owner="primary" className="bg-tab-bar">
          <div data-testid="primary-caption" />
        </WindowCaptionRow>
      ) : null}
      <WorkspaceNavigation
        sidebarVisible={visible}
        sidebarWidth={333}
        projectBadge={<div data-testid="project-badge" />}
        activityView={view}
        projectHeader={<div data-testid="project-header" />}
        activityBar={<div data-testid="activity-bar" />}
        sidebar={<button type="button">Tree item</button>}
        splitter={<div data-testid="sidebar-splitter" />}
      />
    </WindowChromeProvider>
  )
}

it('continues the borderless activity rail behind the project badge', () => {
  render(<SidebarLayoutHarness />)
  const rail = screen.getByTestId('project-badge').closest('.tide-project-rail')
  expect(rail?.className).toContain('bg-activity-bar')
  expect(rail?.className).toContain('w-[var(--shell-rail-width)]')
  expect(rail?.className).not.toContain('border-r')
})

it.each(['git', 'search', 'structure'] as const)('reclaims the project row for %s without moving the activity rail', view => {
  const { rerender } = render(<SidebarLayoutHarness view={view} />)
  const sidebar = screen.getByRole('complementary')
  const badge = screen.getByTestId('project-badge')
  expect(document.querySelector('.tide-project-header')).toBeNull()
  expect(sidebar.classList.contains('-mt-[var(--shell-project-height)]')).toBe(true)
  rerender(<SidebarLayoutHarness />)
  expect(screen.getByTestId('project-header')).toBeTruthy()
  expect(sidebar.classList.contains('-mt-[var(--shell-project-height)]')).toBe(false)
  expect(screen.getByTestId('project-badge')).toBe(badge)
})

it('hides navigation and moves the toggle to the caption row, restoring focus with the sidebar', () => {
  render(<SidebarLayoutHarness />)
  const toggle = screen.getByRole('button', { name: 'Collapse sidebar' })
  const nav = document.querySelector('[data-shell-nav]')
  const sidebar = document.getElementById('workspace-sidebar')
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(toggle.getAttribute('aria-controls')).toBe('workspace-sidebar')
  expect(toggle.closest('.tide-nav-caption .tide-caption-leading')).toBeTruthy()
  expect(nav?.contains(toggle)).toBe(true)
  expect(sidebar?.hidden).toBe(false)

  screen.getByRole('button', { name: 'Tree item' }).focus()
  fireEvent.click(toggle)

  const expand = screen.getByRole('button', { name: 'Expand sidebar' })
  expect(expand.getAttribute('aria-expanded')).toBe('false')
  expect(expand.closest('[data-window-caption-row]')).toBe(
    screen.getByTestId('primary-caption').closest('[data-window-caption-row]'),
  )
  expect(document.querySelectorAll('.tide-caption-leading .tide-sidebar-toggle')).toHaveLength(1)
  expect(document.activeElement).toBe(expand)
  expect(nav?.getAttribute('aria-hidden')).toBe('true')
  expect(nav?.getAttribute('data-sidebar-collapsed')).toBe('true')
  expect(sidebar?.hidden).toBe(true)

  fireEvent.click(expand)
  const collapseAgain = screen.getByRole('button', { name: 'Collapse sidebar' })
  expect(document.activeElement).toBe(collapseAgain)
  expect(nav?.getAttribute('aria-hidden')).toBeNull()
  expect(sidebar?.hidden).toBe(false)
})

it('keeps the sidebar toggle independently controllable', () => {
  const onToggle = vi.fn()
  render(<SidebarToggle expanded controlsId="custom-sidebar" onToggle={onToggle} />)
  const toggle = screen.getByRole('button', { name: 'Collapse sidebar' })
  expect(toggle.getAttribute('aria-controls')).toBe('custom-sidebar')
  fireEvent.click(toggle)
  expect(onToggle).toHaveBeenCalledOnce()
})

function DragSurface() {
  return (
    <div data-testid="surface" onMouseDown={startWindowDragFromBlank}>
      <div data-testid="blank">blank</div>
      <button type="button">Action</button>
      <div data-tab-id="tab">Tab</div>
      <div role="tab">Role tab</div>
    </div>
  )
}

it('starts window drags only from blank primary presses', () => {
  render(<DragSurface />)

  fireEvent.mouseDown(screen.getByTestId('blank'), { button: 0, detail: 1 })
  expect(win.startDragging).toHaveBeenCalledOnce()

  win.startDragging.mockClear()
  fireEvent.mouseDown(screen.getByRole('button'), { button: 0, detail: 1 })
  fireEvent.mouseDown(screen.getByText('Tab'), { button: 0, detail: 1 })
  fireEvent.mouseDown(screen.getByText('Role tab'), { button: 0, detail: 1 })
  fireEvent.mouseDown(screen.getByTestId('blank'), { button: 0, detail: 2 })
  fireEvent.mouseDown(screen.getByTestId('blank'), { button: 2, detail: 1 })
  expect(win.startDragging).not.toHaveBeenCalled()
})

it('routes the sidebar command only to mounted navigation and releases hidden tree focus', () => {
  const { unmount } = render(<SidebarLayoutHarness />)
  screen.getByRole('button', { name: 'Tree item' }).focus()
  act(() => { void runRuntimeCommand('view.sidebar') })
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Expand sidebar' }))
  act(() => { void runRuntimeCommand('view.sidebar') })
  expect(document.getElementById('workspace-sidebar')?.hidden).toBe(false)
  unmount()
  expect(runtimeCommandAvailable('view.sidebar')).toBe(false)
})
