/**
 * Geometry for a trailing-first breadcrumb trail.
 *
 * Items are ordered from the leftmost directory to the innermost symbol. When the trail does not fit,
 * the middle collapses into one overflow marker while the file name (`pinned`) and the rightmost items
 * stay visible. A first directory may also stay as a prefix when the remaining tail still fits.
 */
export type TrailingFitInput = {
  /** Rendered width of each item, including its leading separator. */
  widths: number[]
  /** Content width available to the trail. */
  available: number
  /** Rendered width of the overflow marker, including its leading separator. */
  overflowWidth: number
  /** First item that may be kept as a prefix (normally the first directory). */
  firstIndex: number
  /** Item that must stay visible (the file name). */
  pinned: number
}

export type TrailingFit = {
  /** 0 or 1: keep the item at `firstIndex` before the overflow marker. */
  prefix: 0 | 1
  /** First item rendered after the overflow marker. */
  start: number
  /** Whether any item is hidden and the overflow marker must render. */
  showOverflow: boolean
}

const FULL: TrailingFit = { prefix: 0, start: 0, showOverflow: false }

function sumFrom(widths: number[], index: number): number {
  let total = 0
  for (let i = index; i < widths.length; i += 1) total += widths[i]
  return total
}

/**
 * Fit as many trailing items as possible, always keeping the pinned file name.
 * Zero measurements (jsdom, a hidden container, or the first layout pass) degrade to the full trail.
 */
export function fitTrailingItems({
  widths,
  available,
  overflowWidth,
  firstIndex,
  pinned,
}: TrailingFitInput): TrailingFit {
  const count = widths.length
  if (count === 0 || available <= 0 || widths.every((width) => width <= 0)) return FULL

  const total = widths.reduce((sum, width) => sum + width, 0)
  if (total <= available) return FULL

  // A lone path has nothing meaningful to fold; let the button truncate instead.
  if (count === 1) return FULL

  const pin = Math.max(0, Math.min(pinned, count - 1))
  const first = Math.max(0, Math.min(firstIndex, count - 1))
  const limit = Math.max(0, available - overflowWidth)

  // Walk from the right so the innermost items win. The last item always survives even when it is
  // wider than the budget; the pinned file name is added below.
  let start = count
  let tail = 0
  for (let i = count - 1; i >= 0; i -= 1) {
    const next = tail + widths[i]
    if (start < count && next > limit) break
    tail = next
    start = i
  }

  if (start > pin) {
    if (pin > 0) {
      // Directories are already hidden, so keep one marker before the file instead of leaving an
      // unreachable ancestor and a second marker among the symbols.
      start = pin
      tail = sumFrom(widths, pin)
    } else {
      // Single-file path: keep the file, then hide only the outer symbols.
      tail += widths[pin]
      while (start < count - 1 && tail > limit) {
        tail -= widths[start]
        start += 1
      }
    }
  }

  let prefix: 0 | 1 = 0
  if (start > first + 1 && widths[first] + overflowWidth + tail <= available) prefix = 1

  const pinnedSeparately = start > pin
  const hidden = start - (prefix ? 1 : 0) - (pinnedSeparately ? 1 : 0)

  return { prefix, start, showOverflow: hidden > 0 }
}
