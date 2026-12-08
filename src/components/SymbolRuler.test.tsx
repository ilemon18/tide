// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { javascript } from '@codemirror/lang-javascript'
import { SearchQuery, search, setSearchQuery } from '@codemirror/search'

const cache = vi.hoisted(() => ({ states: new Map<string, EditorState>() }))

type Group = { id: string; activeId: string | null; order: string[] }
type RulerStore = {
  stateEpoch: number
  activeId: string
  reveal: { line: number; tabId: string } | null
  groups: Group[]
  activate: (id: string, groupId: string) => void
  jumpToLine: (line: number) => void
}

vi.mock('../store/tabs', async () => {
  const { create } = await import('zustand')
  return {
    useTabs: create<RulerStore>((set, get) => ({
      stateEpoch: 0,
      activeId: 't1',
      reveal: null,
      groups: [
        { id: 'primary', activeId: 't1', order: ['t1'] },
        { id: 'secondary', activeId: null, order: [] },
      ],
      activate: (id, groupId) => {
        set({
          activeId: id,
          groups: get().groups.map((group) => (group.id === groupId ? { ...group, activeId: id } : group)),
        })
      },
      jumpToLine: (line) => set({ reveal: { line, tabId: get().activeId } }),
    })),
    // The real key only differs for a mirrored split state; one pane is enough for this component.
    editorStateKey: (id: string) => id,
  }
})
vi.mock('../editor/stateCache', () => ({ getEditorState: (id: string) => cache.states.get(id) ?? null }))
// No pane is linked in this render; the ruler falls back to the cached state.
vi.mock('../editor/mirror', () => ({ getLinkedView: () => null }))
vi.mock('../editor/languages', () => ({
  resolveLang: () => ({ key: 'ts', label: 'TypeScript', load: async () => null }),
}))
vi.mock('../i18n', () => ({
  useT: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(' ')}` : key,
}))

import { SymbolRuler } from './SymbolRuler'
import { notifySearchQuery } from '../editor/searchMarks'
import { useTabs } from '../store/tabs'

const doc = 'class Alpha {\n  beta() {}\n}\nfunction gamma() {}\n'

function build(text = doc) {
  const state = EditorState.create({ doc: text, extensions: [javascript(), search({ top: true })] })
  cache.states.set('t1', state)
  return state
}

beforeEach(() => {
  cache.states.clear()
  build()
  useTabs.setState({ activeId: 't1', reveal: null, stateEpoch: 0 })
})

afterEach(cleanup)

it('renders a tick for every structure symbol and jumps on click', () => {
  render(<SymbolRuler tabId="t1" groupId="primary" path="src/alpha.ts" />)

  expect(screen.getByLabelText('Alpha')).toBeTruthy()
  expect(screen.getByLabelText('beta')).toBeTruthy()

  fireEvent.click(screen.getByLabelText('gamma'))
  expect(useTabs.getState().reveal).toMatchObject({ line: 4, tabId: 't1' })
})

it('adds find ticks from the live search query and jumps to the match line', () => {
  build('const alpha = 1\nconst beta = 2\nfunction gamma() {}\n')
  render(<SymbolRuler tabId="t1" groupId="primary" path="src/alpha.ts" />)

  // The find bar dispatches into the editor, which is not a document change: only the ping reaches the ruler.
  act(() => {
    const withQuery = cache.states.get('t1')!.update({
      effects: setSearchQuery.of(new SearchQuery({ search: 'beta' })),
    }).state
    cache.states.set('t1', withQuery)
    notifySearchQuery()
  })

  const marks = screen.getAllByLabelText(/ruler\.rangeSingle/)
  expect(marks).toHaveLength(1)

  fireEvent.click(marks[0])
  expect(useTabs.getState().reveal).toMatchObject({ line: 2, tabId: 't1' })
})

it('renders nothing for a pane without an editor state', () => {
  cache.states.clear()
  const { container } = render(<SymbolRuler tabId="t1" groupId="primary" path="src/alpha.ts" />)
  expect(container.firstChild).toBeNull()
})
