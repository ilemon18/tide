import { EditorState } from '@codemirror/state'
import { beforeEach, expect, it, vi } from 'vitest'

const { searchFiles } = vi.hoisted(() => ({ searchFiles: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api: { searchFiles } }))
vi.mock('../lib/memoryBudget', () => ({ budget: { searchResults: () => 500, navigationChars: () => 1024 } }))

import { findReferences, symbolForMenu } from './references'

beforeEach(() => {
  searchFiles.mockReset()
})

it('uses the selection when it is a single identifier', () => {
  const doc = EditorState.create({ doc: 'const KbArticleSaveAction = 1' }).doc
  expect(symbolForMenu(doc, 6, 25, 10)).toEqual({
    name: 'KbArticleSaveAction', from: 6, to: 25,
  })
})

it('falls back to the identifier under the click position', () => {
  const doc = EditorState.create({ doc: 'obj.method()' }).doc
  expect(symbolForMenu(doc, 0, 0, 5)?.name).toBe('method')
  expect(symbolForMenu(EditorState.create({ doc: '对象.方法()' }).doc, 0, 0, 4)?.name).toBe('方法')
})

it('ignores multi-line or non-identifier selections', () => {
  const doc = EditorState.create({ doc: 'a + b\nnext' }).doc
  expect(symbolForMenu(doc, 0, 5, 2)).toBeNull()
  expect(symbolForMenu(doc, 0, 0, null)).toBeNull()
})

it('searches whole words and puts the current file first', async () => {
  searchFiles.mockResolvedValue({
    files: [
      { file: 'other.ts', matches: [{ line: 4, column: 3, length: 5, preview: 'other hit', previewStart: 0, previewLength: 5 }] },
      { file: 'current.ts', matches: [{ line: 9, column: 7, length: 5, preview: 'local hit', previewStart: 0, previewLength: 5 }] },
    ],
    total: 2,
    scanned: 12,
    truncated: false,
  })
  const { hits, truncated } = await findReferences('/repo', 'name', 'current.ts')
  expect(searchFiles).toHaveBeenCalledWith('/repo', 'name', {
    caseSensitive: true,
    regex: false,
    wholeWord: true,
    include: null,
    exclude: null,
    maxResults: 500,
  })
  expect(hits.map(hit => hit.rel)).toEqual(['current.ts', 'other.ts'])
  expect(hits[0]).toMatchObject({ line: 9, column: 7, length: 5, preview: 'local hit' })
  expect(truncated).toBe(false)
})

it('reports truncation when the result set is capped', async () => {
  searchFiles.mockResolvedValue({ files: [], total: 900, scanned: 900, truncated: true })
  const result = await findReferences('/repo', 'name', 'current.ts')
  expect(result).toEqual({ hits: [], truncated: true })
})

it('replaces stale disk matches with live document positions in text fallback', async () => {
  searchFiles.mockResolvedValue({ files: [{ file: 'main.py', matches: [{ line: 5 }] }], truncated: false })
  const doc = EditorState.create({ doc: 'nameSuffix = 1\n🌊 name' }).doc
  const result = await findReferences('/repo', 'name', 'main.py', new Map([['main.py', doc]]))
  expect(result.hits).toMatchObject([{ line: 2, column: 4, length: 4 }])
})
