import { expect, it } from 'vitest'
import { fileLabel, nextOutstanding, reviewProgress } from './agentTurnChanges'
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
