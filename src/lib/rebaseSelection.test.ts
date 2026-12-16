import { expect, it } from 'vitest'
import type { GitRebaseEntry } from './ipc'
import {
  dropRebaseSelection,
  formatSquashedCommitMessage,
  moveRebaseSelection,
  rebaseDisplayGroups,
  rebaseGroups,
  rebaseMessageTarget,
  setRebaseEditAction,
  squashRebaseSelection,
} from './rebaseSelection'

const entries = (count = 5): GitRebaseEntry[] =>
  Array.from({ length: count }, (_, index) => ({
    sha: String(index + 1).repeat(40),
    parents: [String(index).repeat(40)],
    subject: `Commit ${index + 1}`,
    time: index,
    action: 'pick',
    segment: 0,
    message: null,
  }))

it('displays commits and squash groups newest first while retaining replay indices', () => {
  const source = entries()
  source[2].action = 'squash'
  source[4].action = 'squash'
  expect(rebaseGroups(source)).toEqual([
    { first: 0, last: 0 },
    { first: 1, last: 2 },
    { first: 3, last: 4 },
  ])
  expect(rebaseDisplayGroups(source)).toEqual([
    { first: 3, last: 4, indices: [4, 3] },
    { first: 1, last: 2, indices: [2, 1] },
    { first: 0, last: 0, indices: [0] },
  ])
})

it('formats portable squash text with newest squashed entries first', () => {
  expect(formatSquashedCommitMessage(entries(4), { first: 0, last: 3 })).toBe(
    'Commit 4 (+3 squashed commits)\n\nSquashed commits:\n' +
      '[3333333333] Commit 3\n[2222222222] Commit 2\n[1111111111] Commit 1',
  )
})

it('squashes a contiguous selection into its newer neighbor without changing source order', () => {
  for (let count = 2; count <= 8; count++) {
    const source = entries(count)
    for (let first = 0; first < count; first++) {
      for (let last = first; last < count; last++) {
        const selected = new Set(Array.from({ length: last - first + 1 }, (_, index) => first + index))
        const result = squashRebaseSelection(source, selected)
        if (last === count - 1 && first === last) {
          expect(result).toBeNull()
          continue
        }
        const expectedLast = last < count - 1 ? last + 1 : last
        expect(result).not.toBeNull()
        expect(result!.first).toBe(first)
        expect(result!.last).toBe(expectedLast)
        expect(result!.entries.map(entry => entry.sha)).toEqual(source.map(entry => entry.sha))
        expect(result!.entries[first].action).toBe('pick')
        expect(result!.entries.slice(first + 1, expectedLast + 1).every(entry => entry.action === 'squash')).toBe(true)
        expect(result!.entries[expectedLast].message).toContain(
          `Commit ${expectedLast + 1} (+${expectedLast - first} squashed commits)`,
        )
      }
    }
    expect(source.every(entry => entry.action === 'pick' && entry.message === null)).toBe(true)
  }
})

it('refuses discontiguous, top-only, dropped, merge and cross-segment squash selections', () => {
  const source = entries()
  expect(squashRebaseSelection(source, new Set([0, 2]))).toBeNull()
  expect(squashRebaseSelection(source, new Set([4]))).toBeNull()
  source[1].parents.push('merge')
  expect(squashRebaseSelection(source, new Set([0]))).toBeNull()
  source[1].parents.pop()
  source[1].action = 'drop'
  expect(squashRebaseSelection(source, new Set([0]))).toBeNull()
  source[1].action = 'pick'
  source[1].segment = 1
  expect(squashRebaseSelection(source, new Set([0]))).toBeNull()
})

