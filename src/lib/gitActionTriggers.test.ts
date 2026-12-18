import { expect, it } from 'vitest'
import type { GitAction, GitActionTriggerConfig } from './ipc'
import {
  findGitActionTriggerConflicts,
  formatGitActionTriggerBranches,
  gitActionConfigByteLength,
  gitActionTriggerIssue,
  gitActionTriggerSelectionCounts,
  matchingGitActionBranches,
  parseGitActionTriggerBranches,
} from './gitActionTriggers'

const projectKey = (value: number) => `path-${value.toString(16).padStart(64, '0')}`

function trigger(overrides: Partial<GitActionTriggerConfig> = {}): GitActionTriggerConfig {
  return {
    enabled: true,
    conditions: ['PUSH'],
    projects: [projectKey(1)],
    branches: ['main'],
    promptTimeoutSeconds: 10,
    autoRun: false,
    ...overrides,
  }
}

function action(id: string, config = trigger()): GitAction {
  return { id, name: id, command: 'echo done', trigger: config }
}

it('parses and formats semicolon-separated branch names with escaped semicolons', () => {
  const branches = parseGitActionTriggerBranches('main; release/1; feature\\;canary\nmain')
  expect(branches).toEqual(['main', 'release/1', 'feature;canary'])
  expect(formatGitActionTriggerBranches(branches)).toBe('main; release/1; feature\\;canary')
})

it('reports incomplete, invalid, over-limit and excessive trigger selections', () => {
  expect(gitActionTriggerIssue(trigger({ branches: [] }))).toBe('incomplete')
  expect(gitActionTriggerIssue(trigger({ branches: ['bad branch'] }))).toBe('invalidBranches')

  const tooManyBranches = Array.from({ length: 257 }, (_, index) => `branch-${index}`)
  expect(gitActionTriggerIssue(trigger({ branches: tooManyBranches }))).toBe('tooManyBranches')

  const manyProjects = Array.from({ length: 60 }, (_, index) => projectKey(index + 1))
  const manyBranches = Array.from({ length: 60 }, (_, index) => `branch-${index}`)
  const excessive = trigger({
    conditions: ['PUSH', 'PULL', 'FETCH'],
    projects: manyProjects,
    branches: manyBranches,
  })
  expect(gitActionTriggerSelectionCounts(excessive).combinations).toBe(10_800)
  expect(gitActionTriggerIssue(excessive)).toBe('tooManyCombinations')
})

it('rejects overlapping triggers and matches only configured projects, operations and branches', () => {
  const first = action('first')
  const second = action('second')
  expect(findGitActionTriggerConflicts([first, second])).toEqual(new Set(['first', 'second']))
  expect(
    matchingGitActionBranches(first, projectKey(1), {
      id: 'operation',
      root: '/repo',
      condition: 'PUSH',
      branches: ['feature', 'main', 'main'],
    }),
  ).toEqual(['main'])
  expect(
    matchingGitActionBranches(first, projectKey(2), {
      id: 'operation',
      root: '/repo',
      condition: 'PUSH',
      branches: ['main'],
    }),
  ).toEqual([])
})

it('measures the same persisted action envelope used by the config limit', () => {
  const actions = [{ id: 'publish', name: 'Publish', command: 'echo done' }]
  const encoded = new TextEncoder().encode(JSON.stringify({ actions, showOutput: true })).length
  expect(gitActionConfigByteLength(actions, true)).toBe(encoded)
})
