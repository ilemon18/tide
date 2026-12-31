import { expect, it } from 'vitest'
import {
  buildRowOffsets,
  diffLineHeight,
  firstChangeTop,
  fixedRowOffsets,
  nearestLineAtOffset,
  offsetIndex,
  rowAtOffset,
  sliceForViewport,
  textDisplayColumns,
  variableRowOffsets,
  type RowShape,
} from './virtualRows'

const lineHeight = diffLineHeight(14, 1.55)

it('builds exact fractional line offsets and fixed chrome rows', () => {
  expect(lineHeight).toBeCloseTo(21.7)
  expect(diffLineHeight(13, 1.55, true)).toBe(20)
  expect(diffLineHeight(14, 1.55, true)).toBe(22)
  const offsets = buildRowOffsets([
    { kind: 'line' },
    { kind: 'gap' },
    { kind: 'fold' },
    { kind: 'line' },
  ], lineHeight)
  expect(offsets.length).toBe(5)
  expect(offsets[0]).toBe(0)
  expect(offsets[1]).toBeCloseTo(21.7)
  expect(offsets[2]).toBeCloseTo(45.7)
  expect(offsets[3]).toBeCloseTo(69.7)
  expect(offsets[4]).toBeCloseTo(91.4)
})

it('slices a viewport with overscan and clamps at the ends', () => {
  const offsets = [0, 20, 40, 60, 80, 100, 120]
  expect(sliceForViewport(offsets, 50, 30, 1)).toEqual({ start: 2, end: 5 })
  expect(sliceForViewport(offsets, 0, 0, 1)).toEqual({ start: 0, end: 1 })
  expect(sliceForViewport(offsets, 200, 50, 2)).toEqual({ start: 4, end: 6 })
  expect(sliceForViewport([0], 0, 100, 3)).toEqual({ start: 0, end: 0 })
})

it('finds the first offset at or after a position', () => {
  expect(offsetIndex([0, 20, 40, 60], 0)).toBe(0)
  expect(offsetIndex([0, 20, 40, 60], 20)).toBe(1)
  expect(offsetIndex([0, 20, 40, 60], 55)).toBe(3)
  expect(offsetIndex([0, 20, 40, 60], 99)).toBe(3)
})

it('finds the row containing a scroll offset and clamps at both ends', () => {
  expect(rowAtOffset([0, 20, 40, 60], 0)).toBe(0)
  expect(rowAtOffset([0, 20, 40, 60], 19.999)).toBe(0)
  expect(rowAtOffset([0, 20, 40, 60], 20)).toBe(1)
  expect(rowAtOffset([0, 20, 40, 60], 59.999)).toBe(2)
  expect(rowAtOffset([0, 20, 40, 60], 60)).toBe(2)
  expect(rowAtOffset([0, 20, 40, 60], 999)).toBe(2)
  expect(rowAtOffset([0], 20)).toBe(0)
})

it('finds the nearest code line at a scroll offset across chrome and missing rows', () => {
  const rows = [
    { line: null },
    { line: null },
    { line: 7 },
    { line: null },
    { line: 8 },
  ]
  const offsets = [0, 20, 40, 60, 80, 100]
  expect(nearestLineAtOffset(rows, offsets, 0, row => row.line)).toBe(7)
  expect(nearestLineAtOffset(rows, offsets, 20, row => row.line)).toBe(7)
  expect(nearestLineAtOffset(rows, offsets, 60, row => row.line)).toBe(8)
  expect(nearestLineAtOffset(rows, offsets, 100, row => row.line)).toBe(8)
  expect(nearestLineAtOffset(rows, offsets, 999, row => row.line)).toBe(8)
  expect(nearestLineAtOffset([{ line: 7 }, { line: null }], [0, 20, 40], 40, row => row.line)).toBe(7)
  expect(nearestLineAtOffset(rows.map(() => ({ line: null })), offsets, 0, row => row.line)).toBeNull()
  expect(nearestLineAtOffset([], [0], 0, () => 1)).toBeNull()
})

it('anchors three real code rows above the first change, skipping chrome rows', () => {
  const rows: RowShape[] = [
    { kind: 'fold' },
    ...Array.from({ length: 20 }, () => ({ kind: 'line' as const })),
    { kind: 'line', changed: true },
    { kind: 'line', changed: true },
    { kind: 'line' },
    { kind: 'line' },
  ]
  const offsets = buildRowOffsets(rows, lineHeight)
  // fold 24px + 17 context lines above the third row back from the change.
  expect(firstChangeTop(rows, offsets)).toBeCloseTo(24 + 17 * lineHeight)
  expect(firstChangeTop(rows, offsets, 0)).toBeCloseTo(24 + 20 * lineHeight)
  expect(firstChangeTop(rows, offsets, 99)).toBe(0)
})

it('does not count a skipped-run marker as a context row', () => {
  const rows: RowShape[] = [
    { kind: 'line' },
    { kind: 'line' },
    { kind: 'line' },
    { kind: 'line' },
    { kind: 'gap' },
    { kind: 'line' },
    { kind: 'line' },
    { kind: 'line' },
    { kind: 'line', changed: true },
  ]
  const offsets = buildRowOffsets(rows, lineHeight)
  expect(firstChangeTop(rows, offsets)).toBeCloseTo(4 * lineHeight + 24)
})

it('returns null when nothing changed and 0 when there are fewer than three context rows', () => {
  const plain: RowShape[] = [{ kind: 'line' }, { kind: 'line' }]
  expect(firstChangeTop(plain, buildRowOffsets(plain, lineHeight))).toBeNull()
  const short: RowShape[] = [{ kind: 'line' }, { kind: 'line', changed: true }]
  expect(firstChangeTop(short, buildRowOffsets(short, lineHeight))).toBe(0)
})

it('estimates display columns for tabs, CJK and emoji', () => {
  expect(textDisplayColumns('abc', 4)).toBe(3)
  expect(textDisplayColumns('a\tb', 4)).toBe(5)
  expect(textDisplayColumns('字', 4)).toBe(2)
  expect(textDisplayColumns('😀', 4)).toBe(2)
})

it('builds offsets for uniform rows with optional top padding', () => {
  expect(fixedRowOffsets(3, 22)).toEqual([0, 22, 44, 66])
  expect(fixedRowOffsets(2, 24, 4)).toEqual([4, 28, 52])
  expect(fixedRowOffsets(0, 22)).toEqual([0])
})

it('builds offsets for mixed-height history rows', () => {
  const rows = [{ height: 30 }, { height: 50 }, { height: 36 }]
  expect(variableRowOffsets(rows, row => row.height)).toEqual([0, 30, 80, 116])
  expect(variableRowOffsets([], () => 20)).toEqual([0])
})
