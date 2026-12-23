import { expect, it } from 'vitest'
import { createDiffScroll } from './diffScroll'

/** A scroll element that clamps like a real browser and delivers its own `scroll` event on demand. */
function pane(maxTop = 2000, maxLeft = 1000) {
  let top = 0
  let left = 0
  const writes: string[] = []
  const listeners = new Map<string, Set<() => void>>()
  const emit = (type: string) => listeners.get(type)?.forEach((listener) => listener())
  const element = {
    get scrollTop() { return top },
    set scrollTop(value: number) { top = Math.max(0, Math.min(maxTop, value)); writes.push('top') },
    get scrollLeft() { return left },
    set scrollLeft(value: number) { left = Math.max(0, Math.min(maxLeft, value)); writes.push('left') },
    addEventListener(type: string, listener: () => void) {
      const set = listeners.get(type) ?? new Set<() => void>()
      set.add(listener)
      listeners.set(type, set)
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener)
    },
  }
  return {
    element: element as unknown as HTMLElement,
    writes,
    /** Deliver the element's scroll event; the browser coalesces programmatic writes into its own echo. */
    scroll: () => emit('scroll'),
    /** Simulate the user gesture that releases a late follower. */
    gesture: (type: string) => emit(type),
    listenerCount: (type = 'scroll') => listeners.get(type)?.size ?? 0,
  }
}

function setup(rightMaxTop = 2000, rightMaxLeft = 1000) {
  const left = pane()
  const right = pane(rightMaxTop, rightMaxLeft)
  const sync = createDiffScroll()
  sync.setPane('left', left.element)
  sync.setPane('right', right.element)
  const side = (name: 'left' | 'right') => (name === 'left' ? left : right)
  const move = (name: 'left' | 'right', top: number, horizontal?: number) => {
    const target = side(name)
    target.element.scrollTop = top
    if (horizontal !== undefined) target.element.scrollLeft = horizontal
    target.scroll()
  }
  const echo = (name: 'left' | 'right') => side(name).scroll()
  return { left, right, sync, move, echo }
}

it('mirrors a native scroll event immediately, without waiting for a frame', () => {
  const { left, right, move } = setup()
  move('left', 400)
  expect(left.element.scrollTop).toBe(400)
  expect(right.element.scrollTop).toBe(400)
  expect(right.writes).toEqual(['top'])
})

it('drops the echo of its own programmatic write instead of writing it back', () => {
  const { left, right, move, echo } = setup()
  move('left', 800)
  expect(right.element.scrollTop).toBe(800)
  echo('right')
  expect(left.element.scrollTop).toBe(800)
  expect(left.writes).toEqual(['top'])
  expect(right.writes).toEqual(['top'])
})

it('does not pull a wide pane back when the narrow follower clamps', () => {
  const { left, right, move, echo } = setup(2000, 100)
  move('left', 200, 800)
  expect(right.element.scrollLeft).toBe(100)
  echo('right')
  expect(left.element.scrollTop).toBe(200)
  expect(left.element.scrollLeft).toBe(800)

  // A later vertical scroll from the follower keeps the wide side's horizontal offset.
  move('right', 400)
  expect(left.element.scrollTop).toBe(400)
  expect(left.element.scrollLeft).toBe(800)

  // ...until the follower is scrolled horizontally itself.
  move('right', 400, 50)
  expect(left.element.scrollLeft).toBe(50)
})

it('lets the latest real input win during a fast reversal', () => {
  const { left, right, move, echo } = setup()
  move('left', 800)
  move('right', 300)
  expect(left.element.scrollTop).toBe(300)
  // The first write's echo is stale: it must not drag the pane the user just took over.
  echo('right')
  expect(left.element.scrollTop).toBe(300)
  expect(right.element.scrollTop).toBe(300)
})

it('retains separate sources for horizontal and vertical movement', () => {
  const { left, right, move } = setup()
  move('left', 0, 500)
  expect(right.element.scrollTop).toBe(0)
  expect(right.element.scrollLeft).toBe(500)
  move('right', 600)
  expect(left.element.scrollTop).toBe(600)
  expect(left.element.scrollLeft).toBe(500)
  expect(right.element.scrollLeft).toBe(500)
})

it('recognizes a clamped echo and avoids repeated writes at unchanged positions', () => {
  const { left, right, move, echo, sync } = setup(500)
  move('left', 1900)
  expect(right.element.scrollTop).toBe(500)
  expect(left.element.scrollTop).toBe(1900)
  echo('right')
  sync.flush()
  expect(right.writes).toEqual(['top'])

  move('left', 1900)
  expect(right.writes).toEqual(['top'])
  expect(left.element.scrollTop).toBe(1900)
})

