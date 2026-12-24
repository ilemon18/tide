import { expect, it } from 'vitest'
import { fileLabel, nextOutstanding, outsideStaged, reviewProgress, turnFileScope } from './agentTurnChanges'
import type { AgentTurnChanges } from './ipc'

const changes: AgentTurnChanges = {
  snapshot: { worktree: 'tree' }, additions: 0, deletions: 0, truncated: false,
  files: ['a', 'b', 'c', 'd'].map(path => ({ path, status: 'M' as const, additions: 0, deletions: 0, binary: false })),
}

it('uses original indices and excludes undone files from the review total', () => {
  const state = { ...changes, reviewedPaths: ['b', 'c', 'b', 'unrelated'], revertedPaths: ['c'] }
  expect(reviewProgress(state)).toEqual({ pending: [0, 3], total: 3, reviewed: 1 })
  expect(reviewProgress({ ...state, revertedAt: 12 })).toEqual({ pending: [], total: 0, reviewed: 0 })
  expect(fileLabel({ ...changes.files[0], status: 'R', oldPath: 'before' })).toBe('before → a')
})

it('advances after the current file and wraps without choosing it again', () => {
  expect(nextOutstanding([0, 2, 3], 0)).toBe(2)
  expect(nextOutstanding([0, 2, 3], 3)).toBe(0)
  expect(nextOutstanding([2], 2)).toBeUndefined()
  expect(nextOutstanding([], 1)).toBeUndefined()
})

it('matches literal paths on both sides of a rename and counts staged work outside the list', () => {
  const rename = { ...changes.files[0], status: 'R' as const, oldPath: 'before', path: '[a]' }
  const scope = turnFileScope({ ...changes, files: [rename, ...changes.files.slice(1)], revertedPaths: ['b'] })
  expect(scope.includes({ path: 'before', status: 'D' })).toBe(true)
  expect(scope.includes({ path: '[a]', status: '?' })).toBe(true)
  expect(scope.includes({ path: 'a', status: 'M' })).toBe(false)
  expect(scope.includes({ path: 'b', status: 'M' })).toBe(false)
  expect(scope.includes({ path: 'c/x', status: 'M' })).toBe(false)
  expect(scope.includes({ path: '[a]', status: 'R', oldPath: 'outside' })).toBe(false)
  expect(scope.includes({ path: '[a]', status: 'R' })).toBe(false)
  expect(outsideStaged({ staged: [rename, { path: 'b', status: 'A' }], stagedOutsideRoot: 2 }, scope)).toBe(3)
  expect(turnFileScope({ ...changes, revertedAt: 5 }).files).toEqual([])
})
