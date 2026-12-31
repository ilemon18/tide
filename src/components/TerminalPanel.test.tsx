// @vitest-environment jsdom
import { stubDragFrames } from '../lib/dragFrameTestUtils'
import React, { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { mounts, lock, unlock, actions } = vi.hoisted(() => ({
  mounts: vi.fn(), lock: vi.fn(), unlock: vi.fn(), actions: { current: null as null | Record<string, () => unknown> },
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api: { ptyClose: vi.fn().mockResolvedValue(undefined) }, errorText: String }))
vi.mock('../lib/fileDragState', () => ({ lockTextSelection: () => { lock(); return unlock } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({}) } }))
vi.mock('../store/workspace', () => ({
  activeRoot: () => null,
  useWorkspace: Object.assign((select: (state: { activeRootId: null }) => unknown) => select({ activeRootId: null }), {
    getState: () => ({ activeRootId: null }),
    subscribe: vi.fn(() => () => {}),
  }),
}))
vi.mock('../store/settings', () => ({ useSettings: Object.assign(
  (select: (state: unknown) => unknown) => select({ panelVisible: true, panelHeight: 240, agentEnabled: false }),
  { getState: () => ({ panelVisible: true, agentEnabled: false, shortcutOverrides: {} }) },
) }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))
// These tests exercise the panel's menu, not a real xterm: the action registry is stubbed so the
// shell menu can be checked against a known selection state.
vi.mock('../lib/terminalActions', () => ({ terminalActions: () => actions.current }))
vi.mock('./TerminalView', () => ({ TerminalView: function View() {
  useEffect(() => { mounts() }, [])
  return <div data-testid="resident-terminal" />
} }))
import TerminalPanel from './TerminalPanel'
import { TerminalDock } from './TerminalDock'
import { WindowChromeProvider } from './WindowChrome'
import { useTerminal } from '../store/terminal'
import { api } from '../lib/ipc'
import { setEditorView } from '../editor/viewRef'
import type { EditorView } from '@codemirror/view'
beforeEach(() => {
  mounts.mockClear()
  lock.mockClear()
  unlock.mockClear()
  actions.current = null
  vi.stubGlobal('PointerEvent', MouseEvent)
  useTerminal.setState({ visible: true, maximized: false, focusSeq: 0, activeId: 't', tabs: [
    { id: 't', ordinal: 1, ptyId: 'pty', exited: false, generation: 0, root: null, rel: '' },
  ] })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
it('keeps xterm and the PTY across maximize, restore, hide and reopen', async () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  const dock = (panelVisible: boolean) => (
    <TerminalDock panelVisible={panelVisible} terminalMaximized={useTerminal.getState().maximized} />
  )
  const { rerender } = render(dock(true))
  fireEvent.click(await screen.findByLabelText('terminal.maximize'))
  expect(useTerminal.getState().maximized).toBe(true)
  rerender(dock(true))
  fireEvent.click(screen.getByLabelText('terminal.restore'))
  expect(useTerminal.getState().maximized).toBe(false)
  rerender(dock(true))
  rerender(dock(false))
  rerender(dock(true))
  expect(mounts).toHaveBeenCalledOnce()
  expect(useTerminal.getState().tabs[0].ptyId).toBe('pty')
  expect(useTerminal.getState().tabs[0].generation).toBe(0)
})

it('puts the terminal header in the shared caption row and accepts a trailing window-control slot', () => {
  const { container } = render(
    <WindowChromeProvider
      slots={{
        leadingOwner: null,
        trailingOwner: 'terminal',
        trailing: <span data-testid="terminal-caption-slot" />,
      }}
    >
      <TerminalPanel height={240} />
    </WindowChromeProvider>,
  )
  const header = container.querySelector('.tide-terminal-header')!
  const slot = screen.getByTestId('terminal-caption-slot')
  const lastButton = header.querySelector('button:last-of-type')!
  expect(header.hasAttribute('data-window-caption-row')).toBe(true)
  expect(header.contains(slot)).toBe(true)
  expect(lastButton.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})
it('leaves maximize mode when hidden or when the last terminal closes', () => {
  useTerminal.getState().setMaximized(true)
  useTerminal.getState().setVisible(false)
  expect(useTerminal.getState().maximized).toBe(false)
  useTerminal.getState().setMaximized(true)
  useTerminal.getState().close('t')
  expect(useTerminal.getState().maximized).toBe(false)
  expect(useTerminal.getState().visible).toBe(false)
})

it('distinguishes new, hide and terminate controls by accessible name', () => {
  render(<TerminalPanel height={240} />)
  for (const name of ['terminal.newTip', 'terminal.hideTip', 'terminal.killTip']) {
    expect(screen.getByRole('button', { name }).getAttribute('data-tip')).toBe(name)
  }
})

it('keeps a restored directory dormant until explicitly opening a fresh terminal', () => {
  useTerminal.setState({ tabs: [
    { id: 't', ordinal: 1, ptyId: null, exited: true, restored: true, generation: 0, root: '/repo', rel: 'src' },
  ] })
  render(<TerminalPanel height={240} />)
  expect(mounts).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'terminal.restoreDirectory' }))
  expect(mounts).toHaveBeenCalledOnce()
  expect(useTerminal.getState().tabs[0]).toMatchObject({
    root: '/repo', rel: 'src', generation: 1, exited: false, restored: false, command: undefined,
  })
})

