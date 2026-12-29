import { beforeEach, expect, it, vi } from 'vitest'

const { searchFiles, cancelSearch, replaceInFiles, replaceMatch, confirm, toast, tabs, reload } = vi.hoisted(() => ({
  searchFiles: vi.fn(), cancelSearch: vi.fn().mockResolvedValue(undefined), replaceInFiles: vi.fn(), replaceMatch: vi.fn(),
  reload: vi.fn(),
  confirm: vi.fn(), toast: vi.fn(), tabs: [] as { kind: string; root: string; rel: string; dirty: boolean }[],
}))

vi.mock('../lib/ipc', () => ({ api: { searchFiles, cancelSearch, replaceInFiles, replaceMatch }, errorText: String }))
vi.mock('../lib/memoryBudget', () => ({ budget: { searchResults: () => 500, searchHistory: () => 3 } }))
vi.mock('./workspace', () => ({ activeRoot: () => ({ id: '/repo' }) }))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ toast, confirm }) } }))
vi.mock('./tabs', () => ({ useTabs: { getState: () => ({ tabs, reload }) } }))
vi.mock('./git', () => ({ useGit: { getState: () => ({ scheduleRefresh: vi.fn() }) } }))
vi.mock('../i18n', () => ({ t: (key: string) => key, tp: (key: string) => key }))

import { useSearch } from './search'

beforeEach(() => {
  tabs.length = 0
  reload.mockClear()
  replaceMatch.mockReset()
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
    searchError: null,
    replacing: null,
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

it('only shrinks the approved file set and checks for new edits during the write', async () => {
  const files = ['a', 'b', 'c'].map(file => ({ file, matches: [{ line: 1 }] }))
  searchFiles.mockResolvedValue({ files, total: 3, scanned: 3, truncated: false })
  tabs.push(...files.map(({ file }) => ({ kind: 'file', root: '/repo', rel: file, dirty: file === 'a' })))
  await useSearch.getState().run()
  replaceInFiles.mockImplementationOnce(async () => {
    tabs[2].dirty = true
    return { replacedFiles: 1, replacedMatches: 1 }
  })
  const operation = useSearch.getState().replaceAll()
  tabs[0].dirty = false
  tabs[1].dirty = true
  await operation
  expect(replaceInFiles).toHaveBeenCalledExactlyOnceWith('/repo', 'needle', expect.any(Object), '', ['c'])
  expect(reload).toHaveBeenCalledExactlyOnceWith('/repo', 'c', { silent: true })
})

it('serializes result actions, rejects stale positions and only rescans the latest query', async () => {
  const files = [{ file: 'a', matches: [{ line: 2, column: 3 }] }]
  searchFiles.mockResolvedValue({ files, total: 1, scanned: 1, truncated: false })
  const search = useSearch.getState()
  await search.run()
  await search.replaceMatchInFile('a', 1, 1)
  expect(replaceMatch).not.toHaveBeenCalled()
  let finish!: () => void
  replaceMatch.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ replacedFiles: 1, replacedMatches: 1 })
  }))
  const operation = search.replaceMatchInFile('a', 2, 3)
  await search.replaceMatchInFile('a', 2, 3)
  await search.replaceInFile('a')
  await search.replaceAll()
  expect(replaceMatch).toHaveBeenCalledOnce()
  expect(replaceInFiles).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  search.setQuery('new')
  await search.run()
  expect(searchFiles).toHaveBeenCalledOnce()
  finish()
  await operation
  expect(searchFiles).toHaveBeenCalledTimes(2)
  expect(searchFiles).toHaveBeenLastCalledWith('/repo', 'new', expect.any(Object))
  expect(useSearch.getState()).toMatchObject({ pending: false, running: false, replacing: null })
})

it('does not repopulate results after leaving the panel during a write', async () => {
  const files = [{ file: 'a', matches: [{ line: 2, column: 3 }] }]
  searchFiles.mockResolvedValue({ files, total: 1, scanned: 1, truncated: false })
  await useSearch.getState().run()
  const operation = useSearch.getState().replaceInFile('a')
  useSearch.getState().dropResults()
  await operation
  expect(searchFiles).toHaveBeenCalledOnce()
  expect(useSearch.getState()).toMatchObject({ pending: false, results: [], replacing: null })
})
