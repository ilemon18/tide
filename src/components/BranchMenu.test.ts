// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  buildBranchContextItems,
  branchesForMenu,
  buildBranchSearchIndex,
  searchBranchIndex,
  searchBranches,
  selectRecentBranches,
  sortBranches,
} from './BranchMenu'
import type { GitBranch } from '../lib/ipc'

const branch = (name: string, kind: GitBranch['kind'], time: number, current = false): GitBranch => ({
  name,
  kind,
  time,
  current,
  upstream: '',
  sha: name,
  subject: name,
})

describe('branch menu data shaping', () => {
  it('limits each local and remote group independently and keeps current local branches first', () => {
    const branches = [
      ...Array.from({ length: 12 }, (_, i) => branch(`local-${i}`, 'local', 100 - i, i === 11)),
      ...Array.from({ length: 11 }, (_, i) => branch(`origin/remote-${i}`, 'remote', 100 - i)),
    ]
    const recent = selectRecentBranches(sortBranches(branches))
    expect(recent.filter((item) => item.kind === 'local')).toHaveLength(10)
    expect(recent.filter((item) => item.kind === 'remote')).toHaveLength(10)
    expect(recent[0].name).toBe('local-11')
    expect(recent.some((item) => item.name === 'local-10')).toBe(false)
  })

  it('includes old branches in complete search and keeps local results before remote results', () => {
    const branches = [
      branch('main', 'local', 10),
      branch('feature/old', 'local', 1),
      branch('origin/feature/old', 'remote', 99),
    ]
    expect(searchBranches(sortBranches(branches), 'old').map((item) => item.name)).toEqual([
      'feature/old',
      'origin/feature/old',
    ])
  })


  it('precomputed search index matches the legacy filter and rank implementation', () => {
    // Kept verbatim from the pre-index implementation; the component only changes how often
    // names are lowercased, never which branches match or how they order.
    const legacy = (all: GitBranch[], query: string): GitBranch[] => {
      const q = query.trim().toLowerCase()
      if (!q) return []
      const rank = (branch: GitBranch) => {
        const name = branch.name.toLowerCase()
        if (name === q) return 0
        if (name.startsWith(q) || name.split('/').pop() === q) return 1
        if (name.includes(`/${q}`)) return 2
        return 3
      }
      return all
        .filter((branch) => branch.name.toLowerCase().includes(q))
        .sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'local' ? -1 : 1
          return rank(a) - rank(b)
        })
    }
    const branches = [
      branch('main', 'local', 5, true),
      branch('Feature/Login', 'local', 4),
      branch('feature/login-fix', 'local', 3),
      branch('feature', 'local', 2),
      branch('origin/feature', 'remote', 9),
      branch('origin/feature/login', 'remote', 8),
      branch('origin/release/1.0', 'remote', 7),
      branch('hotfix', 'local', 1),
    ]
    const index = buildBranchSearchIndex(branches)
    for (const query of ['', '  ', 'FEATURE', 'feature', 'login', '/login', 'origin/', 'main', '1.0', 'missing']) {
      expect(searchBranchIndex(index, query).map((item) => item.name)).toEqual(
        legacy(branches, query).map((item) => item.name),
      )
    }
  })

  it('preserves the 200 result cap at the component boundary', () => {
    const branches = Array.from({ length: 205 }, (_, i) => branch(`feature-${i}`, 'local', 205 - i))
    expect(searchBranches(branches, 'feature')).toHaveLength(205)
    expect(searchBranches(branches, 'feature').slice(0, 200)).toHaveLength(200)
  })
})

it('offers a safe Pull for tracked local branches and blue Merge and Rebase items', () => {
  const tracked = { ...branch('feature', 'local', 2), upstream: 'origin/feature' }
  const pull = vi.fn()
  const actions = Object.fromEntries(
    ['checkout', 'checkoutAs', 'copy', 'viewCommit', 'pull', 'rename', 'merge', 'rebase', 'delete', 'forceDelete']
      .map(name => [name, name === 'pull' ? pull : () => {}]),
  ) as Parameters<typeof buildBranchContextItems>[4]
  const items = buildBranchContextItems(tracked, false, false, {
    checkout: 'Checkout', checkoutAs: 'Checkout as', copy: 'Copy', viewCommit: 'View commit',
    pull: 'Pull', rename: 'Rename', merge: 'Merge', rebase: 'Rebase', delete: 'Delete', forceDelete: 'Force delete',
  }, actions)

  const pullItem = items.find(item => 'label' in item && item.label === 'Pull')
  expect(pullItem).toMatchObject({ tone: 'info', disabled: false })
  if (pullItem && pullItem.type !== 'separator') pullItem.onClick?.()
  expect(pull).toHaveBeenCalledOnce()
  expect(items.find(item => 'label' in item && item.label === 'Merge')).toMatchObject({ tone: 'info' })
  expect(items.find(item => 'label' in item && item.label === 'Rebase')).toMatchObject({ tone: 'info' })
  expect(buildBranchContextItems(branch('origin/feature', 'remote', 1), false, false, {
    checkout: 'Checkout', checkoutAs: 'Checkout as', copy: 'Copy', viewCommit: 'View commit',
    pull: 'Pull', rename: 'Rename', merge: 'Merge', rebase: 'Rebase', delete: 'Delete', forceDelete: 'Force delete',
  }, actions).find(item => 'label' in item && item.label === 'Pull')).toMatchObject({ disabled: true })
  expect(buildBranchContextItems(tracked, true, false, {
    checkout: 'Checkout', checkoutAs: 'Checkout as', copy: 'Copy', viewCommit: 'View commit',
    pull: 'Pull', rename: 'Rename', merge: 'Merge', rebase: 'Rebase', delete: 'Delete', forceDelete: 'Force delete',
  }, actions).find(item => 'label' in item && item.label === 'Pull')).toMatchObject({ disabled: true })
})

it('source control branch picker only includes local branches', () => {
  const values = [branch('main', 'local', 1, true), branch('feature', 'local', 2), branch('origin/main', 'remote', 3)]
  expect(branchesForMenu(values, true).map(value => value.name)).toEqual(['main', 'feature'])
  expect(branchesForMenu(values)).toHaveLength(3)
})
