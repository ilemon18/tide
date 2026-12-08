type Side = 'left' | 'right'
type Axis = 'scrollTop' | 'scrollLeft'
type Position = Pick<HTMLElement, Axis>
const SIDES: readonly Side[] = ['left', 'right']
const AXES: readonly Axis[] = ['scrollTop', 'scrollLeft']

/** Context rows kept above the first change when a diff opens; fixed so the terminal height cannot shift it */
export const FIRST_CHANGE_CONTEXT_ROWS = 3

/**
 * Offset of the first changed row inside the pane's scrollable content, minus the context rows.
 *
 * Measured against the content wrapper instead of `scrollTop` so the answer cannot be skewed by a clamped
 * write or by the browser adjusting the scroll position after a content swap. Returns null while the rows
 * are not rendered yet (loading, binary, unchanged patch).
 */
export function firstChangeOffset(pane: HTMLElement, contextRows = FIRST_CHANGE_CONTEXT_ROWS): number | null {
  const target = pane.querySelector<HTMLElement>('[data-diff-change="1"]')
  if (!target) return null
  const base = (pane.firstElementChild ?? pane).getBoundingClientRect().top
  const targetRect = target.getBoundingClientRect()
  return Math.max(0, targetRect.top - base - targetRect.height * contextRows)
}

export type DiffScrollOptions = {
  /** Called for real pane input after the other pane was written; programmatic echoes never call it. */
  onInput?: (side: Side) => void
}

export type DiffScroll = {
  /** Register (or clear) the real scrolling element of one side; a late mount joins the other side's offset. */
  setPane(side: Side, el: HTMLElement | null): void
  /** Clear one side, but only when it still holds the element the caller registered. */
  detachPane(side: Side, el?: HTMLElement | null): void
  jumpTo(top: number): void
  reset(): void
  flush(): void
  cancel(): void
  destroy(): void
}

/**
 * Side-by-side panes kept in step through their real scroll elements.
 *
 * The module owns one passive native `scroll` listener per element, so a pane that mounts later (the
 * CodeMirror `.cm-scroller` only exists after a language chunk loads) joins without React wiring. Input is
 * mirrored synchronously inside the event: a frame delay made fast trackpad scrolling look unsynchronized.
 * Before every programmatic write the target is marked with the position it actually settled on (the browser
 * may clamp it), so the echo it emits is dropped instead of being mirrored back.
 */
export function createDiffScroll(options: DiffScrollOptions = {}): DiffScroll {
  const panes: Record<Side, HTMLElement | null> = { left: null, right: null }
  /** Last position observed or applied per element; a scroll event matching it carries no movement. */
  let observed = new WeakMap<HTMLElement, Position>()
  /** Position a programmatic write settled on; its own scroll echo must not be mirrored back. */
  let suppressed = new WeakMap<HTMLElement, Position>()
  /** Position a programmatic write asked for, so a clamped follower is not asked for it again. */
  let requested = new WeakMap<HTMLElement, Position>()
  const listeners = new WeakMap<HTMLElement, () => void>()
  /** Side of the latest real input; flush() re-applies it before callers capture progress or relayout. */
  let lastSource: Side | null = null

  const read = (el: HTMLElement): Position => ({ scrollTop: el.scrollTop, scrollLeft: el.scrollLeft })
  const other = (side: Side): Side => (side === 'left' ? 'right' : 'left')

  const write = (el: HTMLElement, position: Partial<Position>) => {
    const asked: Position = requested.get(el) ?? read(el)
    for (const axis of AXES) {
      const value = position[axis]
      if (value === undefined) continue
      asked[axis] = value
      if (el[axis] !== value) el[axis] = value
    }
    requested.set(el, asked)
    // Read back: a shorter or narrower pane clamps the request, and its echo reports that clamped value.
    const landed = read(el)
    suppressed.set(el, landed)
    observed.set(el, landed)
  }

  const handle = (side: Side) => {
    const el = panes[side]
    if (!el) return
    const position = read(el)
    const previous = observed.get(el) ?? position
    const echo = suppressed.get(el)
    if (echo) {
      suppressed.delete(el)
      if (echo.scrollTop === position.scrollTop && echo.scrollLeft === position.scrollLeft) {
        observed.set(el, position)
        return
      }
      // The pane moved again before that echo arrived, so the movement is real input: fall through.
    }
    observed.set(el, position)
    const update: Partial<Position> = {}
    let changed = false
    for (const axis of AXES) {
      if (position[axis] === previous[axis]) continue
      update[axis] = position[axis]
      changed = true
    }
    if (!changed) return
    // The pane moved on its own: forget any earlier request for that axis so a later flush can re-ask.
    const asked = requested.get(el)
    if (asked) {
      for (const axis of AXES) if (update[axis] !== undefined) asked[axis] = position[axis]
    }
    lastSource = side
    const target = panes[other(side)]
    if (target) write(target, update)
    options.onInput?.(side)
  }

  const cancel = () => {
    suppressed = new WeakMap()
    observed = new WeakMap()
    requested = new WeakMap()
    lastSource = null
    // Re-baseline what is on screen so a late echo of an old write is not read as fresh input.
    for (const side of SIDES) {
      const el = panes[side]
      if (el) observed.set(el, read(el))
    }
  }

  const setPane = (side: Side, el: HTMLElement | null) => {
    if (panes[side] === el) return
    const previous = panes[side]
    if (previous) {
      const listener = listeners.get(previous)
      if (listener) previous.removeEventListener('scroll', listener)
      listeners.delete(previous)
    }
    panes[side] = null
    if (!el) return
    panes[side] = el
    const listener = () => handle(side)
    listeners.set(el, listener)
    el.addEventListener('scroll', listener, { passive: true })
    observed.set(el, read(el))
    // A pane that mounts after the other already scrolled joins at the current offset.
    const leader = panes[other(side)]
    if (leader) write(el, read(leader))
  }

  return {
    setPane,
    detachPane(side, el) {
      if (el && panes[side] !== el) return
      setPane(side, null)
    },
    jumpTo(top) {
      cancel()
      for (const side of SIDES) {
        const pane = panes[side]
        if (pane) write(pane, { scrollTop: top })
      }
    },
    reset: cancel,
    flush() {
      // Writes are immediate; this only re-applies the latest input if the browser moved a pane without an
      // event before callers capture progress or relayout. An axis already asked for is skipped: a clamped
      // follower cannot get any closer, and re-asking would only churn writes.
      if (!lastSource) return
      const el = panes[lastSource]
      const target = panes[other(lastSource)]
      if (!el || !target) return
      const source = read(el)
      const asked = requested.get(target)
      const update: Partial<Position> = {}
      for (const axis of AXES) {
        if (source[axis] !== target[axis] && asked?.[axis] !== source[axis]) update[axis] = source[axis]
      }
      if (update.scrollTop !== undefined || update.scrollLeft !== undefined) write(target, update)
    },
    cancel,
    destroy() {
      for (const side of SIDES) setPane(side, null)
      cancel()
    },
  }
}
