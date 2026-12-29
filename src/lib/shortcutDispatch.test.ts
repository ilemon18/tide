// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { assignShortcuts, startShortcutRecording } from './shortcuts'
const { state, ui, run, terminal, platform } = vi.hoisted(() => ({
  state: { shortcutPreset: 'vscode', shortcutOverrides: {} as Record<string, string[]>, closeBlocked: false },
  ui: { historyOpen: false, overlay: null, confirmReq: null, promptReq: null, unsavedReq: null as object | null },
  run: vi.fn(), terminal: { focused: false }, platform: { mac: true },
}))
vi.mock('../store/settings', () => ({ useSettings: { getState: () => state } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('../store/terminal', () => ({ terminalFocused: () => terminal.focused }))
vi.mock('./paths', () => ({ isMac: () => platform.mac }))
vi.mock('./commands', () => ({ commandAvailable: (id: string) => !['tab.closeCurrent', 'tab.close'].includes(id) || !state.closeBlocked,
  buildCommands: () => ['view.sidebar', 'view.back', 'view.forward', 'agent.ask', 'agent.tasks', 'agent.nextTask', 'file.save',
    'view.commands', 'view.quickOpen', 'view.structure', 'tree.rename', 'editor.zoomIn', 'view.wordWrap', 'tab.closeCurrent',
    'editor.find'].map(id => ({ id, run: () => run(id) })) }))
import { dispatchShortcut } from './shortcutDispatch'

afterEach(() => { state.shortcutPreset = 'vscode'; state.shortcutOverrides = {}; state.closeBlocked = false; ui.historyOpen = false; ui.overlay = null; ui.confirmReq = null; ui.promptReq = null; ui.unsavedReq = null;
  terminal.focused = false; platform.mac = true; document.body.innerHTML = ''; vi.clearAllMocks() })
const press = (key: string, options: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true, ...options })
  const element = document.activeElement instanceof HTMLElement ? document.activeElement : document.body
  element.addEventListener('keydown', dispatchShortcut, { once: true })
  element.dispatchEvent(event)
  return event
}

it('dispatches the active keymap without restarting', () => {
  state.shortcutPreset = 'idea'
  press('A', { shiftKey: true })
  expect(run).toHaveBeenCalledExactlyOnceWith('view.commands')
  state.shortcutPreset = 'vscode'
  press('A', { shiftKey: true })
  expect(run).toHaveBeenLastCalledWith('agent.ask')
})

it('opens Agent in an input, keeps native select-all, and requires exact modifiers', () => {
  const input = document.createElement('input'); document.body.append(input); input.focus()
  expect(press('a').defaultPrevented).toBe(false)
  expect(press('A', { shiftKey: true }).defaultPrevented).toBe(true)
  expect(run).toHaveBeenCalledExactlyOnceWith('agent.ask')
  expect(press('A', { shiftKey: true, altKey: true }).defaultPrevented).toBe(false)
})

it.each([true, false])('opens tasks and advances once per keystroke outside IME and dialogs (mac=%s)', mac => {
  platform.mac = mac
  const mods = { metaKey: mac, ctrlKey: !mac, shiftKey: true }
  for (const key of ['J', '>']) {
    expect(press(key, { ...mods, isComposing: true }).defaultPrevented).toBe(false)
    expect(press(key, { ...mods, repeat: true }).defaultPrevented).toBe(false)
    ui.overlay = 'commands' as never
    expect(press(key, mods).defaultPrevented).toBe(false)
    ui.overlay = null
    expect(press(key, mods).defaultPrevented).toBe(true)
  }
  expect(run.mock.calls).toEqual([['agent.tasks'], ['agent.nextTask']])
})

it('executes only the new owner and disables old bindings immediately', () => {
  state.shortcutOverrides = assignShortcuts('agent.ask', ['Mod+s'], {}, true)
  press('s')
  expect(run).toHaveBeenCalledExactlyOnceWith('agent.ask')
  expect(press('A', { shiftKey: true }).defaultPrevented).toBe(false)
})

it('records before dispatch and prevents other key handlers, including Escape', () => {
  const record = vi.fn(), bubble = vi.fn()
  const stop = startShortcutRecording(record)
  window.addEventListener('keydown', dispatchShortcut, true)
  window.addEventListener('keydown', bubble)
  try {
    press('s'); press('Escape', { metaKey: false })
    expect(record).toHaveBeenCalledTimes(2)
    expect(run).not.toHaveBeenCalled()
    expect(bubble).not.toHaveBeenCalled()
  } finally { stop(); window.removeEventListener('keydown', dispatchShortcut, true); window.removeEventListener('keydown', bubble) }
})

it('blocks app actions throughout the shortcut dialog while leaving its buttons keyboard accessible', () => {
  const dialog = document.createElement('div')
  dialog.setAttribute('data-shortcut-dialog', '')
  const button = document.createElement('button')
  dialog.append(button)
  document.body.append(dialog)
  button.focus()
  expect(press('A', { shiftKey: true }).defaultPrevented).toBe(false)
  expect(press('Enter', { metaKey: false }).defaultPrevented).toBe(false)
  expect(run).not.toHaveBeenCalled()
})

it('respects modal state, tree focus and terminal-owned font input', () => {
  ui.overlay = 'commands' as never
  expect(press('A', { shiftKey: true }).defaultPrevented).toBe(false)
  ui.overlay = null
  expect(press('r').defaultPrevented).toBe(false)
  const tree = document.createElement('div'); tree.setAttribute('data-shortcut-tree', ''); tree.tabIndex = 0
  document.body.append(tree); tree.focus()
  expect(press('r').defaultPrevented).toBe(true)
  terminal.focused = true
  expect(press('=').defaultPrevented).toBe(false)
})

it('handles editor Option bindings inside CodeMirror while preserving ordinary text fields', () => {
  const editor = document.createElement('div'); editor.className = 'cm-editor'
  const content = document.createElement('div'); content.setAttribute('contenteditable', 'true'); content.tabIndex = 0
  editor.append(content); document.body.append(editor); content.focus()
  expect(press('z', { metaKey: false, altKey: true, code: 'KeyZ' }).defaultPrevented).toBe(true)
  expect(run).toHaveBeenCalledExactlyOnceWith('view.wordWrap')
  const input = document.createElement('input'); document.body.append(input); input.focus()
  expect(press('z', { metaKey: false, altKey: true, code: 'KeyZ' }).defaultPrevented).toBe(false)
})

it('does not dispatch close shortcuts while the active chat is running', () => {
  state.closeBlocked = true
  expect(press('w').defaultPrevented).toBe(false)
  expect(run).not.toHaveBeenCalledWith('tab.closeCurrent')

  state.closeBlocked = false
  expect(press('w').defaultPrevented).toBe(true)
  expect(run).toHaveBeenCalledExactlyOnceWith('tab.closeCurrent')
})


it('dispatches the history find shortcut from its search field while workspace editor scopes remain blocked', () => {
  ui.historyOpen = true
  const drawer = document.createElement('div'); drawer.setAttribute('data-history-drawer', '')
  const input = document.createElement('input'); drawer.append(input); document.body.append(drawer); input.focus()
  expect(press('f').defaultPrevented).toBe(true)
  expect(run).toHaveBeenCalledExactlyOnceWith('editor.find')
  expect(press('z', { metaKey: false, altKey: true, code: 'KeyZ' }).defaultPrevented).toBe(false)
})

it('blocks shortcuts while an unsaved-changes dialog is open', () => {
  ui.unsavedReq = { title: 'Unsaved' }
  expect(press('s').defaultPrevented).toBe(false)
  expect(run).not.toHaveBeenCalled()
})

it('leaves raw Ctrl shortcuts to the terminal on macOS while keeping Cmd app shortcuts working', () => {
  terminal.focused = true
  expect(press('g', { metaKey: false, ctrlKey: true }).defaultPrevented).toBe(false)
  state.shortcutOverrides = assignShortcuts('view.commands', ['Ctrl+k'], {}, true)
  expect(press('k', { metaKey: false, ctrlKey: true }).defaultPrevented).toBe(false)
  expect(run).not.toHaveBeenCalled()

  expect(press('g', { metaKey: true, ctrlKey: false }).defaultPrevented).toBe(true)
  expect(run).toHaveBeenCalledExactlyOnceWith('view.quickOpen')
})

it('exempts Ctrl+G in the terminal on non-macOS platforms while keeping it outside the terminal', () => {
  platform.mac = false
  terminal.focused = true
  expect(press('g', { metaKey: false, ctrlKey: true }).defaultPrevented).toBe(false)
  expect(run).not.toHaveBeenCalled()

  terminal.focused = false
  expect(press('g', { metaKey: false, ctrlKey: true }).defaultPrevented).toBe(true)
  expect(run).toHaveBeenCalledExactlyOnceWith('view.quickOpen')
})

it('navigates in the editor but leaves input fields, terminal and composition alone', () => {
  const host = document.createElement('div')
  host.setAttribute('data-editor-host', '')
  host.className = 'cm-editor'
  const content = document.createElement('div')
  content.tabIndex = 0
  content.setAttribute('contenteditable', 'true')
  host.append(content)
  document.body.append(host)
  content.focus()
  const ctrl = { metaKey: false, ctrlKey: true }
  expect(press('-', ctrl).defaultPrevented).toBe(true)
  expect(run).toHaveBeenLastCalledWith('view.back')
  expect(press('_', { ...ctrl, shiftKey: true }).defaultPrevented).toBe(true)
  expect(run).toHaveBeenLastCalledWith('view.forward')
  expect(press('-', { ...ctrl, isComposing: true }).defaultPrevented).toBe(false)
  platform.mac = false
  const alt = { metaKey: false, altKey: true }
  expect(press('ArrowLeft', alt).defaultPrevented).toBe(true)
  expect(press('ArrowRight', alt).defaultPrevented).toBe(true)
  const field = document.createElement('textarea')
  document.body.append(field)
  field.focus()
  expect(press('ArrowLeft', alt).defaultPrevented).toBe(false)
  field.blur()
  terminal.focused = true
  expect(press('ArrowRight', alt).defaultPrevented).toBe(false)
  expect(press('b', ctrl).defaultPrevented).toBe(false)
})

it('toggles the sidebar once per stroke and respects custom ownership', () => {
  expect(press('b').defaultPrevented).toBe(true)
  expect(press('b', { repeat: true }).defaultPrevented).toBe(false)
  expect(run).toHaveBeenCalledExactlyOnceWith('view.sidebar')
  state.shortcutOverrides = assignShortcuts('view.sidebar', ['Mod+Shift+b'], {}, true)
  expect(press('b').defaultPrevented).toBe(false)
  expect(press('B', { shiftKey: true }).defaultPrevented).toBe(true)
})

it('blocks app shortcuts while the shared overlay stack owns a layer', async () => {
  const { nextOverlayOrder, registerOverlay, unregisterOverlay } = await import('../components/overlay/overlayStack')
  const layer = document.createElement('div')
  document.body.append(layer)
  const id = registerOverlay({
    order: nextOverlayOrder(),
    kind: 'modal',
    modal: true,
    layer,
    content: () => null,
    previousFocus: null,
    trapFocus: true,
    restoreFocus: false,
    requestClose: () => {},
  })
  try {
    expect(press('s').defaultPrevented).toBe(false)
    expect(run).not.toHaveBeenCalled()
  } finally {
    unregisterOverlay(id)
    layer.remove()
  }
})
