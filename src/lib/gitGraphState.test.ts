// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { gitGraphJumpFilterCandidates, gitGraphJumpReferenceAllowed, trimGitGraphPages, prioritizeGitRefs, displayGitGraphRefs, gitGraphViewportChanged, resizeGitGraphColumn, gitGraphPaneSize } from './gitGraphState'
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

it('relaxes jump filters one step at a time and keeps related remotes only when the exact ref is rendered', () => {
  const filters = { scope: 'current' as const, branch: '', remoteMode: 'local' as const, tagMode: 'none' as const, search: 'needle' }
  const remote = { name: 'origin/topic', kind: 'remote' as const }
  const target = 'a'.repeat(40)
  expect(gitGraphJumpFilterCandidates(filters, remote)).toEqual([
    { ...filters, search: '' },
    { ...filters, remoteMode: 'all', search: '' },
    { ...filters, scope: 'all', branch: '', remoteMode: 'all', search: '' },
  ])
  const ref = { ...remote, sha: target }
  const allowed = { ...filters, currentBranch: 'main' }
  expect(gitGraphJumpReferenceAllowed(allowed, remote, target, [ref])).toBe(true)
  expect(gitGraphJumpReferenceAllowed(allowed, remote, target, [{ ...ref, sha: 'b'.repeat(40) }])).toBe(false)
  expect(gitGraphJumpReferenceAllowed(allowed, remote, target, [{ ...ref, name: 'origin/other' }])).toBe(false)
})

it('relaxes only the hidden reference kind before widening the commit scope', () => {
  expect(gitGraphJumpFilterCandidates(
    { scope: 'current', branch: '', remoteMode: 'none', tagMode: 'none', search: '' },
    { name: 'release', kind: 'tag' },
  )).toEqual([
    { scope: 'current', branch: '', remoteMode: 'none', tagMode: 'local', search: '' },
    { scope: 'all', branch: '', remoteMode: 'none', tagMode: 'local', search: '' },
  ])
  expect(gitGraphJumpFilterCandidates(
    { scope: 'all', branch: '', remoteMode: 'all', tagMode: 'local', search: '' },
    { name: 'origin/release', kind: 'remote-tag' },
  )).toEqual([{ scope: 'all', branch: '', remoteMode: 'all', tagMode: 'all', search: '' }])
})

it('keeps branch-scope jumps inside the chosen scope while clearing search', () => {
  const filters = { scope: 'branch' as const, branch: 'refs/remotes/origin/main', remoteMode: 'none' as const, tagMode: 'local' as const, search: 'needle' }
  expect(gitGraphJumpFilterCandidates(filters, { name: 'origin/main', kind: 'remote' }, true)).toEqual([
    { ...filters, search: '' },
  ])
})

