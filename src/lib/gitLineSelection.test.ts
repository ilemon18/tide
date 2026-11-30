import { describe, expect, it } from 'vitest'
import { patchRows, selectDiffRows } from './gitLineSelection'

describe('Git line selection', () => {
  const plain = { ctrlKey: false, metaKey: false, shiftKey: false }
  it('supports Ctrl and Command toggles independently and Shift ranges over changed rows', () => {
    const selectable = (index: number) => index !== 2
    const first = selectDiffRows(new Set(), null, 1, plain, selectable)
    const ctrl = selectDiffRows(first.selected, first.anchor, 4, { ...plain, ctrlKey: true }, selectable)
    expect([...ctrl.selected]).toEqual([1, 4])
    const command = selectDiffRows(ctrl.selected, ctrl.anchor, 1, { ...plain, metaKey: true }, selectable)
    expect([...command.selected]).toEqual([4])
    const range = selectDiffRows(command.selected, command.anchor, 5, { ...plain, shiftKey: true }, selectable)
    expect([...range.selected]).toEqual([1, 3, 4, 5])
  })
  it('pairs replacements and caps pathological hunks without allocating their complete rows', () => {
    const patch = '@@ -1,3 +1,4 @@\n same\n-old\n+new\n+extra\n tail\n'
    const rows = patchRows(patch, 20)
    expect(rows.find(row => row.oldText === 'old')).toMatchObject({ newText: 'new', oldLine: 2, newLine: 2 })
    expect(rows.find(row => row.newText === 'extra')).toMatchObject({ oldLine: null, newLine: 3 })
    expect(patchRows('@@ -0,0 +1,10000 @@\n' + '+x\n'.repeat(10000), 100)).toHaveLength(100)
  })
})
