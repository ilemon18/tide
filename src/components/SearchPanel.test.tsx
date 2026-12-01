// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// vi.mock factories are hoisted above the module body, so the spies have to be hoisted with them
const { toggleExpanded, openAt } = vi.hoisted(() => ({ toggleExpanded: vi.fn(), openAt: vi.fn() }))

vi.mock('../store/search', async () => {
  const { create } = await import('zustand')
  return {
    useSearch: create(() => ({
      query: 'search',
      replacement: '',
      caseSensitive: false,
      regex: false,
      wholeWord: false,
      include: '',
      exclude: '',
      showFilters: false,
      showReplace: false,
      scope: null,
      results: [],
      total: 0,
      truncated: false,
      running: false,
      pending: false,
      expanded: {},
      setQuery: vi.fn(),
      setReplacement: vi.fn(),
      toggleOption: vi.fn(),
      setInclude: vi.fn(),
      setExclude: vi.fn(),
      toggleFilters: vi.fn(),
      toggleReplace: vi.fn(),
      setScope: vi.fn(),
      toggleExpanded,
      replaceAll: vi.fn(),
      replaceInFile: vi.fn(),
      replaceMatchInFile: vi.fn(),
    })),
  }
})
vi.mock('../store/workspace', async () => {
  const { create } = await import('zustand')
  return { useWorkspace: create(() => ({ roots: [], activeRootId: null })) }
})
vi.mock('../store/tabs', async () => {
  const { create } = await import('zustand')
  return { useTabs: create(() => ({ openAt })) }
})
vi.mock('./Icon', () => ({ Icon: () => <span /> }))

import { SearchPanel } from './SearchPanel'
import { useSearch } from '../store/search'
import { useWorkspace, type RootNode } from '../store/workspace'
import { applyLocale } from '../i18n'
import type { SearchFile } from '../lib/ipc'

const root: RootNode = { id: '/repo', name: 'repo', isGitRepo: false, tree: {}, expanded: {}, collapsed: false }

const match = {
  line: 42,
  column: 7,
  length: 6,
  preview: 'const results = search()',
  previewStart: 16,
  previewLength: 6,
}

const file: SearchFile = { file: 'src/components/SearchPanel.tsx', matches: [match] }

const fileRow = () => screen.getByText('SearchPanel.tsx').closest('[data-tip]')

beforeEach(() => {
  applyLocale('en')
  vi.clearAllMocks()
  openAt.mockResolvedValue(undefined)
  useWorkspace.setState({ roots: [root], activeRootId: root.id })
  useSearch.setState({ query: 'search', results: [file], total: 1, expanded: {}, showReplace: false })
})
afterEach(cleanup)

it('shows the file name first, its directory after it and the full path on hover', () => {
  render(<SearchPanel focusSeq={0} />)
  const name = screen.getByText('SearchPanel.tsx')
  const dir = screen.getByText('src/components')
  // Name first: the directory is the secondary half of the row, never the leading one
  expect(name.compareDocumentPosition(dir) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(fileRow()?.getAttribute('data-tip')).toBe('/repo/src/components/SearchPanel.tsx')
})

it('renders every match as a sibling of the file row, not a nested level', () => {
  render(<SearchPanel focusSeq={0} />)
  const line = screen.getByText('42')
  expect(line.parentElement?.parentElement).toBe(fileRow()?.parentElement)
})

it('opens a match at its line and column', () => {
  render(<SearchPanel focusSeq={0} />)
  fireEvent.click(screen.getByText('42'))
  expect(openAt).toHaveBeenCalledWith('/repo', file.file, match.line, match.column, match.length)
})

it('collapses a file from its header row', () => {
  render(<SearchPanel focusSeq={0} />)
  fireEvent.click(screen.getByText('SearchPanel.tsx'))
  expect(toggleExpanded).toHaveBeenCalledWith(file.file)
})

it('keeps the match count at the end of the file row', () => {
  render(<SearchPanel focusSeq={0} />)
  expect(fileRow()?.lastElementChild?.textContent).toBe('1')
})

it('widens the line gutter so five-digit numbers stay inside the row', () => {
  // A fixed gutter let long line numbers overflow leftwards over the row padding, onto the panel edge
  useSearch.setState({ results: [{ file: file.file, matches: [{ ...match, line: 14119 }] }] })
  render(<SearchPanel focusSeq={0} />)
  expect(screen.getByText('14119').style.width).toContain('5ch')
})