it('starts a terminal from the empty panel only after the user clicks', () => {
  useTerminal.setState({ tabs: [], activeId: null })
  const open = vi.spyOn(useTerminal.getState(), 'open').mockReturnValue('new')
  render(<TerminalPanel height={240} />)
  expect(open).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('terminal.newTip'))
  expect(open).toHaveBeenCalledOnce()
})

it('hides the panel without ending the shell or unmounting xterm', () => {
  render(<TerminalPanel height={240} />)
  fireEvent.click(screen.getByLabelText('terminal.hideTip'))
  // Collapsing is not closing: the tab, its PTY id and the resident view all survive
  expect(useTerminal.getState().visible).toBe(false)
  expect(useTerminal.getState().tabs).toHaveLength(1)
  expect(useTerminal.getState().tabs[0].ptyId).toBe('pty')
  expect(mounts).toHaveBeenCalledOnce()
  expect(api.ptyClose).not.toHaveBeenCalled()

  // Toggling again shows the same terminal instead of creating one
  act(() => useTerminal.getState().toggle())
  expect(useTerminal.getState().visible).toBe(true)
  expect(useTerminal.getState().tabs).toHaveLength(1)
  expect(mounts).toHaveBeenCalledOnce()
})

it('creates a terminal only when blank tab-strip space is double-clicked', () => {
  const { container } = render(<TerminalPanel height={240} />)
  const tab = screen.getByRole('tab')
  fireEvent.click(tab, { detail: 2 })
  expect(useTerminal.getState().tabs).toHaveLength(1)
  fireEvent.click(container.firstElementChild!.firstElementChild!, { detail: 2 })
  expect(useTerminal.getState().tabs).toHaveLength(2)
})
it('closes every terminal through the menu', () => {
  render(<TerminalPanel height={240} />)
  fireEvent.contextMenu(screen.getByRole('tab'), { clientX: 50, clientY: 50 })
  const closeAll = screen.getByRole('button', { name: 'tabs.closeAll' })
  fireEvent.click(closeAll)
  expect(useTerminal.getState().tabs).toEqual([])
  expect(useTerminal.getState().visible).toBe(false)
})

it('offers the shell output actions on right-click, gating copy on a live selection', () => {
  const invoked: string[] = []
  const shell = (hasSelection: boolean) => ({
    hasSelection: () => hasSelection,
    copy: () => invoked.push('copy'),
    copyHtml: () => invoked.push('copyHtml'),
    selectAll: () => invoked.push('selectAll'),
    paste: () => invoked.push('paste'),
    clear: () => invoked.push('clear'),
    kill: () => invoked.push('kill'),
  })
  actions.current = shell(false)
  render(<TerminalPanel height={240} />)

  /** Each item closes the menu, so every click starts from a fresh right-click. */
  const run = (label: string) => {
    fireEvent.contextMenu(screen.getByTestId('resident-terminal'), { clientX: 40, clientY: 60 })
    // Shortcut text is part of the accessible name, and copy/copyHtml share a prefix
    const item = screen.getAllByRole('button').find(button => button.textContent?.startsWith(label))!
    fireEvent.click(item)
  }

  fireEvent.contextMenu(screen.getByTestId('resident-terminal'), { clientX: 40, clientY: 60 })
  // The shell menu replaces the tab menu, and copy needs a selection to act on
  expect(screen.queryByRole('button', { name: 'tabs.closeAll' })).toBeNull()
  const copy = screen.getAllByRole('button').find(button => button.textContent?.startsWith('terminal.copy'))!
  const copyHtml = screen.getAllByRole('button').find(button => button.textContent?.startsWith('terminal.copyHtml'))!
  expect((copy as HTMLButtonElement).disabled).toBe(true)
  expect((copyHtml as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'terminal.kill' }))
  expect(invoked).toEqual(['kill'])

  for (const label of ['terminal.selectAll', 'terminal.paste', 'terminal.clear']) run(label)
  expect(invoked).toEqual(['kill', 'selectAll', 'paste', 'clear'])

  // With a selection the copy entries become usable and reach the mounted terminal
  actions.current = shell(true)
  run('terminal.copyHtml')
  run('terminal.copy')
  expect(invoked).toEqual(['kill', 'selectAll', 'paste', 'clear', 'copyHtml', 'copy'])
})

