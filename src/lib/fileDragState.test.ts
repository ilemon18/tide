// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { stubDragFrames } from './dragFrameTestUtils'
import { beginFilePointerDrag, useFileDragGhost } from './fileDragState'

const { openFileInGroup } = vi.hoisted(() => ({ openFileInGroup: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../store/tabs', () => ({
  useTabs: { getState: () => ({ openFileInGroup, setActiveGroup: vi.fn() }) },
}))

afterEach(() => {
  window.dispatchEvent(new Event('pointercancel'))
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it('samples the latest file target once per frame and honors a folder reached before release', () => {
  const pane = document.createElement('div')
  pane.dataset.group = 'secondary'
  const folder = document.createElement('div')
  Object.assign(folder.dataset, { dropDir: 'true', dropRoot: '/repo', dropRel: 'src' })
  document.body.append(pane, folder)
  const hit = vi.fn((x: number) => x > 100 ? pane : folder)
  const previous = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: hit })
  const frames = stubDragFrames()
  const onDropDir = vi.fn()
  const pointer = (type: string, clientX: number) => window.dispatchEvent(new MouseEvent(type, { clientX }))
  try {
    beginFilePointerDrag({ button: 0, clientX: 0, clientY: 0 } as Parameters<typeof beginFilePointerDrag>[0],
      { root: '/repo', rel: 'a.ts' }, { onDropDir })
    pointer('pointermove', 40)
    pointer('pointermove', 200)
    expect(frames.size).toBe(1)
    frames.paint()
    expect(hit).toHaveBeenCalledOnce()
    expect(pane.dataset.dropTarget).toBe('true')
    pointer('pointermove', 180)
    pointer('pointerup', 50)
    expect(onDropDir).toHaveBeenCalledWith({ root: '/repo', rel: 'src' })
    expect(openFileInGroup).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
    expect(useFileDragGhost.getState().ghost).toBeNull()
    expect(pane.dataset.dropTarget).toBeUndefined()
  } finally {
    if (previous) Object.defineProperty(document, 'elementFromPoint', previous)
    else Reflect.deleteProperty(document, 'elementFromPoint')
  }
})
