// @vitest-environment jsdom
import React, { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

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
  resolveWindowChromeOwners,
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
  expect(badge.textContent).toBe('FL')
  expect(badge.className).toContain('rounded-[7px]')
  expect(badge.hasAttribute('data-tip')).toBe(false)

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

function SidebarLayoutHarness() {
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
        projectHeader={<div data-testid="project-header" />}
        activityBar={<div data-testid="activity-bar" />}
        sidebar={<button type="button">Tree item</button>}
        splitter={<div data-testid="sidebar-splitter" />}
      />
    </WindowChromeProvider>
  )
}

it('hides the navigation card and activity rail while keeping the toggle to restore the sidebar', () => {
  render(<SidebarLayoutHarness />)
  const toggle = screen.getByRole('button', { name: 'Collapse sidebar' })
  const nav = document.querySelector('[data-shell-nav]')
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(toggle.getAttribute('aria-controls')).toBe('workspace-sidebar')
  expect(toggle.className).toContain('app-region-no-drag')
  expect(toggle.className).not.toContain('bg-row-selected')
  expect(toggle.className).not.toContain('hover:bg-hover')
  expect(toggle.querySelector('[data-icon="sidebar-left"]')).toBeTruthy()
  expect(nav?.contains(toggle)).toBe(true)
  expect(nav?.classList.contains('hidden')).toBe(false)
  expect(nav?.getAttribute('data-sidebar-collapsed')).toBe('false')
  expect(document.querySelector('.tide-project-bar')?.contains(screen.getByTestId('project-header'))).toBe(true)
  expect(document.querySelector('.tide-project-rail')?.contains(screen.getByTestId('project-badge'))).toBe(true)
  const sidebar = document.getElementById('workspace-sidebar')
  expect(sidebar?.hidden).toBe(false)
  expect(screen.getByTestId('project-header')).toBeTruthy()
  expect(screen.getByTestId('sidebar-splitter')).toBeTruthy()

  screen.getByRole('button', { name: 'Tree item' }).focus()
  fireEvent.click(toggle)

  const expand = screen.getByRole('button', { name: 'Expand sidebar' })
  expect(expand).not.toBe(toggle)
  expect(expand.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(expand)
  expect(document.querySelector('[data-testid="primary-caption"]')?.closest('[data-window-caption-row]')?.contains(expand)).toBe(true)
  expect(nav?.classList.contains('hidden')).toBe(true)
  expect(nav?.getAttribute('aria-hidden')).toBe('true')
  expect(nav?.getAttribute('data-sidebar-collapsed')).toBe('true')
  expect(nav?.contains(expand)).toBe(false)
  expect(nav?.contains(screen.getByTestId('activity-bar'))).toBe(true)
  expect(sidebar?.hidden).toBe(true)
  expect(sidebar?.classList.contains('hidden')).toBe(true)
  expect(sidebar?.getAttribute('style')).toContain('width: 333px')
  expect(screen.queryByTestId('project-header')).toBeNull()
  expect(screen.queryByTestId('project-badge')).toBeNull()
  expect(screen.queryByTestId('sidebar-splitter')).toBeNull()
  expect(document.querySelector('[data-shell-gap]')).toBeNull()

  expand.focus()
  fireEvent.click(expand)

  const collapseAgain = screen.getByRole('button', { name: 'Collapse sidebar' })
  expect(collapseAgain).not.toBe(expand)
  expect(document.activeElement).toBe(collapseAgain)
  expect(nav?.classList.contains('hidden')).toBe(false)
  expect(nav?.getAttribute('aria-hidden')).toBeNull()
  expect(nav?.getAttribute('data-sidebar-collapsed')).toBe('false')
  expect(sidebar?.hidden).toBe(false)
  expect(sidebar?.getAttribute('style')).toContain('width: 333px')
  expect(screen.getByTestId('project-header')).toBeTruthy()
  expect(screen.getByTestId('sidebar-splitter')).toBeTruthy()
})

it('centers the project badge over the activity rail and carries the rail hairline through the project row', () => {
  render(<SidebarLayoutHarness />)
  const bar = document.querySelector('.tide-project-bar')
  const rail = bar?.querySelector('.tide-project-rail')
  const header = bar?.querySelector('.tide-project-header')
  expect(rail?.contains(screen.getByTestId('project-badge'))).toBe(true)
  expect(header?.contains(screen.getByTestId('project-header'))).toBe(true)
  // Same fixed rail width and right hairline as the activity bar below, so the divider continues upward.
  expect(rail?.className).toContain('w-[var(--shell-rail-width)]')
  expect(rail?.className).toContain('justify-center')
  expect(rail?.className).toContain('border-r')
  expect(rail?.className).toContain('border-line-soft')
  expect(rail?.className).toContain('bg-activity-bar')
  // The label cell takes the remaining sidebar width without letting long names push the row.
  expect(header?.className).toContain('flex-1')
  expect(header?.className).toContain('min-w-0')
})

it('keeps caption controls in flow after tab actions and only on the selected right-edge owner', () => {
  const view = render(
    <WindowChromeProvider
      slots={{
        leadingOwner: null,
        trailingOwner: 'secondary',
        trailing: <WindowCaptionControls />,
      }}
    >
      <WindowCaptionRow owner="primary" contentClassName="gap-1">
        <button type="button">Primary action</button>
      </WindowCaptionRow>
      <WindowCaptionRow owner="secondary" contentClassName="gap-1">
        <button type="button">Secondary action</button>
      </WindowCaptionRow>
    </WindowChromeProvider>,
  )
  const rows = view.container.querySelectorAll('[data-window-caption-row]')
  expect(rows[0]?.querySelectorAll('button')).toHaveLength(1)
  const secondary = rows[1]
  const caption = secondary?.querySelector('.tide-caption-trailing')
  const action = secondary?.querySelector('button')
  expect(caption?.contains(screen.getByRole('button', { name: 'Minimize' }))).toBe(true)
  expect(action!.compareDocumentPosition(caption!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getAllByRole('button', { name: 'Minimize' })).toHaveLength(1)
})

it('hands caption slots to the actual top and right edge across welcome, split, terminal and history states', () => {
  expect(resolveWindowChromeOwners({
    showNavigation: false,
    sidebarVisible: false,
    terminalHost: false,
    historyOpen: false,
    splitOrientation: null,
  })).toEqual({ leadingOwner: 'primary', trailingOwner: 'primary' })

  expect(resolveWindowChromeOwners({
    showNavigation: true,
    sidebarVisible: false,
    terminalHost: false,
    historyOpen: false,
    splitOrientation: 'row',
  })).toEqual({ leadingOwner: 'primary', trailingOwner: 'secondary' })

  expect(resolveWindowChromeOwners({
    showNavigation: true,
    sidebarVisible: true,
    terminalHost: false,
    historyOpen: false,
    splitOrientation: 'column',
  })).toEqual({ leadingOwner: 'nav', trailingOwner: 'primary' })

  expect(resolveWindowChromeOwners({
    showNavigation: true,
    sidebarVisible: false,
    terminalHost: true,
    historyOpen: false,
    splitOrientation: 'row',
  })).toEqual({ leadingOwner: 'terminal', trailingOwner: 'terminal' })

  expect(resolveWindowChromeOwners({
    showNavigation: true,
    sidebarVisible: true,
    terminalHost: true,
    historyOpen: true,
    splitOrientation: 'row',
  })).toEqual({ leadingOwner: 'nav', trailingOwner: 'history' })
})

it('keeps the sidebar toggle independently controllable', () => {
  const onToggle = vi.fn()
  render(<SidebarToggle expanded controlsId="custom-sidebar" onToggle={onToggle} />)
  const toggle = screen.getByRole('button', { name: 'Collapse sidebar' })
  expect(toggle.getAttribute('aria-controls')).toBe('custom-sidebar')
  expect(toggle.className).not.toMatch(/(?:^|\s)bg-/)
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
