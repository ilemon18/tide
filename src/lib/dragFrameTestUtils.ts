import { vi } from 'vitest'

/** Advance exactly one paint, leaving callbacks scheduled during it for the next one. */
export function stubDragFrames() {
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
  return {
    get size() { return frames.size },
    paint() {
      for (const key of [...frames.keys()]) {
        const callback = frames.get(key)
        frames.delete(key)
        callback?.(0)
      }
    },
  }
}
