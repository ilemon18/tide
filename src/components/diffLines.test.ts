import { Text } from '@codemirror/state'
import type { DecorationSet } from '@codemirror/view'
import { expect, it } from 'vitest'
import { buildDiffLineDecorations } from './diffLines'

function collect(set: DecorationSet) {
  const out: { from: number; to: number; cls: string | undefined }[] = []
  for (const cursor = set.iter(); cursor.value; cursor.next()) {
    const value = cursor.value
    out.push({ from: cursor.from, to: cursor.to, cls: (value.spec as { class?: string }).class })
  }
  return out
}

it('tints added and replaced lines and deepens only the changed slice', () => {
  // "one\n" is 4 characters, so line 3 starts at offset 8.
  const doc = Text.of(['one', 'two', 'three'])
  const set = buildDiffLineDecorations(doc, [
    { line: 2, kind: 'add' },
    { line: 3, kind: 'mod', from: 2, to: 4 },
  ])
  expect(collect(set)).toEqual([
    { from: 4, to: 4, cls: 'cm-diff-line-add' },
    { from: 8, to: 8, cls: 'cm-diff-line-mod' },
    { from: 10, to: 12, cls: 'cm-diff-slice' },
  ])
})

it('clamps stale line numbers and skips empty slices', () => {
  const doc = Text.of(['a', '', 'c'])
  const set = buildDiffLineDecorations(doc, [
    { line: 99, kind: 'add' },
    { line: 2, kind: 'mod', from: 0, to: 5 },
  ])
  // Sorted by document position: the clamped line 3 tint comes after line 2.
  expect(collect(set).map((range) => range.cls)).toEqual(['cm-diff-line-mod', 'cm-diff-line-add'])
  expect(buildDiffLineDecorations(doc, []).size).toBe(0)
})

it('reserves deleted lines before a survivor or at EOF without inserting any text', () => {
  const doc = Text.of(['one', 'two'])
  const result = buildDiffLineDecorations(doc, [
    { kind: 'spacer', line: 1, height: 20 },
    { kind: 'spacer', line: 2, height: 40 },
    { kind: 'spacer', line: 3, height: 20 },
  ])
  const spaces = []
  for (const cursor = result.iter(); cursor.value; cursor.next()) {
    const { block, side, widget } = cursor.value.spec
    spaces.push([cursor.from, cursor.to, block, side, widget.estimatedHeight])
  }
  expect(spaces).toEqual([[0, 0, true, -1, 20], [4, 4, true, -1, 40], [7, 7, true, 1, 20]])
})