it('orders the current branch, local branches, remote HEAD, remote branches and tags', () => {
  const refs = [
    { name: 'release', sha: 'a', kind: 'tag' as const },
    { name: 'origin/topic', sha: 'a', kind: 'remote' as const },
    { name: 'origin/HEAD', sha: 'a', kind: 'remote' as const, remoteHead: true },
    { name: 'dev', sha: 'a', kind: 'local' as const },
    { name: 'main', sha: 'a', kind: 'local' as const, head: true },
  ]
  expect(prioritizeGitRefs(refs, true, true, 'main').map(ref => ref.name)).toEqual(['main', 'dev', 'origin/HEAD', 'origin/topic', 'release'])
  expect(prioritizeGitRefs(refs, false, false, 'main').map(ref => ref.name)).toEqual(['main', 'dev'])
  expect(refs[0].kind).toBe('tag')
  const older = page(0, 1); older.refs[0].kind = 'local'
  const latest = page(200, budget.gitGraphRefs())
  expect(trimGitGraphPages([older, latest])[0].refs).toEqual(older.refs)
})
it('collapses tags before branches and keeps local branch priority when branches must collapse', () => {
  const refs = [
    { name: 'main', sha: 'a', kind: 'local' as const },
    { name: 'release', sha: 'a', kind: 'tag' as const },
    { name: 'origin/main', sha: 'a', kind: 'remote' as const },
    { name: 'v1.0', sha: 'a', kind: 'tag' as const },
    { name: 'topic', sha: 'a', kind: 'local' as const },
  ]
  const result = displayGitGraphRefs(refs, 3)
  expect(result.visible.map(ref => ref.name)).toEqual(['main', 'origin/main', 'topic'])
  expect(result.hiddenBranches).toEqual([])
  expect(result.hiddenTags.map(ref => ref.name)).toEqual(['release', 'v1.0'])
})
it('uses independent overflow groups for tags and lower-priority branches', () => {
  const refs = [
    { name: 'main', sha: 'a', kind: 'local' as const, head: true },
    { name: 'dev', sha: 'a', kind: 'local' as const },
    { name: 'topic', sha: 'a', kind: 'local' as const },
    { name: 'origin/HEAD', sha: 'a', kind: 'remote' as const, remoteHead: true },
    { name: 'origin/feature', sha: 'a', kind: 'remote' as const },
    { name: 'release', sha: 'a', kind: 'tag' as const },
  ]
  const result = displayGitGraphRefs(refs, 4)
  expect(result.visible.map(ref => ref.name)).toEqual(['main', 'dev', 'topic', 'origin/HEAD'])
  expect(result.hiddenBranches.map(ref => ref.name)).toEqual(['origin/feature'])
  expect(result.hiddenTags.map(ref => ref.name)).toEqual(['release'])
})
it('uses available width to hide tags and remote branches before local branches', () => {
  const refs = [
    { name: 'main-with-a-long-name', sha: 'a', kind: 'local' as const, head: true },
    { name: 'dev', sha: 'a', kind: 'local' as const },
    { name: 'origin/HEAD', sha: 'a', kind: 'remote' as const, remoteHead: true },
    { name: 'origin/feature', sha: 'a', kind: 'remote' as const },
    { name: 'release', sha: 'a', kind: 'tag' as const },
  ]
  const widths: Record<string, number> = { 'main-with-a-long-name': 150, dev: 45, 'origin/HEAD': 85, 'origin/feature': 95, release: 55 }
  const result = displayGitGraphRefs(refs, 4, 245, ref => widths[ref.name], () => 24)
  expect(result.visible.map(ref => ref.name)).toEqual(['main-with-a-long-name', 'dev'])
  expect(result.hiddenBranches.map(ref => ref.name)).toEqual(['origin/HEAD', 'origin/feature'])
  expect(result.hiddenTags.map(ref => ref.name)).toEqual(['release'])
})
it('measures each ref once and preserves all hidden ref order with large decorations', () => {
  const refs = Array.from({ length: 5000 }, (_, index) => ({
    name: `tag-${index}`,
    sha: 'a'.repeat(40),
    kind: 'tag' as const,
  }))
  let measurements = 0
  const result = displayGitGraphRefs(refs, 4, 0, () => { measurements++; return 24 }, () => 24)

  expect(measurements).toBe(refs.length)
  expect(result.visible).toEqual([])
  expect(result.hiddenTags).toEqual(refs)
  expect(result.hiddenBranches).toEqual([])
})
it('updates the virtual graph window only when its row range changes', () => {
  const first = { top: 0, height: 300 }
  expect(gitGraphViewportChanged(first, { top: 1, height: 300 }, 500)).toBe(false)
  expect(gitGraphViewportChanged(first, { top: 9, height: 300 }, 500)).toBe(true)
  expect(gitGraphViewportChanged({ top: 10_000, height: 300 }, { top: 10_001, height: 300 }, 40)).toBe(false)
  expect(gitGraphViewportChanged(first, { top: 0, height: 329 }, 500)).toBe(true)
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
