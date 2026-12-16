// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
vi.mock('../lib/paths', () => ({ isMac: () => false }))
vi.mock('../i18n', () => {
  const messages: Record<string, string> = {
    'titlebar.projectAria': 'Project {name}',
    'titlebar.minimizeTip': 'Minimize',
    'titlebar.maximizeTip': 'Maximize',
    'titlebar.restoreTip': 'Restore',
    'titlebar.closeTip': 'Close',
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
  WindowCaptionControls,
  usesCustomWindowControls,
} from './WorkspaceChrome'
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
