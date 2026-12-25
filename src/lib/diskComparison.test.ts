import { expect, it } from 'vitest'
import { compareDiskText, editorText, mergeDiskBlocks } from './diskComparison'
import { budget } from './memoryBudget'

it('keeps shared lines once, requires all decisions and allows mixed choices', () => {
  const diff = compareDiskText('start\nmine\nmiddle\nold\nend', 'start\ntheirs\nmiddle\nnew\nend')!
  expect(diff.blocks).toEqual([
    { localFrom: 1, localTo: 2, diskFrom: 1, diskTo: 2 },
    { localFrom: 3, localTo: 4, diskFrom: 3, diskTo: 4 },
  ])
  expect(mergeDiskBlocks(diff, ['local'])).toBeNull()
  expect(mergeDiskBlocks(diff, ['local', 'disk'])).toBe('start\nmine\nmiddle\nnew\nend')
  expect(mergeDiskBlocks(diff, ['both', 'local'])).toBe('start\nmine\ntheirs\nmiddle\nold\nend')
})

it('keeps both unterminated last lines separate and normalizes CRLF before comparison', () => {
  expect(mergeDiskBlocks(compareDiskText('a\nleft', 'a\nright')!, ['both'])).toBe('a\nleft\nright')
  const equal = compareDiskText('a\nb\n', editorText('a\r\nb\r\n'))!
  expect(equal.blocks).toHaveLength(0)
  expect(mergeDiskBlocks(equal, [])).toBe('a\nb\n')
})

it('reconstructs either side exactly across repetitions, deletions, empty text and final newlines', () => {
  const cases = ['', '\n', '\n\n', 'one', 'one\n', 'a\none\nb\n', 'one\none\none\n', 'a\nb\nc\nd\ne\nf\n', '🌊\n\nb\n']
  for (const local of cases) for (const disk of cases) {
    const diff = compareDiskText(local, disk)!
    expect(mergeDiskBlocks(diff, diff.blocks.map(() => 'local'))).toBe(local)
    expect(mergeDiskBlocks(diff, diff.blocks.map(() => 'disk'))).toBe(disk)
  }
})

it('rejects an over-budget side instead of merging a truncated view', () => {
  expect(compareDiskText('x\n'.repeat(budget.diffRows() + 1), 'ok')).toBeNull()
  expect(compareDiskText('', 'x'.repeat(budget.largeFileBytes() + 1))).toBeNull()
})
