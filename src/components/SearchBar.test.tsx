// @vitest-environment jsdom
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { search } from '@codemirror/search'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))
import { setEditorView, setFocusedGroup } from '../editor/viewRef'
import { scrollSnapshotExtension } from '../editor/scrollMemory'
import { SearchBar } from './SearchBar'

const views: EditorView[] = []

function createView(doc: string) {
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [search(), scrollSnapshotExtension] }),
    parent: document.body,
  })
  views.push(view)
  setEditorView('primary', view)
  setFocusedGroup('primary')
  return view
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
  cleanup()
  views.splice(0).forEach((view) => view.destroy())
  setEditorView('primary', null)
  setFocusedGroup(null)
  vi.unstubAllGlobals()
})

it('never seeds the find box from the editor selection', () => {
  const view = createView('hello world')
  const first = render(<SearchBar onClose={() => {}} focusSeq={0} />)
  fireEvent.change(screen.getByPlaceholderText('findbar.placeholder'), { target: { value: '' } })
  first.unmount()

  view.dispatch({ selection: { anchor: 0, head: 5 } })
  render(<SearchBar onClose={() => {}} focusSeq={1} />)

  expect((screen.getByPlaceholderText('findbar.placeholder') as HTMLInputElement).value).toBe('')
})

it('centers a confirmed match while the find box stays focused', () => {
  const view = createView('first\nsecond\nthird\nsecond\n')
  const dispatch = vi.spyOn(view, 'dispatch')
  render(<SearchBar onClose={() => {}} focusSeq={0} />)

  const input = screen.getByPlaceholderText('findbar.placeholder')
  input.focus()
  fireEvent.change(input, { target: { value: 'second' } })
  fireEvent.keyDown(input, { key: 'Enter' })

  expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe('second')
  expect(
    dispatch.mock.calls.some(([tr]) => {
      const effects = tr.effects == null ? [] : Array.isArray(tr.effects) ? tr.effects : [tr.effects]
      return effects.some((effect) => (effect.value as { y?: string } | undefined)?.y === 'center')
    }),
  ).toBe(true)
  expect(document.activeElement).toBe(input)
})

it('snapshots the viewport before replace-all and replaces every match', () => {
  const view = createView('foo\nbar\nfoo\nbaz\nfoo\n')
  const snapshot = vi.spyOn(view, 'scrollSnapshot')
  render(<SearchBar onClose={() => {}} focusSeq={0} />)

  // Expand the replace row, then fill both boxes.
  const expand = document.querySelector('[data-tip="findbar.expandReplace"]') as HTMLButtonElement
  fireEvent.click(expand)
  fireEvent.change(screen.getByPlaceholderText('findbar.placeholder'), { target: { value: 'foo' } })
  fireEvent.change(screen.getByPlaceholderText('findbar.replacePlaceholder'), { target: { value: 'bar' } })
  fireEvent.click(screen.getByText('search.replaceAll'))

  expect(snapshot).toHaveBeenCalledTimes(1)
  expect(view.state.doc.toString()).toBe('bar\nbar\nbar\nbaz\nbar\n')
})
