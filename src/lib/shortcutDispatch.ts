import { COMMANDS } from './commandRegistry'
import { buildCommands, commandAvailable } from './commands'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { terminalFocused } from '../store/terminal'
import { isMac } from './paths'
import { captureShortcutRecording, resolveShortcuts, shortcutFromEvent, shortcutIdentity } from './shortcuts'
import { hasOpenOverlay } from '../components/overlay/overlayStack'

export function openEverywhere() {
  const ui = useUi.getState()
  if (ui.confirmReq || ui.promptReq || ui.unsavedReq || ui.overlay || hasOpenOverlay() ||
      document.querySelector('[data-shortcut-dialog]') || terminalFocused()) return
  ui.setOverlay('everywhere')
}

export function dispatchShortcut(event: KeyboardEvent): boolean {
  if (captureShortcutRecording(event)) return true
  if (event.defaultPrevented || event.key === 'Escape') return false
  const ui = useUi.getState()
  if (ui.confirmReq || ui.promptReq || ui.unsavedReq || ui.overlay || hasOpenOverlay() || document.querySelector('[data-shortcut-dialog]')) return false
  const mac = isMac()
  const { shortcutOverrides, shortcutPreset } = useSettings.getState()
  const key = shortcutFromEvent(event, mac)
  if (!key) return false
  // Candidate selection/composition always owns ordinary text. Modified app shortcuts remain usable
  // with WebKit's Process events, just as they were before customization.
  if ((event.isComposing || event.keyCode === 229) && !event.metaKey && !event.ctrlKey) return false
  const identity = shortcutIdentity(key, mac)
  const resolved = resolveShortcuts(shortcutOverrides, mac, shortcutPreset)
  const definition = COMMANDS.find(command => resolved[command.id]?.some(binding => shortcutIdentity(binding, mac) === identity))
  if (!definition || !commandAvailable(definition.id)) return false
  if ((definition.id === 'agent.tasks' || definition.id === 'agent.nextTask') &&
    (event.repeat || event.isComposing || event.keyCode === 229)) return false
  if (definition.id === 'context.openOrLatest' && (event.isComposing || event.keyCode === 229)) return false
  const target = event.target instanceof Element ? event.target : null
  const terminal = terminalFocused()
  const field = target?.closest('input, textarea, [contenteditable="true"]')
  const editor = target?.closest('.cm-editor')
  if (field && !editor && !event.metaKey && !event.ctrlKey && !/^F[0-9]+$/.test(event.key)) return false
  const inHistoryDrawer = Boolean(target?.closest('[data-history-drawer]'))
  // Keep terminal input and text navigation local, including Windows readline Ctrl+B.
  if ((definition.id === 'view.back' || definition.id === 'view.forward') &&
    (terminal || (field && !target?.closest('[data-editor-host]')) || event.isComposing || event.keyCode === 229)) return false
  if (definition.id === 'view.sidebar' && terminal && !mac && identity === 'Ctrl+b') return false
  if (definition.scope === 'editor' && !(inHistoryDrawer && definition.id === 'editor.find')) {
    if (terminal || (field && !editor)) return false
  }
  if (definition.scope === 'tree' && !target?.closest('[data-shortcut-tree]')) return false
  if (definition.scope === 'terminal' && !terminal) return false
  // On macOS, raw Ctrl+<key> belongs to the terminal shell/readline/TUI (e.g. Ctrl+G, Ctrl+U),
  // while Cmd+* continues to dispatch app shortcuts.
  if (terminal && mac && event.ctrlKey && !event.metaKey) return false
  // Ctrl+U (and Ctrl+G in terminal) are readline/native control keys on Ctrl platforms.
  if (!event.metaKey && event.ctrlKey) {
    if (definition.id === 'view.structure' && (terminal || field)) return false
    if (!mac && terminal && identity === 'Ctrl+g') return false
  }
  if (event.repeat && ['view.sidebar', 'view.back', 'view.forward', 'agent.ask', 'tab.closeCurrent', 'tab.close', 'tab.newCurrent', 'context.openOrLatest', 'tree.open', 'tree.delete'].includes(definition.id)) return false
  const command = buildCommands(false, definition.id.startsWith('agent.context.')).find(command => command.id === definition.id)
  if (!command) return false
  event.preventDefault()
  event.stopPropagation()
  void Promise.resolve(command.run()).catch(error => console.error('Shortcut command failed', error))
  return true
}
