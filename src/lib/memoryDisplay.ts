export const MEMORY_REFRESH_INTERVAL_MS = 30 * 1000

export function memoryMegabytes(bytes: number): number {
  return Math.round(bytes / (1024 * 1024))
}

/** Run one sample on foreground entry and pause the timer while the window is unfocused or hidden. */
export function watchForegroundMemory(
  sample: () => void,
  targetWindow: Window = window,
  targetDocument: Document = document,
): () => void {
  let timer: number | null = null
  let alive = true
  const foreground = () => targetDocument.visibilityState === 'visible' && targetDocument.hasFocus()

  const stop = () => {
    if (timer === null) return
    targetWindow.clearInterval(timer)
    timer = null
  }
  const sampleIfForeground = () => {
    if (!foreground()) {
      stop()
      return
    }
    sample()
  }
  const start = () => {
    if (!alive || !foreground() || timer !== null) return
    sample()
    timer = targetWindow.setInterval(sampleIfForeground, MEMORY_REFRESH_INTERVAL_MS)
  }
  const onBlur = () => stop()
  const onVisibilityChange = () => {
    if (foreground()) start()
    else stop()
  }

  targetWindow.addEventListener('focus', start)
  targetWindow.addEventListener('blur', onBlur)
  targetDocument.addEventListener('visibilitychange', onVisibilityChange)
  start()

  return () => {
    alive = false
    stop()
    targetWindow.removeEventListener('focus', start)
    targetWindow.removeEventListener('blur', onBlur)
    targetDocument.removeEventListener('visibilitychange', onVisibilityChange)
  }
}
