export type CoverageRange = { from: number; to: number }

/**
 * One contiguous range covering every visible range plus `pad` positions on both sides. The pad lets
 * viewport-only decorations survive small scroll steps without re-walking the syntax tree.
 */
export function coverageFor(
  ranges: readonly CoverageRange[],
  pad: number,
  docLength: number,
): CoverageRange | null {
  if (ranges.length === 0) return null
  let from = ranges[0].from
  let to = ranges[0].to
  for (const range of ranges) {
    if (range.from < from) from = range.from
    if (range.to > to) to = range.to
  }
  const extra = Math.max(0, pad)
  return {
    from: Math.max(0, from - extra),
    to: Math.min(docLength, to + extra),
  }
}

/** True when every range still lies inside the cached coverage. */
export function rangesCovered(
  covered: CoverageRange | null,
  ranges: readonly CoverageRange[],
): boolean {
  if (!covered) return false
  return ranges.every((range) => range.from >= covered.from && range.to <= covered.to)
}

/**
 * Ranges in priority order: visible ranges first, then the two covered margins. Budget-limited scans
 * stop early, so the visible part must be visited before the look-ahead margins.
 */
export function priorityRanges(
  covered: CoverageRange | null,
  visible: readonly CoverageRange[],
): CoverageRange[] {
  if (!covered || visible.length === 0) return [...visible]
  let first = visible[0]
  let last = visible[0]
  for (const range of visible) {
    if (range.from < first.from) first = range
    if (range.to > last.to) last = range
  }
  const ordered: CoverageRange[] = [...visible]
  if (covered.from < first.from) ordered.push({ from: covered.from, to: first.from })
  if (covered.to > last.to) ordered.push({ from: last.to, to: covered.to })
  return ordered
}