it('jumps both panes, cancels stale echoes and preserves horizontal offsets', () => {
  const { left, right, move, echo, sync } = setup()
  move('left', 100, 300)
  move('right', 900)
  sync.jumpTo(500)
  expect([left.element.scrollTop, right.element.scrollTop]).toEqual([500, 500])
  expect([left.element.scrollLeft, right.element.scrollLeft]).toEqual([300, 300])
  echo('left')
  echo('right')
  expect([left.element.scrollTop, right.element.scrollTop]).toEqual([500, 500])
})

it('flushes the settled position before callers capture progress', () => {
  const { left, right, move, sync } = setup()
  move('right', 700)
  expect(left.element.scrollTop).toBe(700)
  sync.flush()
  expect(left.element.scrollTop).toBe(700)
  expect(left.writes).toEqual(['top'])
  expect(right.writes).toEqual(['top'])
})

it('drops stale writes on reset and still follows the next real input', () => {
  const { left, right, move, echo, sync } = setup()
  move('left', 800)
  sync.reset()
  right.element.scrollTop = 800
  echo('right')
  expect(left.element.scrollTop).toBe(800)

  move('left', 900)
  expect(right.element.scrollTop).toBe(900)
})

it('joins a pane that mounts after the other one already moved', () => {
  const left = pane()
  const right = pane()
  const sync = createDiffScroll()
  sync.setPane('left', left.element)
  left.element.scrollTop = 600
  left.scroll()
  sync.setPane('right', right.element)
  expect(right.element.scrollTop).toBe(600)
})

it('reports every pane moved by a programmatic write so virtual viewports can refresh before paint', () => {
  const left = pane()
  const right = pane()
  const written: HTMLElement[] = []
  const sync = createDiffScroll({ onWrite: (el) => written.push(el) })
  sync.setPane('left', left.element)
  sync.setPane('right', right.element)

  left.element.scrollTop = 500
  left.scroll()
  expect(written).toEqual([right.element])

  written.length = 0
  sync.jumpTo(900)
  expect(written).toEqual([left.element, right.element])

  // Writing an unchanged offset does not move the pane, so it needs no extra measure.
  written.length = 0
  sync.jumpTo(900)
  expect(written).toEqual([])
})

it('removes a detached pane listener and only releases the registered element', () => {
  const { left, sync } = setup()
  const other = pane()
  expect(left.listenerCount()).toBe(1)
  sync.detachPane('left', other.element)
  expect(left.listenerCount()).toBe(1)
  sync.detachPane('left', left.element)
  expect(left.listenerCount()).toBe(0)
  left.element.scrollTop = 500
  left.scroll()
  expect(left.element.scrollTop).toBe(500)
})

it('destroy removes every listener and stops mirroring', () => {
  const { left, right, sync } = setup()
  sync.destroy()
  expect([left.listenerCount(), right.listenerCount()]).toEqual([0, 0])
  left.element.scrollTop = 300
  left.scroll()
  expect(right.element.scrollTop).toBe(0)
})

it('keeps a pane that mounts late at the leader until its layout settles', () => {
  const left = pane()
  const right = pane()
  const sync = createDiffScroll()
  sync.setPane('left', left.element)
  left.element.scrollTop = 480
  left.scroll()
  sync.setPane('right', right.element, { follow: true })
  expect(right.element.scrollTop).toBe(480)

  // CodeMirror's first measure anchors its own scroller; it must not drag the left anchor with it.
  right.element.scrollTop = 0
  right.scroll()
  expect(left.element.scrollTop).toBe(480)
  expect(right.element.scrollTop).toBe(480)

  sync.releaseFollow('right')
  right.element.scrollTop = 120
  right.scroll()
  expect(left.element.scrollTop).toBe(120)
  sync.destroy()
})

it('releases a late follower on a user gesture', () => {
  const left = pane()
  const right = pane()
  const sync = createDiffScroll()
  sync.setPane('left', left.element)
  left.element.scrollTop = 300
  left.scroll()
  sync.setPane('right', right.element, { follow: true })
  right.gesture('wheel')

  right.element.scrollTop = 700
  right.scroll()
  expect(left.element.scrollTop).toBe(700)
  sync.destroy()
})

it('refreshes scrollable extents for a windowed list without changing the scroll positions', () => {
  const { left, right, move, sync } = setup()
  move('left', 400)
  sync.refreshMetrics()
  expect(left.element.scrollTop).toBe(400)
  expect(right.element.scrollTop).toBe(400)
})
