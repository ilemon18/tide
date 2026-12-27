import { beforeEach, expect, it, vi } from 'vitest'

const { searchFiles, cancelSearch, replaceInFiles, confirm, toast } = vi.hoisted(() => ({
  searchFiles: vi.fn(), cancelSearch: vi.fn().mockResolvedValue(undefined), replaceInFiles: vi.fn(), confirm: vi.fn(), toast: vi.fn(),
}))

vi.mock('../lib/ipc', () => ({ api: { searchFiles, cancelSearch, replaceInFiles }, errorText: String }))
vi.mock('../lib/memoryBudget', () => ({ budget: { searchResults: () => 500, searchHistory: () => 3 } }))
vi.mock('./workspace', () => ({ activeRoot: () => ({ id: '/repo' }) }))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ toast, confirm }) } }))
vi.mock('./tabs', () => ({ useTabs: { getState: () => ({ tabs: [], reload: vi.fn() }) } }))
vi.mock('./git', () => ({ useGit: { getState: () => ({ scheduleRefresh: vi.fn() }) } }))
vi.mock('../i18n', () => ({ t: (key: string) => key, tp: (key: string) => key }))

import { useSearch } from './search'

beforeEach(() => {
  confirm.mockReset().mockResolvedValue(true)
  replaceInFiles.mockReset().mockResolvedValue({ replacedFiles: 1, replacedMatches: 1 })
  cancelSearch.mockClear()
  searchFiles.mockReset()
  searchFiles.mockResolvedValue({ files: [], total: 0, scanned: 0, truncated: false })
  useSearch.setState({
    query: 'needle',
    recent: [], omitted: [], replacement: '', regex: false, wholeWord: false, caseSensitive: false,
    include: '',
    exclude: '',
    showFilters: false,
    results: [],
    running: false,
    pending: false,
  })
})

it('clears a failed search on retry and ignores late errors from an older query', async () => {
  searchFiles.mockRejectedValueOnce('invalid pattern')
  await useSearch.getState().run()
  expect(useSearch.getState().searchError).toBe('invalid pattern')
  const retry = toast.mock.calls.at(-1)![3]
  expect(retry()).toBe(true)
  await Promise.resolve()
  expect(retry()).toBe(false)
  expect(useSearch.getState().searchError).toBeNull()
  let reject!: (reason: string) => void
  searchFiles.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
  const stale = useSearch.getState().run()
  const scan = searchFiles.mock.calls.at(-1)![2].scan
  expect(scan).toEqual([expect.any(String), expect.any(Number)])
  useSearch.getState().clear()
  expect(cancelSearch).toHaveBeenCalledExactlyOnceWith(scan)
  reject('old failure')
  await stale
  expect(useSearch.getState().searchError).toBeNull()
  expect(toast.mock.calls.some(([text]) => text === 'old failure')).toBe(false)
})

it('cancels before debounce and ignores results arriving after leaving search', async () => {
  let finish!: () => void
  searchFiles.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ files: [], total: 0, scanned: 12, truncated: false })
  }))
  const first = useSearch.getState().run()
  useSearch.getState().setQuery('new')
  expect(cancelSearch).toHaveBeenCalledExactlyOnceWith(searchFiles.mock.calls[0][2].scan)
  useSearch.getState().dropResults()
  finish()
  await first
  expect(useSearch.getState()).toMatchObject({ scanned: 0, pending: false, recent: [] })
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

it('keeps only bounded successful searches and restores all matching options in a single scan', async () => {
  const run = useSearch.getState().run
  for (const query of ['first', 'second', 'third', 'needle', 'needles']) {
    useSearch.setState({ query, regex: true, wholeWord: true, caseSensitive: true, include: './src', exclude: '*.map' })
    await run()
  }
  const entries = useSearch.getState().recent
  expect(entries.map(item => item.query)).toEqual(['needles', 'third', 'second'])
  searchFiles.mockRejectedValueOnce(new Error('invalid pattern'))
  useSearch.setState({ query: '[', regex: true })
  await run()
  expect(useSearch.getState().recent).toEqual(entries)
  searchFiles.mockClear()
  useSearch.getState().setQuery('cancel this debounce')
  useSearch.getState().recall({ ...entries[1], root: '/other' })
  expect(searchFiles).not.toHaveBeenCalled()
  useSearch.getState().recall(entries[1])
  await Promise.resolve()
  expect(searchFiles).toHaveBeenCalledExactlyOnceWith('/repo', 'third', expect.objectContaining({
    regex: true, wholeWord: true, caseSensitive: true, include: './src', exclude: '*.map',
  }))
  useSearch.getState().clearRecent()
  expect(useSearch.getState().recent).toEqual([])
})

it('applies scope without changing the query and skips omitted literal paths through replacement and rescans', async () => {
  const first = 'src/a[1];part.ts'
  const files = [first, 'src/b.ts'].map(file => ({ file, matches: [{ line: 1 }] }))
  searchFiles.mockResolvedValue({ files, total: 2, scanned: 2, truncated: false })
  useSearch.getState().applyScope({ include: './src', exclude: '*.log' })
  await Promise.resolve()
  expect(searchFiles).toHaveBeenCalledWith('/repo', 'needle', expect.objectContaining({ include: './src', exclude: '*.log' }))
  useSearch.getState().omitFile(first)
  expect(useSearch.getState().total).toBe(1)
  await useSearch.getState().replaceAll()
  expect(replaceInFiles).toHaveBeenCalledExactlyOnceWith('/repo', 'needle', expect.any(Object), '', ['src/b.ts'])
  expect(useSearch.getState().results.map(row => row.file)).toEqual(['src/b.ts'])
  useSearch.getState().restoreFiles()
  await Promise.resolve()
  expect(useSearch.getState().results).toEqual(files)
  useSearch.getState().omitFile(first)
  useSearch.getState().toggleOption('regex')
  expect(useSearch.getState().omitted).toEqual([])
})

it('invalidates a replacement confirmation when the visible targets change', async () => {
  searchFiles.mockResolvedValue({ files: [{ file: 'a', matches: [] }], total: 1, scanned: 1, truncated: false })
  await useSearch.getState().run()
  const operation = useSearch.getState().replaceAll()
  useSearch.getState().omitFile('a')
  await operation
  expect(replaceInFiles).not.toHaveBeenCalled()
})
