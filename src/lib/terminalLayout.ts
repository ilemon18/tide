/** The shell gutter occupies eight pixels inside the right-hand editor region. */
export function terminalAvailableHeight(regionHeight: number): number {
  return Math.max(120, regionHeight - 8)
}

export function dragTerminalHeight(savedHeight: number, maximized: boolean, delta: number, regionHeight: number) {
  const fullHeight = Math.max(120, regionHeight)
  const available = terminalAvailableHeight(regionHeight)
  const height = (maximized ? fullHeight : Math.min(savedHeight, available)) - delta
  return height >= fullHeight - 2
    ? { maximized: true, height: savedHeight }
    : { maximized: false, height: Math.max(120, Math.min(height, available)) }
}