it('keeps the menu inert instead of throwing before the terminal view mounts', () => {
  render(<TerminalPanel height={240} />)
  fireEvent.contextMenu(screen.getByTestId('resident-terminal'), { clientX: 40, clientY: 60 })
  expect(screen.queryByRole('button', { name: 'tabs.closeAll' })).toBeNull()
  expect(() => fireEvent.click(screen.getByRole('button', { name: 'terminal.kill' }))).not.toThrow()
})

it('coalesces tab moves and preserves terminals through sorting', () => {
  const base = useTerminal.getState().tabs[0]
  useTerminal.setState({ tabs: [base, { ...base, id: 'u', ordinal: 2, ptyId: 'pty-u' }, { ...base, id: 'v', ordinal: 3, ptyId: 'pty-v' }] })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100)
  const { unmount } = render(<TerminalPanel height={240} />)
  const first = screen.getAllByRole('tab')[0]
  const frames = stubDragFrames()
  fireEvent.pointerDown(first, { button: 0, clientX: 20, clientY: 15 })
  fireEvent.pointerMove(window, { clientX: 22, clientY: 15 })
  expect(lock).not.toHaveBeenCalled()
  fireEvent.pointerMove(window, { clientX: 280, clientY: 15 })
  fireEvent.pointerMove(window, { clientX: 160, clientY: 15 })
  expect(useTerminal.getState().tabs.map(tab => tab.id)).toEqual(['t', 'u', 'v'])
  act(frames.paint)
  expect(first.getAttribute('data-dragging')).toBe('true')
  expect(useTerminal.getState().tabs.map(tab => tab.id)).toEqual(['u', 't', 'v'])
  fireEvent.pointerMove(window, { clientX: 280, clientY: 15 })
  fireEvent.pointerUp(window, { clientX: 280 })
  expect(useTerminal.getState().tabs.map(tab => tab.id)).toEqual(['u', 'v', 't'])
  expect(unlock).toHaveBeenCalledOnce()
  expect(first.getAttribute('data-dragging')).toBe('false')
  expect(mounts).toHaveBeenCalledTimes(3)
  expect(useTerminal.getState().tabs.map(tab => tab.ptyId)).toEqual(['pty-u', 'pty-v', 'pty'])
  fireEvent.pointerDown(first, { button: 0, clientX: 220, clientY: 15 })
  fireEvent.pointerMove(window, { clientX: 10, clientY: 15 })
  unmount()
  act(frames.paint)
  expect(useTerminal.getState().tabs.map(tab => tab.id)).toEqual(['u', 'v', 't'])
  expect(unlock).toHaveBeenCalledTimes(2)
  const order = useTerminal.getState().tabs
  fireEvent.pointerMove(window, { clientX: 280, clientY: 15 })
  expect(useTerminal.getState().tabs).toBe(order)
})

