import { afterEach, expect, it, vi } from 'vitest'
import { fuzzyMatch, prepareFuzzyScore } from './fuzzy'
import { compactParents, MAX_RESULTS, quickOpenDefaults, rememberFile, quickOpenSearch, type QuickEntry } from './quickOpenSearch'

const source = (files: string[]) => ({ id: '/repo', name: 'repo', files })
const many = Array.from({ length: 1400 }, (_, i) => `src/other-${i}.ts`)

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('shows a bounded initial list immediately', () => {
  const empty = quickOpenSearch([source(many)], '  ').immediate!
  expect(empty).toHaveLength(MAX_RESULTS)
  expect(empty.map(item => item.path)).toEqual(many.slice(0, MAX_RESULTS))
})

it.each([[10, 0], [1400, 30], [10001, 60]])('delays a %i-file scan by %i ms', (size, delay) => {
  vi.useFakeTimers()
  vi.spyOn(performance, 'now').mockReturnValue(0)
  const sources = [source([...Array(size - 1).fill('other.ts'), 'lib/main.ts'])]
  const publish = vi.fn()
  const cancel = quickOpenSearch(sources, 'm').start!(publish)
  cancel()
  quickOpenSearch(sources, './LIB/MAIN/').start!(publish)
  if (delay) vi.advanceTimersByTime(delay - 1)
  expect(publish).not.toHaveBeenCalled()
  vi.advanceTimersToNextTimer()
  expect(publish).toHaveBeenCalledExactlyOnceWith([{ root: '/repo', rootName: 'repo', path: 'lib/main.ts' }])
})

it('yields even when no files match and publishes a late match only on completion', () => {
  vi.useFakeTimers()
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now += 5)
  const publish = vi.fn<(entries: QuickEntry[]) => void>()
  const search = quickOpenSearch([source([...many, 'src/needle.ts'])], 'needle')
  search.start!(publish)
  vi.advanceTimersToNextTimer()
  expect(publish).not.toHaveBeenCalled()
  vi.runAllTimers()
  expect(publish).toHaveBeenCalledExactlyOnceWith([{ root: '/repo', rootName: 'repo', path: 'src/needle.ts' }])
})

it('cancels a superseded search between slices', () => {
  vi.useFakeTimers()
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now += 5)
  const publish = vi.fn()
  const cancel = quickOpenSearch([source(many)], 'other').start!(publish)
  vi.advanceTimersToNextTimer()
  cancel()
  vi.runAllTimers()
  expect(publish).not.toHaveBeenCalled()
})

it('prioritizes recent files, skips vanished paths and keeps open tabs available during indexing', () => {
  rememberFile('/repo', 'gone.ts')
  rememberFile('/repo', 'z.ts')
  rememberFile('/other', 'a.ts')
  const open = [{ root: '/repo', rel: 'b.ts' }]
  expect(quickOpenDefaults([source([])], open).map(row => row.path)).toEqual(['b.ts'])
  expect(quickOpenDefaults([source(['a.ts', 'b.ts', 'c.ts', 'z.ts'])], open, [{ path: '/repo/c.ts' }]).map(row => row.path))
    .toEqual(['z.ts', 'b.ts', 'c.ts', 'a.ts'])
})

it('keeps path highlighting and score-only ranking consistent', () => {
  const target = { path: 'src/lib/QuickOpen.ts', name: 'QuickOpen.ts' }
  expect(fuzzyMatch('src qo', target)?.positions).toEqual([0, 1, 2])
  for (const query of ['src qo', './lib/quick', 'QuickOpen.ts', 'missing']) {
    expect(prepareFuzzyScore(query)(target.path, target.name)).toBe(fuzzyMatch(query, target)?.score ?? null)
  }
})

it('shortens duplicate names only to the first distinguishing directory', () => {
  const files = ['src/a/ui/index.ts', 'src/b/ui/index.ts', 'src/lib/index.ts', 'index.ts', 'src/app/main.ts']
    .map(path => ({ path, root: '/project', rootName: 'project' }))
  expect(compactParents(files)).toEqual(['a/ui', 'b/ui', 'lib', '.', 'src/app'])
  expect(compactParents([files[0], { ...files[0], root: '/other', rootName: 'other' }])).toEqual(['project', 'other'])
})
