import { afterEach, expect, it, vi } from 'vitest'
import { MAX_RESULTS, quickOpenSearch, type QuickEntry } from './quickOpenSearch'

const source = (files: string[]) => ({ id: '/repo', name: 'repo', files })
const many = Array.from({ length: 1400 }, (_, i) => `src/other-${i}.ts`)

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('keeps empty and small queries synchronous and bounds the visible list', () => {
  const empty = quickOpenSearch([source(many)], '  ').immediate!
  expect(empty).toHaveLength(MAX_RESULTS)
  expect(empty.map(item => item.path)).toEqual(many.slice(0, MAX_RESULTS))
  expect(quickOpenSearch([source(['lib/main.ts', 'other.ts'])], 'main').immediate)
    .toEqual([{ root: '/repo', rootName: 'repo', path: 'lib/main.ts' }])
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
