import { expect, it } from 'vitest'
import { coverageFor, priorityRanges, rangesCovered } from './viewportCoverage'

it('covers every visible range plus padding, clamped to the document', () => {
  expect(coverageFor([], 100, 1000)).toBeNull()
  expect(coverageFor([{ from: 100, to: 200 }], 50, 1000)).toEqual({ from: 50, to: 250 })
  expect(coverageFor([{ from: 10, to: 20 }, { from: 300, to: 400 }], 100, 500)).toEqual({ from: 0, to: 500 })
})

it('reuses a cached coverage only while every visible range stays inside it', () => {
  const covered = { from: 100, to: 500 }
  expect(rangesCovered(covered, [{ from: 120, to: 480 }])).toBe(true)
  expect(rangesCovered(covered, [{ from: 90, to: 480 }])).toBe(false)
  expect(rangesCovered(covered, [{ from: 120, to: 520 }])).toBe(false)
  expect(rangesCovered(null, [{ from: 120, to: 480 }])).toBe(false)
})

it('scans visible ranges before the covered margins', () => {
  const visible = [{ from: 300, to: 400 }]
  const covered = { from: 100, to: 500 }
  expect(priorityRanges(covered, visible)).toEqual([
    { from: 300, to: 400 },
    { from: 100, to: 300 },
    { from: 400, to: 500 },
  ])
  expect(priorityRanges(null, visible)).toEqual(visible)
})
