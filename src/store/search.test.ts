import { beforeEach, expect, it, vi } from 'vitest'

const { searchFiles, toast } = vi.hoisted(() => ({ searchFiles: vi.fn(), toast: vi.fn() }))

vi.mock('../lib/ipc', () => ({ api: { searchFiles }, errorText: String }))
vi.mock('../lib/memoryBudget', () => ({ budget: { searchResults: () => 500 } }))
vi.mock('./workspace', () => ({ activeRoot: () => ({ id: '/repo' }) }))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ toast }) } }))
vi.mock('./tabs', () => ({ useTabs: { getState: () => ({ tabs: [], reload: vi.fn() }) } }))
vi.mock('./git', () => ({ useGit: { getState: () => ({ scheduleRefresh: vi.fn() }) } }))
vi.mock('../i18n', () => ({ t: (key: string) => key, tp: (key: string) => key }))

import { useSearch } from './search'

beforeEach(() => {
  searchFiles.mockReset()
  searchFiles.mockResolvedValue({ files: [], total: 0, scanned: 0, truncated: false })
  useSearch.setState({
    query: 'needle',
    include: '',
    exclude: '',
    showFilters: false,
    results: [],
    running: false,
    pending: false,
  })
})

it('folds a searched folder into the files-to-include input instead of a scope', async () => {
  useSearch.getState().searchInFolder('ds-web/.gitlab/')
  expect(useSearch.getState().include).toBe('./ds-web/.gitlab')
  expect(useSearch.getState().showFilters).toBe(true)
  await Promise.resolve()
  expect(searchFiles).toHaveBeenCalledOnce()
  expect(searchFiles).toHaveBeenCalledWith(
    '/repo',
    'needle',
    expect.objectContaining({ include: './ds-web/.gitlab', exclude: null }),
  )
  expect(searchFiles.mock.calls[0][2]).not.toHaveProperty('scope')
})

it('clears the folder restriction when searching in the project root', () => {
  useSearch.setState({ include: './src', showFilters: true })
  useSearch.getState().searchInFolder('')
  expect(useSearch.getState().include).toBe('')
})

it('appends another folder to the include box instead of replacing it', async () => {
  useSearch.setState({ include: './src', showFilters: true })
  useSearch.getState().searchInFolder('docs/', 'add')
  expect(useSearch.getState().include).toBe('./src; ./docs')
  await Promise.resolve()
  expect(searchFiles).toHaveBeenCalledWith(
    '/repo',
    'needle',
    expect.objectContaining({ include: './src; ./docs' }),
  )
})

it('keeps globs and normalizes legacy separators when stacking folders', () => {
  useSearch.setState({ include: '*.ts；./src, ./docs' })
  useSearch.getState().searchInFolder('packages/app', 'add')
  expect(useSearch.getState().include).toBe('*.ts; ./src; ./docs; ./packages/app')
  expect(useSearch.getState().showFilters).toBe(true)
})

it('stacks a folder only once even if it is already listed', () => {
  useSearch.setState({ include: './src; ./docs' })
  useSearch.getState().searchInFolder('docs', 'add')
  expect(useSearch.getState().include).toBe('./src; ./docs')
})

it('leaves the include list alone when stacking the project root', () => {
  useSearch.setState({ include: './src', showFilters: false })
  useSearch.getState().searchInFolder('', 'add')
  expect(useSearch.getState().include).toBe('./src')
  expect(useSearch.getState().showFilters).toBe(true)
})

it('replaces the include list for a plain folder search', () => {
  useSearch.setState({ include: '*.ts; ./src' })
  useSearch.getState().searchInFolder('docs/')
  expect(useSearch.getState().include).toBe('./docs')
})
