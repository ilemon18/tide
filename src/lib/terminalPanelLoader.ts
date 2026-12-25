let panel: Promise<typeof import('../components/TerminalPanel')> | undefined

export function loadTerminalPanel() {
  return panel ??= import('../components/TerminalPanel').catch(error => {
    panel = undefined
    throw error
  })
}

export function preloadTerminalPanel() {
  void loadTerminalPanel().catch(() => {
    // A speculative load can fail. Let the next open retry.
  })
}
