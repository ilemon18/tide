import { afterEach, expect, it, vi } from 'vitest'
import { MAX_RESULTS, quickOpenDefaults, rememberFile, quickOpenSearch, type QuickEntry } from './quickOpenSearch'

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

it('waits 200 ms after the last keystroke even for small indexes', () => {
  vi.useFakeTimers()
  const sources = [source(['lib/main.ts', 'other.ts'])]
  const publish = vi.fn()
  const cancel = quickOpenSearch(sources, 'm').start!(publish)
  vi.advanceTimersByTime(150)
  cancel()
  quickOpenSearch(sources, 'main').start!(publish)
  vi.advanceTimersByTime(199)
  expect(publish).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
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
