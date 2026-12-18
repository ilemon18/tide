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

type FitRequest = 'resize' | 'repaint' | 'restore' | 'activate'

/** Merge resize, font and activation events into one fit. If geometry is unavailable,
 * ResizeObserver or the end of the drag will wake the pending repaint without polling. */
export function createTerminalFitScheduler(
  visible: () => boolean,
  ready: () => boolean,
  fit: (reason: FitRequest) => void,
) {
  let frame: number | undefined
  let pending: FitRequest = 'resize'
  const priority = { resize: 0, repaint: 1, restore: 2, activate: 3 }

  function cancel() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    pending = 'resize'
  }

  function request(reason: FitRequest) {
    if (!visible()) return
    if (priority[reason] > priority[pending]) pending = reason
    if (frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      if (!visible()) return cancel()
      if (!ready()) return
      const next = pending
      pending = 'resize'
      fit(next)
    })
  }

  return { request, cancel }
}
