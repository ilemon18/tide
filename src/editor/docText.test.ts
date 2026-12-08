import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { lineStartAt, mapSelectionByLine, textPosition } from './docText'

describe('lineStartAt', () => {
  const text = 'a\nbb\nccc'

  it('maps each 1-based line to its start offset', () => {
    expect(lineStartAt(text, 1)).toBe(0)
    expect(lineStartAt(text, 2)).toBe(2)
    expect(lineStartAt(text, 3)).toBe(5)
  })

  it('clamps a line past the end to the document length', () => {
    expect(lineStartAt(text, 99)).toBe(text.length)
    expect(lineStartAt(text, 0)).toBe(0)
  })
})

describe('textPosition', () => {
  it('converts 1-based line/column, clamping the column to the line end', () => {
    expect(textPosition('a\nbb', 1, 1)).toBe(0)
    expect(textPosition('a\nbb', 2, 2)).toBe(3)
    expect(textPosition('a\nbb', 1, 99)).toBe(1)
    expect(textPosition('a\nbb', 2, 99)).toBe(4)
  })

  it('clamps an empty document to offset 0', () => {
    expect(textPosition('', 1, 1)).toBe(0)
    expect(textPosition('', 5, 9)).toBe(0)
  })
})

describe('mapSelectionByLine', () => {
  it('keeps the caret on the same line/column across a whole replacement', () => {
    const state = EditorState.create({ doc: 'alpha\nbeta\ngamma', selection: { anchor: 8 } })
    const mapped = mapSelectionByLine(state, 'first\nsecond\nthird')
    expect(mapped.main.head).toBe(textPosition('first\nsecond\nthird', 2, 3))
  })

  it('maps every multi-cursor range', () => {
    const state = EditorState.create({
      doc: 'alpha\nbeta\ngamma',
      extensions: EditorState.allowMultipleSelections.of(true),
      selection: EditorSelection.create([
        EditorSelection.cursor(0),
        EditorSelection.cursor(8),
        EditorSelection.cursor(13),
      ]),
    })
    const mapped = mapSelectionByLine(state, 'one\ntwo\nthree\nfour')
    expect(mapped.ranges).toHaveLength(3)
    expect(mapped.ranges.map((range) => range.head)).toEqual([
      textPosition('one\ntwo\nthree\nfour', 1, 1),
      textPosition('one\ntwo\nthree\nfour', 2, 3),
      textPosition('one\ntwo\nthree\nfour', 3, 3),
    ])
  })
})