it('clamps dragging to its pin partition and releases the gesture on blur or removal', () => {
  const base = useTerminal.getState().tabs[0]
  useTerminal.setState({ tabs: [{ ...base, id: 'left', pinned: 'left' }, base, { ...base, id: 'right', pinned: 'right' }] })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100)
  render(<TerminalPanel height={240} />)
  const middle = screen.getAllByRole('tab')[1]
  const frames = stubDragFrames()
  fireEvent.pointerDown(middle, { button: 0, clientX: 120 })
  fireEvent.pointerMove(window, { clientX: 600 })
  act(frames.paint)
  expect(useTerminal.getState().tabs.map(tab => tab.id)).toEqual(['left', 't', 'right'])
  fireEvent.blur(window)
  expect(unlock).toHaveBeenCalledOnce()
  fireEvent.pointerDown(middle, { button: 0, clientX: 120 })
  fireEvent.pointerMove(window, { clientX: 600 })
  act(() => useTerminal.getState().close('t'))
  expect(unlock).toHaveBeenCalledTimes(2)
})

it('requests terminal focus on active-tab clicks, maximize/restore, and panel reopen', () => {
  render(<TerminalPanel height={240} />)
  const tab = screen.getByRole('tab')
  fireEvent.pointerDown(tab, { button: 0 })
  expect(useTerminal.getState().focusSeq).toBe(1)

  fireEvent.click(screen.getByLabelText('terminal.maximize'))
  expect(useTerminal.getState().focusSeq).toBe(2)

  act(() => useTerminal.getState().setVisible(false))
  expect(useTerminal.getState().focusSeq).toBe(2)
  act(() => useTerminal.getState().setVisible(true))
  expect(useTerminal.getState().focusSeq).toBe(3)

  act(() => useTerminal.getState().toggle())
  expect(useTerminal.getState().focusSeq).toBe(3)
  act(() => useTerminal.getState().toggle())
  expect(useTerminal.getState().focusSeq).toBe(4)
})

it('offers close instead of process termination after exit', () => {
  useTerminal.setState({ tabs: useTerminal.getState().tabs.map(tab => ({ ...tab, exited: true })) })
  render(<TerminalPanel height={240} />)
  expect(screen.getAllByLabelText('terminal.closeTip')).toHaveLength(2)
  expect(screen.queryByLabelText('terminal.killTip')).toBeNull()
})

it('prevents header buttons from stealing focus on mousedown and restores editor focus on hide', () => {
  useTerminal.setState({ tabs: useTerminal.getState().tabs.map(tab => ({ ...tab, root: '/repo' })) })
  const { container } = render(<TerminalPanel height={240} />)
  for (const tip of ['terminal.endTab', 'terminal.newTip', 'terminal.maximize', 'terminal.hideTip', 'terminal.killTip', 'terminal.commands', 'terminal.output']) {
    const button = container.querySelector<HTMLButtonElement>(`button[data-tip="${tip}"]`)
    expect(button).not.toBeNull()
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    button!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  }

  const editorFocus = vi.fn()
  const xterm = document.createElement('div')
  xterm.className = 'xterm'
  const textarea = document.createElement('textarea')
  textarea.className = 'xterm-helper-textarea'
  xterm.append(textarea)
  document.body.append(xterm)
  setEditorView('main', { focus: editorFocus } as unknown as EditorView)
  try {
    textarea.focus()
    fireEvent.click(screen.getByLabelText('terminal.hideTip'))
    expect(useTerminal.getState().visible).toBe(false)
    expect(editorFocus).toHaveBeenCalledOnce()
  } finally {
    setEditorView('main', null)
    xterm.remove()
  }
})

it('switches terminals with arrows without consuming keys on the close button', () => {
  const first = useTerminal.getState().tabs[0]
  useTerminal.setState({ tabs: [first, { ...first, ordinal: 2, id: 'other', ptyId: 'second' }] })
  render(<TerminalPanel height={240} />)
  const tabs = screen.getAllByRole('tab')
  fireEvent.keyDown(tabs[0], { key: 'ArrowRight' })
  expect(useTerminal.getState().activeId).toBe('other')
  expect(fireEvent.keyDown(tabs[0].querySelector('button')!, { key: 'Enter' })).toBe(true)
  expect(useTerminal.getState().activeId).toBe('other')
})

it('shares speculative loading with open without launching a terminal', async () => {
  const { loadTerminalPanel, preloadTerminalPanel } = await import('../lib/terminalPanelLoader')
  useTerminal.setState({ visible: false, tabs: [], activeId: null })
  preloadTerminalPanel()
  const opening = loadTerminalPanel()
  expect(loadTerminalPanel()).toBe(opening)
  expect((await opening).default).toBe(TerminalPanel)
  expect(useTerminal.getState().tabs).toHaveLength(0)
  expect(mounts).not.toHaveBeenCalled()
})