it('extends existing squash groups on either side and retains edit intent', () => {
  const source = entries()
  source[2].action = 'squash'
  const older = squashRebaseSelection(source, new Set([0]))!
  expect([older.first, older.last]).toEqual([0, 2])
  expect(older.entries.slice(1, 3).every(entry => entry.action === 'squash')).toBe(true)
  expect(older.entries[2].message).toContain('Commit 3 (+2 squashed commits)')

  const adjacent = squashRebaseSelection(older.entries, new Set([0, 1, 2]))!
  expect(adjacent.last).toBe(3)
  const newer = squashRebaseSelection(adjacent.entries, new Set([3]))!
  expect([newer.first, newer.last]).toEqual([0, 4])
  expect(rebaseGroups(newer.entries)).toEqual([{ first: 0, last: 4 }])

  const withEdit = entries(4)
  withEdit[0].action = 'edit'
  const all = squashRebaseSelection(withEdit, new Set([0, 1, 2, 3]))!
  expect(all.entries[0]).toEqual(withEdit[0])
  expect(all.entries.slice(1).every(entry => entry.action === 'squash')).toBe(true)
})

it('targets commit messages and the final message of squash groups', () => {
  const grouped = squashRebaseSelection(entries(4), new Set([1]))!.entries
  expect(rebaseMessageTarget(grouped, new Set([1, 2]))).toEqual({
    index: 2,
    kind: 'squash',
    group: { first: 1, last: 2 },
  })
  expect(rebaseMessageTarget(grouped, new Set([1]))).toEqual({
    index: 2,
    kind: 'squash',
    group: { first: 1, last: 2 },
  })
  expect(rebaseMessageTarget(grouped, new Set([0]))).toEqual({
    index: 0,
    kind: 'commit',
    group: { first: 0, last: 0 },
  })
  expect(rebaseMessageTarget(grouped, new Set([0, 3]))).toBeNull()
})

it('regenerates automatic squash text when an edit choice splits a group', () => {
  const grouped = squashRebaseSelection(entries(4), new Set([0, 1]))!.entries
  const splitMiddle = setRebaseEditAction(grouped, 1, 'edit')
  expect(rebaseGroups(splitMiddle)).toEqual([
    { first: 0, last: 0 },
    { first: 1, last: 2 },
    { first: 3, last: 3 },
  ])
  expect(splitMiddle[2].message).toBe(
    'Commit 3 (+1 squashed commits)\n\nSquashed commits:\n[2222222222] Commit 2',
  )

  const splitLast = setRebaseEditAction(grouped, 2, 'edit')
  expect(rebaseGroups(splitLast)).toEqual([
    { first: 0, last: 1 },
    { first: 2, last: 2 },
    { first: 3, last: 3 },
  ])
  expect(splitLast[1].message).toBe(
    'Commit 2 (+1 squashed commits)\n\nSquashed commits:\n[1111111111] Commit 1',
  )
})

it('drops selected commits or complete squash groups and refuses merge commits', () => {
  const grouped = squashRebaseSelection(entries(5), new Set([1, 2]))!.entries
  const dropped = dropRebaseSelection(grouped, new Set([2]))!
  expect(dropped.slice(1, 4).every(entry => entry.action === 'drop' && entry.message === null)).toBe(true)
  expect(dropRebaseSelection(dropped, new Set([2]))).toBeNull()

  const merge = entries(3)
  merge[1].parents.push('merge-parent')
  expect(dropRebaseSelection(merge, new Set([0, 1]))).toBeNull()
})

it('moves complete commits and squash groups in display directions within one segment', () => {
  const source = entries(5)
  source[2].action = 'squash'
  const up = moveRebaseSelection(source, new Set([1, 2]), 'up')!
  expect(up.entries.map(entry => Number(entry.sha[0]) - 1)).toEqual([0, 3, 1, 2, 4])
  expect([up.first, up.last]).toEqual([2, 3])
  const down = moveRebaseSelection(up.entries, new Set([2, 3]), 'down')!
  expect(down.entries.map(entry => Number(entry.sha[0]) - 1)).toEqual([0, 1, 2, 3, 4])
  expect(moveRebaseSelection(source, new Set([2]), 'up')).toBeNull()
  expect(moveRebaseSelection(source, new Set([4]), 'up')).toBeNull()

  const split = entries(3)
  split[2].segment = 1
  expect(moveRebaseSelection(split, new Set([1]), 'up')).toBeNull()
})
