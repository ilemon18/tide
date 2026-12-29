// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// vi.mock factories are hoisted above the module body, so the spies have to be hoisted with them
const { toggleExpanded, openAt } = vi.hoisted(() => ({ toggleExpanded: vi.fn(), openAt: vi.fn() }))

vi.mock('../store/search', async () => {
  const { create } = await import('zustand')
  return {
    useSearch: create(() => ({
      recent: [], omitted: [], recall: vi.fn(), applyScope: vi.fn(), omitFile: vi.fn(), restoreFiles: vi.fn(),
      query: 'search',
      replacement: '',
      caseSensitive: false,
      regex: false,
      wholeWord: false,
      include: '',
      exclude: '',
      showFilters: false,
      showReplace: false,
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
      searchInFolder: vi.fn(),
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
  localStorage.clear()
  openAt.mockResolvedValue(undefined)
  useWorkspace.setState({ roots: [root], activeRootId: root.id })
  useSearch.setState({
    query: 'search',
    recent: [], omitted: [], searchError: null,
    running: false, pending: false, replacing: null,
    include: '',
    exclude: '',
    showFilters: false,
    results: [file],
    total: 1,
    expanded: {},
    showReplace: false,
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('shows the file name, directory, match count and full path on hover', () => {
  render(<SearchPanel focusSeq={0} />)
  expect(screen.getByText('src/components')).toBeTruthy()
  const row = fileRow()
  expect(row?.getAttribute('data-tip')).toBe('/repo/src/components/SearchPanel.tsx')
  expect(row?.textContent).toContain('1')
})

it('keeps the line number out of the row and puts it in the hover tip', () => {
  render(<SearchPanel focusSeq={0} />)
  expect(screen.queryByText('42')).toBeNull()
  const tip = screen.getByText('search').closest('[data-tip]')?.getAttribute('data-tip')
  expect(tip).toBe('Line 42 · const results = search()')
})

it('opens a match at its line and column', () => {
  render(<SearchPanel focusSeq={0} />)
  fireEvent.click(screen.getByText('search'))
  expect(openAt).toHaveBeenCalledWith('/repo', file.file, match.line, match.column, match.length)
})

it('runs a pending search from the field, filters or button and keeps focus for further input', () => {
  const run = vi.fn()
  useSearch.setState({ run, pending: true, showFilters: true })
  render(<SearchPanel focusSeq={0} />)
  const query = screen.getByRole('textbox', { name: 'Search' })
  const submit = screen.getByRole('button', { name: 'Search' })
  fireEvent.keyDown(query, { key: 'Enter', isComposing: true })
  fireEvent.keyDown(query, { key: 'Enter', keyCode: 229 })
  fireEvent.keyDown(query, { key: 'Enter', repeat: true })
  fireEvent.keyDown(query, { key: 'Enter', ctrlKey: true })
  expect(run).not.toHaveBeenCalled()
  fireEvent.keyDown(query, { key: 'Enter' })
  fireEvent.keyDown(screen.getByLabelText('Include'), { key: 'Enter' })
  fireEvent.click(submit)
  expect(run).toHaveBeenCalledTimes(3)
  expect(document.activeElement).toBe(query)
  act(() => useSearch.setState({ running: true, pending: false }))
  expect(submit.getAttribute('aria-busy')).toBe('true')
  fireEvent.click(submit)
  fireEvent.keyDown(query, { key: 'Enter' })
  expect(run).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(useSearch.getState().setQuery).toHaveBeenCalledWith('')
  expect(document.activeElement).toBe(query)
})

it('shows a folder restriction in the files-to-include input instead of a scope tag', () => {
  useSearch.setState({ include: './ds-web/.gitlab', showFilters: true })
  render(<SearchPanel focusSeq={0} />)
  const include = screen.getByLabelText('Include') as HTMLInputElement
  expect(include.value).toBe('./ds-web/.gitlab')
  fireEvent.change(include, { target: { value: './src' } })
  expect(useSearch.getState().setInclude).toHaveBeenCalledWith('./src')
  // No scope chip: the folder path lives only in the editable input box
  expect(screen.queryByRole('button', { name: /ds-web/ })).toBeNull()
})

it('shows several stacked folders in the include box as one editable semicolon list', () => {
  useSearch.setState({ include: './src; ./docs', showFilters: true })
  render(<SearchPanel focusSeq={0} />)
  const include = screen.getByLabelText('Include') as HTMLInputElement
  expect(include.value).toBe('./src; ./docs')
  fireEvent.change(include, { target: { value: './src; ./docs; ./packages' } })
  expect(useSearch.getState().setInclude).toHaveBeenCalledWith('./src; ./docs; ./packages')
})

it('offers a retry instead of reporting no matches after a failed search', () => {
  const run = vi.fn()
  useSearch.setState({ results: [], total: 0, searchError: 'invalid pattern', run })
  render(<SearchPanel focusSeq={0} />)
  expect(screen.queryByRole('status', { name: 'No matches' })).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('invalid pattern')
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(run).toHaveBeenCalledOnce()
})

it('shows the empty state only in the list, without a duplicate footer', () => {
  useSearch.setState({ results: [], total: 0 })
  render(<SearchPanel focusSeq={0} />)
  const empty = screen.getByRole('status', { name: 'No matches' })
  expect(screen.queryByText('No matches')).toBeNull()
  expect(empty.querySelector('svg')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(useSearch.getState().setQuery).toHaveBeenCalledWith('')
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Search' }))
})

it('collapses a file from its header row', () => {
  render(<SearchPanel focusSeq={0} />)
  fireEvent.click(screen.getByText('SearchPanel.tsx'))
  expect(toggleExpanded).toHaveBeenCalledWith(file.file)
})

it('renders only a window of a large result set', () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(220)
  const many = Array.from({ length: 120 }, (_, fileIndex) => ({
    file: `src/file-${fileIndex}.ts`,
    matches: Array.from({ length: 20 }, (_, matchIndex) => ({
      ...match,
      line: matchIndex + 1,
      column: 1,
      preview: `match ${fileIndex}:${matchIndex}`,
    })),
  }))
  useSearch.setState({ results: many, total: 2400, expanded: {} })
  const view = render(<SearchPanel focusSeq={0} />)
  const count = view.container.querySelectorAll('[data-search-row]').length
  expect(count).toBeGreaterThan(0)
  expect(count).toBeLessThan(120)
})

it('bookmarks only the file filters and reapplies them without the old query', () => {
  useSearch.setState({ include: './src', exclude: '*.log' })
  const view = render(<SearchPanel focusSeq={0} />)
  fireEvent.click(screen.getByRole('button', { name: 'Search history and saved filters' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save current filters' }))
  view.unmount()
  useSearch.setState({ include: '', exclude: '', query: 'changed' })
  render(<SearchPanel focusSeq={0} />)
  fireEvent.click(screen.getByRole('button', { name: 'Search history and saved filters' }))
  fireEvent.click(screen.getByRole('button', { name: /Include .*src/ }))
  expect(useSearch.getState().applyScope).toHaveBeenCalledWith({ include: './src', exclude: '*.log' })
})

it('excludes an individual file without opening its row', () => {
  render(<SearchPanel focusSeq={0} />)
  fireEvent.click(screen.getByRole('button', { name: /Exclude src/ }))
  expect(useSearch.getState().omitFile).toHaveBeenCalledWith(file.file)
  expect(toggleExpanded).not.toHaveBeenCalled()
})

it('opens a keyboard-selected result and returns to its file without triggering replace', () => {
  useSearch.setState({ showReplace: true })
  const { container } = render(<SearchPanel focusSeq={0} />)
  const list = container.querySelector('.sidebar-scroll')!
  fireEvent.keyDown(list, { key: 'ArrowDown' })
  expect(list.getAttribute('aria-label')).toBe('/repo/src/components/SearchPanel.tsx')
  fireEvent.keyDown(list, { key: 'ArrowRight' })
  act(() => useSearch.setState({ running: true }))
  fireEvent.keyDown(list, { key: 'Enter' })
  fireEvent.click(screen.getByText('search'))
  fireEvent.click(screen.getByRole('button', { name: 'Replace this match' }))
  fireEvent.click(screen.getByRole('button', { name: 'Replace all in this file' }))
  expect(useSearch.getState().replaceMatchInFile).not.toHaveBeenCalled()
  expect(useSearch.getState().replaceInFile).not.toHaveBeenCalled()
  expect(toggleExpanded).not.toHaveBeenCalled()
  expect(openAt).not.toHaveBeenCalled()
  act(() => useSearch.setState({ running: false, results: [{ ...file, matches: [{ ...match }] }] }))
  fireEvent.keyDown(list, { key: 'Enter', isComposing: true })
  expect(openAt).not.toHaveBeenCalled()
  fireEvent.keyDown(list, { key: 'Enter' })
  expect(openAt).toHaveBeenCalledWith('/repo', file.file, match.line, match.column, match.length)
  fireEvent.keyDown(list, { key: 'ArrowLeft' })
  fireEvent.keyDown(list, { key: 'ArrowLeft' })
  expect(toggleExpanded).toHaveBeenCalledWith(file.file)
})
