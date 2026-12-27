// @vitest-environment jsdom
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { javascript } from '@codemirror/lang-javascript'
import { afterEach, expect, it, vi } from 'vitest'
import { useCursorSymbol } from '../store/cursorSymbol'
import { cursorSymbolExtension } from './cursorSymbol'
import { setEditorView } from './viewRef'

const text = [
  'const first = 1',
  'function run(input: string) {',
  '  const local = input',
  '  return local',
  '}',
  '',
].join('\n')

function mount(doc = text) {
  const view = new EditorView({ parent: document.body })
  setEditorView('primary', view)
  view.setState(
    EditorState.create({
      doc,
      extensions: [
        javascript({ typescript: true }),
        cursorSymbolExtension({ tabId: 't1', langKey: () => 'ts' }),
      ],
    }),
  )
  return view
}

const names = () =>
  useCursorSymbol.getState().byGroup.primary?.path.map((symbol) => symbol.name) ?? []

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  setEditorView('primary', null)
  useCursorSymbol.getState().clear()
  document.body.replaceChildren()
})

it('follows the primary caret and ignores the pointer', () => {
  const view = mount()
  try {
    expect(names()).toEqual(['first'])

    view.dispatch({ selection: { anchor: text.indexOf('local = input') } })
    expect(names()).toEqual(['run'])

    const before = useCursorSymbol.getState().byGroup.primary?.path
    view.contentDOM.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: 1, clientY: 1 }),
    )
    expect(useCursorSymbol.getState().byGroup.primary?.path).toBe(before)
    expect(names()).toEqual(['run'])

    view.dispatch({ selection: { anchor: text.indexOf('\nfunction') } })
    expect(names()).toEqual([])
  } finally {
    view.destroy()
  }
})

it('re-resolves symbol positions immediately after a document change outside Windows', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh')
  const view = mount()
  try {
    view.dispatch({ selection: { anchor: text.indexOf('local = input') } })
    const line = useCursorSymbol.getState().byGroup.primary?.path[0].line

    view.dispatch({ changes: { from: 0, insert: '// header\n' } })

    expect(names()).toEqual(['run'])
    expect(useCursorSymbol.getState().byGroup.primary?.path[0].line).toBe((line ?? 0) + 1)
  } finally {
    view.destroy()
  }
})

it.each([
  ['Windows NT 10.0', text],
  ['Macintosh', text + '// ' + 'x'.repeat(33_000)],
])('batches edits on %s, follows explicit caret moves and cancels on destroy', (platform, doc) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(platform)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const view = mount(doc)
  const line = () => useCursorSymbol.getState().byGroup.primary?.path[0].line
  const insert = () => view.dispatch({ changes: { from: 0, insert: '// header\n' } })
  try {
    view.dispatch({ selection: { anchor: text.indexOf('local = input') } })
    expect(names()).toEqual(['run'])
    const before = line()
    insert()
    vi.advanceTimersByTime(50)
    insert()
    expect(line()).toBe(before)
    vi.advanceTimersByTime(30)
    expect(line()).toBe((before ?? 0) + 2)
    insert()
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('first') } })
    expect(names()).toEqual(['first'])
    insert()
  } finally {
    view.destroy()
  }
  vi.advanceTimersByTime(100)
  expect(names()).toEqual([])
})
