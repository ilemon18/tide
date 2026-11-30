import { expect, it } from 'vitest'
import { trimGitGraphPages, prioritizeGitRefs, resizeGitGraphColumn, gitGraphPaneSize } from './gitGraphState'
import { budget } from './memoryBudget'
import type { GitGraphPage } from './ipc'
const page = (offset: number, count: number, name = 'ref'): GitGraphPage => ({ offset, commits: [], refs: Array.from({ length: count }, (_, index) => ({ name: `${name}-${index}`, sha: 'a'.repeat(40), kind: 'tag' })), branch: 'main', branches: [], head: '', snapshot: '', hasMore: true, total: null })
it('evicts old pages and shares one decoration budget across resident pages', () => {
  const latest = page(600, budget.gitGraphRefs())
  const kept = trimGitGraphPages([page(0, 2), page(200, 2), page(400, 2), latest])
  expect(kept.map(item => item.offset)).toEqual([200, 400, 600])
  expect(kept.flatMap(item => item.refs).length).toBeLessThanOrEqual(budget.gitGraphRefs())
  expect(kept[0].refs).toEqual([])
  expect(kept[2].refs.length).toBeGreaterThan(0)
})
it('bounds retained reference bytes even when individual names are large', () => {
  const kept = trimGitGraphPages([page(0, 200, 'x'.repeat(10000)), page(200, 200, 'x'.repeat(10000))])
  const size = kept.flatMap(item => item.refs).reduce((bytes, ref) => bytes + (ref.name.length + ref.sha.length) * 2 + 80, 0)
  expect(size).toBeLessThanOrEqual(budget.gitGraphOutputBytes())
})

it('prioritizes local branches over remotes and all branches over tags', () => {
  const refs = [
    { name: 'release', sha: 'a', kind: 'tag' as const },
    { name: 'origin/main', sha: 'a', kind: 'remote' as const },
    { name: 'main', sha: 'a', kind: 'local' as const },
  ]
  expect(prioritizeGitRefs(refs, true, true).map(ref => ref.kind)).toEqual(['local', 'remote', 'tag'])
  expect(prioritizeGitRefs(refs, false, false).map(ref => ref.name)).toEqual(['main'])
  expect(refs[0].kind).toBe('tag')
  const older = page(0, 1); older.refs[0].kind = 'local'
  const latest = page(200, budget.gitGraphRefs())
  expect(trimGitGraphPages([older, latest])[0].refs).toEqual(older.refs)
})
it('resizes neighboring columns without changing the table width and clamps minimums', () => {
  const initial = [120, 300, 90, 180, 170]
  expect(resizeGitGraphColumn(initial, 1, 20)).toEqual([120, 320, 70, 180, 170])
  expect(resizeGitGraphColumn(initial, 1, 500)[2]).toBe(64)
  expect(resizeGitGraphColumn(initial, 1, -500)[1]).toBe(160)
  expect(resizeGitGraphColumn(initial, 4, 5000)).toBe(initial)
  expect(resizeGitGraphColumn(initial, 1, NaN)).toBe(initial)
})

it('keeps both file/detail regions visible and validates saved pane proportions', () => {
  expect(gitGraphPaneSize('filesHeight')).toBe(0.4)
  expect(gitGraphPaneSize('filesHeight', 2)).toBe(0.85)
  expect(gitGraphPaneSize('filesHeight', -1)).toBe(0.12)
  expect(gitGraphPaneSize('history', NaN)).toBe(0.56)
})
