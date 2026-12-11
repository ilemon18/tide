import { expect, it } from 'vitest'
import { COMMIT_MESSAGE_LIMITS as limits, recentCommitMessages } from './commitMessages'

it('keeps the newest unique full commit messages within the configured limit', () => {
  const recent = recentCommitMessages([' first ', 'first', '', 'second\n\nbody', 'third'])
  expect(recent).toEqual(['first', 'second\n\nbody', 'third'])
  expect(recentCommitMessages(Array.from({ length: limits.recent + 4 }, (_, i) => `message ${i}`)))
    .toHaveLength(limits.recent)
})
