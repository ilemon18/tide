/** Keep only the newest movement. Release can flush it synchronously, cancellation discards it. */
export function dragFrame<T>(paint: (value: T) => void) {
  let frame: number | null = null
  let latest: T
  const cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
  }
  const run = () => {
    frame = null
    paint(latest)
  }
  return {
    get pending() { return frame !== null },
    request(value: T) {
      latest = value
      if (frame === null) frame = requestAnimationFrame(run)
    },
    flush() {
      if (frame === null) return
      cancel()
      run()
    },
    cancel,
  }
}
