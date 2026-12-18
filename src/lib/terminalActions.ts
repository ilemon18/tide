/**
 * Terminal actions (copy/paste/select all/clear) live on the mounted xterm instance, not in a store.
 * `TerminalPanel` renders the context menu but does not own the terminal, so each `TerminalView`
 * registers its handlers here and the menu dispatches by tab id. Same shape as `terminalSelection`:
 * the menu disappears with the panel, so registrations are dropped on teardown.
 */
export type TerminalActions = {
  readOutput: () => import('./terminalTools').TerminalExcerpt
  /** Whether a selection exists right now; read when the menu opens, not stored. */
  hasSelection: () => boolean
  /** Copy the current selection as plain text (no-op without one). */
  copy: () => void
  /** Copy the current selection as styled HTML with a plain-text alternative. */
  copyHtml: () => void
  selectAll: () => void
  /** Read the clipboard and feed it to the shell, with bracketed-paste handling. */
  paste: () => void
  clear: () => void
  /** End the shell but keep the tab, which then shows the exited banner and a Restart action. */
  kill: () => void
}

const actions = new Map<string, TerminalActions>()

export function registerTerminalActions(tabId: string, value: TerminalActions): () => void {
  actions.set(tabId, value)
  return () => {
    if (actions.get(tabId) === value) actions.delete(tabId)
  }
}

/** The live handlers for a tab, or null before its view mounted (or after it tore down). */
export function terminalActions(tabId: string | null): TerminalActions | null {
  return tabId ? actions.get(tabId) ?? null : null
}