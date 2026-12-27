// @vitest-environment jsdom
import { EditorView, type ViewUpdate } from '@codemirror/view'
import { expect, it, vi } from 'vitest'
import { indentGuides } from './indentGuides'

it('maps guides through inline edits and rebuilds after indentation or line boundaries change', () => {
  const plugin = indentGuides(2)
  const view = new EditorView({ doc: '  a\n\tb\nc', extensions: [plugin] })
  const lines = () => {
    const numbers: number[] = []
    view.plugin(plugin)!.decorations.between(0, view.state.doc.length, from => {
      numbers.push(view.state.doc.lineAt(from).number)
      expect(from).toBe(view.state.doc.lineAt(from).from)
    })
    return numbers
  }
  try {
    expect(lines()).toEqual([1, 2])
    view.dispatch({ changes: [{ from: 3, insert: '🙂' }, { from: 6, insert: 'text' }] })
    expect(lines()).toEqual([1, 2])
    view.dispatch({ changes: { from: 0, to: 2 } })
    expect(lines()).toEqual([2])
    view.dispatch({ changes: { from: 1, insert: '\n  ' } })
    expect(lines()).toEqual([2, 3])
    view.dispatch({ changes: { from: 1, to: 2 } })
    expect(lines()).toEqual([2])
  } finally {
    view.destroy()
  }
})

it('reuses overlapping lines and decorates fragmented visible lines once', () => {
  const plugin = indentGuides(2)
  const view = new EditorView({ doc: '  one\n  two\n  three\n  four', extensions: [plugin] })
  const ranges = vi.spyOn(view, 'visibleRanges', 'get')
  const read = vi.spyOn(view.state.doc, 'line')
  const guides = view.plugin(plugin)!
  try {
    ranges.mockReturnValue([{ from: 0, to: 11 }])
    guides.update({ view, viewportChanged: true } as ViewUpdate)
    expect(guides.decorations.size).toBe(2)
    read.mockClear()
    ranges.mockReturnValue([{ from: 0, to: 8 }, { from: 10, to: 19 }])
    guides.update({ view, viewportChanged: true } as ViewUpdate)
    expect(guides.decorations.size).toBe(3)
    expect(read).toHaveBeenCalledExactlyOnceWith(3)
  } finally {
    read.mockRestore()
    ranges.mockRestore()
    view.destroy()
  }
})
