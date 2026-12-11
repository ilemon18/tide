// @vitest-environment jsdom
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyLocale } from '../i18n'

const { jumpToLine } = vi.hoisted(() => ({ jumpToLine: vi.fn() }))

vi.mock('../store/tabs', async () => {
  const state = {
    tabs: [{ id: 't1', kind: 'file', rel: 'big.ts', external: false, preview: false }],
    activeId: 't1',
    activeGroupId: 'primary',
    stateEpoch: 0,
    cursors: {},
    groups: [{ id: 'primary', order: ['t1'], activeId: 't1' }],
    jumpToLine,
  }
  return {
    editorStateKey: () => 't1',
    useTabs: Object.assign((select: (value: unknown) => unknown) => select(state), { getState: () => state }),
  }
})

vi.mock('../editor/stateCache', () => ({ getEditorState: () => ({}) }))
vi.mock('../editor/outline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../editor/outline')>()
  const symbols = Array.from({ length: 300 }, (_, index) => ({
    id: `s${index}`,
    name: `fn${index}`,
    kind: 'function' as const,
    line: index + 1,
    column: 1,
    endLine: index + 1,
    from: index,
    to: index + 1,
    children: [],
  }))
  return {
    ...actual,
    outlineFor: () => ({ symbols, supported: true, truncated: false }),
    flattenVisible: () => symbols.map((symbol, index) => ({ symbol, depth: 0, path: String(index) })),
    filterOutline: () => [],
    deepestAt: () => null,
  }
})

import { StructurePanel } from './StructurePanel'

beforeEach(() => {
  applyLocale('en')
  vi.clearAllMocks()
})
afterEach(cleanup)

it('windows a large outline and keeps the rendered row count bounded', () => {
  const view = render(<StructurePanel />)
  const rows = view.container.querySelectorAll('[data-outline-row]')
  expect(rows.length).toBeGreaterThan(0)
  expect(rows.length).toBeLessThan(60)
})
