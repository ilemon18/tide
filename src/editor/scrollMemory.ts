/**
 * Scroll position per tab/pane. There is one EditorView per pane and switching tabs goes through setState, so
 * this records where the reader was before leaving and writes it back on return; otherwise every file shares
 * one scroll offset.
 *
 * A position is a *visible-line anchor* (1-based line plus the offset inside that line) together with the
 * horizontal offset. The raw pixel `top` is only a fallback for a view that cannot be measured yet (before the
 * first layout). Pixels alone drift whenever line heights or line counts change — formatting, replace-all or a
 * disk reload — while a line anchor keeps the same visible row under the viewport.
 */
import { EditorState, StateEffect, type Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

export type ScrollSpot = {
  top: number
  left: number
  /** 1-based line at the top of the viewport (absent when the view could not be measured) */
  line?: number
  /** Distance from the top of `line` to the top of the viewport, in pixels */
  offset?: number
}

const spots = new Map<string, ScrollSpot>()
const MAX_ENTRIES = 64

/** Capture the viewport as a line anchor plus horizontal offset, falling back to raw pixels when unmeasured. */
export function captureScrollSpot(view: EditorView): ScrollSpot {
  const top = Math.max(0, view.scrollDOM.scrollTop)
  const left = Math.max(0, view.scrollDOM.scrollLeft)
  try {
    const block = view.lineBlockAtHeight(top)
    const line = view.state.doc.lineAt(block.from)
    const lineTop = view.lineBlockAt(line.from).top
    const offset = top - lineTop
    if (line.number >= 1 && Number.isFinite(offset)) {
      return { top, left, line: line.number, offset }
    }
  } catch {
    // Hidden / freshly mounted view: measurement is not available yet, fall back to the pixel offset.
  }
  return { top, left }
}

export function rememberScroll(id: string, spot: ScrollSpot | number, left = 0) {
  const value: ScrollSpot = typeof spot === 'number' ? { top: spot, left } : spot
  if (!Number.isFinite(value.top) || value.top < 0) return
  const entry: ScrollSpot = {
    top: value.top,
    left: Number.isFinite(value.left) && value.left > 0 ? value.left : 0,
  }
  if (value.line !== undefined && Number.isFinite(value.line)) entry.line = Math.max(1, Math.floor(value.line))
  if (value.offset !== undefined && Number.isFinite(value.offset)) entry.offset = value.offset
  // Re-insert so the Map's insertion order equals recency of use
  spots.delete(id)
  spots.set(id, entry)
  while (spots.size > MAX_ENTRIES) {
    const oldest = spots.keys().next().value
    if (oldest === undefined) break
    spots.delete(oldest)
  }
}

export function recallScroll(id: string): ScrollSpot | undefined {
  return spots.get(id)
}

export function forgetScroll(id: string) {
  spots.delete(id)
}

/**
 * One-shot relative position (0–1) handed over from a view that is about to disappear — the empty diff
 * switching to the file tab — so the editor lands where the reader was. Keyed by the tab that will read
 * it: a pixel offset does not transfer between diff rows and the editor's own font metrics.
 */
const ratios = new Map<string, number>()

export function handOffScrollRatio(id: string, ratio: number) {
  if (!Number.isFinite(ratio)) return
  ratios.set(id, Math.min(1, Math.max(0, ratio)))
}

/** Consume the handoff once: only the mount that opens the receiving tab applies it */
export function takeScrollRatio(id: string): number | undefined {
  const ratio = ratios.get(id)
  if (ratio !== undefined) ratios.delete(id)
  return ratio
}

export function dropScrollRatio(id: string) {
  ratios.delete(id)
}

/** Closing a tab: clear its position in every panel (keys look like `primary:<tabId>`) */
export function forgetScrollForTab(tabId: string) {
  for (const key of [...spots.keys()]) {
    if (key === tabId || key.endsWith(`:${tabId}`)) spots.delete(key)
  }
}

/** Move positions to the new tab id after a rename (both panes' records follow) */
export function rekeyScroll(from: string, to: string) {
  for (const key of [...spots.keys()]) {
    const spot = spots.get(key)!
    if (key === from) {
      spots.delete(from)
      spots.set(to, spot)
    } else if (key.endsWith(`:${from}`)) {
      const prefix = key.slice(0, -from.length)
      spots.delete(key)
      spots.set(prefix + to, spot)
    }
  }
}

/** Target id of the last restore: the next-frame fallback correction only applies while the view still shows it */
let lastRestoreId: string | null = null

/**
 * Bumped whenever a reveal (search hit / jump to line) takes over the position. A restore started before it —
 * typically the "a newly opened file starts on line 1" pin of the very tab just opened — must not write its
 * offset afterwards, or it drags the reader back to the top of the file.
 */
let generation = 0

/** A reveal owns the position from here on: drop the pending restore writes */
export function cancelScrollCorrection() {
  generation += 1
  lastRestoreId = null
}

function maxScrollTop(view: EditorView): number {
  return Math.max(0, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight)
}

/** Resolve a spot to a scrollTop, preferring the line anchor over the stored pixel offset. */
function topForSpot(view: EditorView, spot: ScrollSpot): number {
  if (spot.line !== undefined) {
    const doc = view.state.doc
    const line = doc.line(Math.min(Math.max(1, spot.line), doc.lines))
    try {
      return view.lineBlockAt(line.from).top + (spot.offset ?? 0)
    } catch {
      // fall through to the pixel value
    }
  }
  return spot.top
}

/** Write one spot into the scroller, clamped to its current range. */
function writeSpot(view: EditorView, spot: ScrollSpot) {
  const top = Math.max(0, Math.min(topForSpot(view, spot), maxScrollTop(view)))
  const left = Math.max(0, spot.left)
  if (Math.abs(view.scrollDOM.scrollTop - top) > 1) view.scrollDOM.scrollTop = top
  if (Math.abs(view.scrollDOM.scrollLeft - left) > 1) view.scrollDOM.scrollLeft = left
}

/**
 * A scheduled write only lands while the view still shows `expected`'s document. Compares the doc identity, so
 * a legitimate reconfigure / selection dispatch on the same tab (which keeps the same Text) does not cancel the
 * restore, while a fast tab switch (a different doc) does.
 */
function sameDoc(view: EditorView, expected?: EditorState): boolean {
  return expected === undefined || view.state.doc === expected.doc
}

/**
 * Write a line-anchored spot back into the view. The content height is still an estimate right after a state
 * swap, so write synchronously, again in the measure write phase and once more on the next frame — otherwise a
 * long file clamps to a shorter estimate and lands visibly above the intended row.
 */
export function restoreScrollSpot(view: EditorView, spot: ScrollSpot, expected?: EditorState) {
  const mine = generation
  const write = () => {
    if (mine !== generation) return
    writeSpot(view, spot)
  }
  write()
  view.requestMeasure({ read: () => undefined, write: () => write() })
  requestAnimationFrame(() => {
    if (mine !== generation || !view.dom.isConnected || !sameDoc(view, expected)) return
    writeSpot(view, spot)
  })
}

/**
 * Write the remembered position back into the view, or go to the top when nothing is recorded. Prefers the
 * remembered line anchor; `currentSpot` is used for a background reload of the same tab (`keepCurrent`) or when
 * nothing was recorded. `ratio` is a position handed over from another view (an empty diff that became this
 * file tab): it wins over both and is applied once the view has its real height.
 */
export function restoreScroll(
  view: EditorView,
  id: string,
  currentSpot: ScrollSpot,
  keepCurrent = false,
  ratio?: number,
  expected?: EditorState,
) {
  const remembered = recallScroll(id)
  const spot = keepCurrent || remembered === undefined ? currentSpot : remembered
  lastRestoreId = id
  const mine = generation

  const write = () => {
    if (mine !== generation) return
    writeSpot(view, spot)
  }

  if (ratio !== undefined) {
    const clamped = Math.min(1, Math.max(0, ratio))
    const writeRatio = () => {
      if (mine !== generation) return
      const top = Math.round(clamped * maxScrollTop(view))
      if (Math.abs(view.scrollDOM.scrollTop - top) > 1) view.scrollDOM.scrollTop = top
      const left = Math.max(0, spot.left)
      if (Math.abs(view.scrollDOM.scrollLeft - left) > 1) view.scrollDOM.scrollLeft = left
    }
    writeRatio()
    view.requestMeasure({ read: () => undefined, write: () => writeRatio() })
    // The content height settles only after a measure: write the ratio once more on the next frame so a long
    // file does not land visibly short.
    requestAnimationFrame(() => {
      if (mine !== generation || !view.dom.isConnected || !sameDoc(view, expected)) return
      writeRatio()
    })
    return
  }

  const atTop = spot.line === undefined && spot.top <= 0
  write()
  view.requestMeasure({ read: () => undefined, write: () => write() })
  requestAnimationFrame(() => {
    if (mine !== generation || lastRestoreId !== id || !view.dom.isConnected || !sameDoc(view, expected)) return
    // A newly opened file must stay on the first line: recheck after this frame's render and measure finish.
    if (atTop) {
      if (Math.abs(view.scrollDOM.scrollTop) > 1) view.scrollDOM.scrollTop = 0
      return
    }
    write()
  })
}

/**
 * The next document-changing transaction keeps the current viewport. A command that replaces text (replace-all,
 * conflict accept, mirrored edits) is wrapped as `withPreservedScroll(view, () => run())`: CodeMirror's own
 * `scrollSnapshot` captures the visible line, offset and horizontal position, and this transaction extender maps
 * that snapshot through the command's changes and appends it as a scroll effect. When the command produces no
 * document change, the armed snapshot is dropped and later transactions are untouched.
 */
let pendingSnapshot: ReturnType<EditorView['scrollSnapshot']> | null = null

export const scrollSnapshotExtension: Extension = EditorState.transactionExtender.of((tr) => {
  if (!pendingSnapshot || !tr.docChanged) return null
  const snapshot = pendingSnapshot
  pendingSnapshot = null
  return { effects: StateEffect.mapEffects([snapshot], tr.changes) }
})

export function withPreservedScroll<T>(view: EditorView, run: () => T): T {
  let snapshot: ReturnType<EditorView['scrollSnapshot']>
  try {
    snapshot = view.scrollSnapshot()
  } catch {
    // A view that cannot report its anchor (not measured yet): run the command without preservation rather
    // than failing it.
    return run()
  }
  const previous = pendingSnapshot
  pendingSnapshot = snapshot
  try {
    return run()
  } finally {
    // Not consumed (no doc change) or already consumed by an earlier transaction: never leak into a later one.
    pendingSnapshot = previous
  }
}
