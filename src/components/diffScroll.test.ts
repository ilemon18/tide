import { expect, it } from 'vitest'
import { createDiffScroll, firstChangeOffset } from './diffScroll'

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

function measuredRow(kind: 'line' | 'gap' | 'fold', top: number, height: number, changed = false) {
  let shift = 0
  return {
    previousElementSibling: null as unknown,
    get scrollTop() { return shift },
    set scrollTop(value: number) { shift = value },
    getAttribute: (name: string) => (name === 'data-diff-row' ? kind : null),
    getBoundingClientRect: () => ({ top: top - shift, height }),
    changed,
  }
}

function measuredPane(scrollTop: number, rows: ReturnType<typeof measuredRow>[]) {
  let previous: unknown = null
  rows.forEach((row) => {
    row.previousElementSibling = previous
    row.scrollTop = scrollTop
    previous = row
  })
  const content = { getBoundingClientRect: () => ({ top: -scrollTop }) }
  const target = rows.find((row) => row.changed) ?? null
  return {
    firstElementChild: content,
    querySelector: (selector: string) =>
      selector === '[data-diff-change="1"]' ? target : null,
  } as unknown as HTMLElement
}

it('measures the first change against the scroll content, not the current scroll position', () => {
  const rows = [
    measuredRow('line', 360, 20),
    measuredRow('line', 380, 20),
    measuredRow('line', 400, 20),
    measuredRow('line', 420, 20, true),
  ]
  expect(firstChangeOffset(measuredPane(0, rows))).toBe(360)
  expect(firstChangeOffset(measuredPane(900, rows))).toBe(360)
})

it('skips fold and skipped-run markers when counting context rows', () => {
  const rows = [
    measuredRow('line', 324, 20),
    measuredRow('gap', 344, 24),
    measuredRow('line', 364, 20),
    measuredRow('line', 384, 20),
    measuredRow('line', 404, 20, true),
  ]
  expect(firstChangeOffset(measuredPane(0, rows))).toBe(324)
})

it('reports no offset while the pane has no changed row', () => {
  expect(firstChangeOffset(measuredPane(0, [measuredRow('line', 0, 20)]))).toBeNull()
})

it('clamps to the top when fewer than three context rows exist', () => {
  const rows = [
    measuredRow('line', 0, 20),
    measuredRow('line', 20, 20, true),
  ]
  expect(firstChangeOffset(measuredPane(0, rows))).toBe(0)
})
