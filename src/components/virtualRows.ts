/** Gap and fold bars are fixed-height chrome rows, not source lines. */
export const DIFF_CHROME_ROW_HEIGHT = 24
/** Rows rendered above and below the viewport so a one-frame update never exposes blank rows. */
export const DEFAULT_OVERSCAN = 24

export type RowShape = { kind: 'line' | 'gap' | 'fold'; changed?: boolean }

/** Two virtual panes keep fractional offsets. With a live editor, use a whole CSS pixel height on both sides. */
export function diffLineHeight(fontSize: number, lineHeight: number, editable = false): number {
  const height = fontSize * lineHeight
  return editable ? Math.round(height) : height
}

/** Prefix offsets for a flattened display list; offsets[n] is the scrollable content height. */
export function buildRowOffsets(rows: readonly RowShape[], lineHeight: number): number[] {
  const offsets = new Array<number>(rows.length + 1)
  offsets[0] = 0
  for (let index = 0; index < rows.length; index += 1) {
    offsets[index + 1] = offsets[index] + (rows[index].kind === 'line' ? lineHeight : DIFF_CHROME_ROW_HEIGHT)
  }
  return offsets
}

/** Prefix offsets for a uniform-height list (search results, outline rows), with optional top padding. */
export function fixedRowOffsets(count: number, rowHeight: number, padTop = 0): number[] {
  const rows = Math.max(0, Math.floor(count))
  const offsets = new Array<number>(rows + 1)
  for (let index = 0; index <= rows; index += 1) offsets[index] = padTop + index * rowHeight
  return offsets
}

/** Prefix offsets for mixed-height rows while preserving exact fractional heights. */
export function variableRowOffsets<T>(rows: readonly T[], heightOf: (row: T) => number): number[] {
  const offsets = new Array<number>(rows.length + 1)
  offsets[0] = 0
  for (let index = 0; index < rows.length; index += 1) {
    offsets[index + 1] = offsets[index] + Math.max(0, heightOf(rows[index]))
  }
  return offsets
}

/** First index whose offset is >= value, in [0, offsets.length - 1]. */
export function offsetIndex(offsets: readonly number[], value: number): number {
  let low = 0
  let high = offsets.length - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (offsets[mid] < value) low = mid + 1
    else high = mid
  }
  return low
}

/** Row containing a scroll offset; the end clamps to the final row instead of the empty tail. */
export function rowAtOffset(offsets: readonly number[], value: number): number {
  const count = Math.max(0, offsets.length - 1)
  if (count === 0) return 0
  // A tiny bias keeps an exact row boundary on that row rather than the next one after binary search.
  const top = Math.min(Math.max(0, value), Math.max(0, offsets[count] - 1e-6))
  return Math.min(count - 1, Math.max(0, offsetIndex(offsets, top + 1e-6) - 1))
}

/**
 * Nearest source line reported by `lineOf` at a scroll offset. Chrome rows and rows without a line
 * number (skipped runs, pure deletions, hunk headers) fall forward to the next code row, then back.
 */
export function nearestLineAtOffset<T>(
  rows: readonly T[],
  offsets: readonly number[],
  top: number,
  lineOf: (row: T) => number | null,
): number | null {
  const count = Math.min(rows.length, Math.max(0, offsets.length - 1))
  if (count === 0) return null
  const current = Math.min(count - 1, rowAtOffset(offsets, top))
  for (let index = current; index < count; index += 1) {
    const line = lineOf(rows[index])
    if (line !== null) return line
  }
  for (let index = current - 1; index >= 0; index -= 1) {
    const line = lineOf(rows[index])
    if (line !== null) return line
  }
  return null
}

/** Window of rows that covers [top, top + height], with overscan on both sides. */
export function sliceForViewport(
  offsets: readonly number[],
  top: number,
  height: number,
  overscan = DEFAULT_OVERSCAN,
): { start: number; end: number } {
  const count = Math.max(0, offsets.length - 1)
  if (count === 0) return { start: 0, end: 0 }
  const viewTop = Math.max(0, top)
  const first = Math.min(count, offsetIndex(offsets, viewTop))
  const last = Math.min(count, offsetIndex(offsets, viewTop + Math.max(0, height)))
  return {
    start: Math.max(0, Math.min(count, first) - Math.max(0, overscan)),
    end: Math.min(count, Math.max(first, last) + Math.max(0, overscan)),
  }
}

/**
 * Offset of the first changed row minus the context rows above it. Fold and skipped-run rows are not
 * source lines: only real `line` rows count as context, but their own heights stay in the offset table.
 */
export function firstChangeTop(
  rows: readonly RowShape[],
  offsets: readonly number[],
  contextRows = 3,
): number | null {
  const first = rows.findIndex((row) => row.kind === 'line' && row.changed)
  if (first < 0) return null
  let remaining = Math.max(0, contextRows)
  let anchor = first
  for (let index = first - 1; index >= 0 && remaining > 0; index -= 1) {
    if (rows[index].kind !== 'line') continue
    anchor = index
    remaining -= 1
  }
  return remaining > 0 ? 0 : (offsets[anchor] ?? 0)
}

/**
 * Display columns of one line in a monospace pane. Tabs advance to the next tab stop and CJK /
 * emoji are roughly twice as wide; only used to pick the widest line for a measurement probe.
 */
export function textDisplayColumns(text: string, tabSize = 4): number {
  const step = Number.isFinite(tabSize) ? Math.max(1, Math.floor(tabSize)) : 4
  let columns = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code === 9) {
      columns += step - (columns % step)
    } else if (
      code >= 0xd800 && code <= 0xdbff &&
      index + 1 < text.length &&
      text.charCodeAt(index + 1) >= 0xdc00 && text.charCodeAt(index + 1) <= 0xdfff
    ) {
      columns += 2
      index += 1
    } else {
      columns += code >= 0x2e80 ? 2 : 1
    }
  }
  return columns
}
