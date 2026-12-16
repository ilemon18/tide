import type { GitRebaseEntry } from './ipc'

export type RebaseGroup = { first: number; last: number }
export type RebaseDisplayGroup = RebaseGroup & { indices: number[] }

export function rebaseGroups(entries: GitRebaseEntry[]): RebaseGroup[] {
  const groups: RebaseGroup[] = []
  for (let first = 0; first < entries.length;) {
    let last = first
    while (
      last + 1 < entries.length &&
      entries[last + 1].action === 'squash' &&
      entries[last + 1].segment === entries[first].segment
    ) last++
    groups.push({ first, last })
    first = last + 1
  }
  return groups
}

/** Git replays oldest first; the editor presents that same plan newest first. */
export function rebaseDisplayGroups(entries: GitRebaseEntry[]): RebaseDisplayGroup[] {
  return rebaseGroups(entries).reverse().map(({ first, last }) => ({
    first,
    last,
    indices: Array.from({ length: last - first + 1 }, (_, offset) => last - offset),
  }))
}

function oneLineSubject(subject: string) {
  return subject.replace(/[\r\n]+/g, ' ').trim()
}

/** Keep generated squash messages readable across Git clients and OS locales. */
export function formatSquashedCommitMessage(entries: GitRebaseEntry[], group: RebaseGroup) {
  const squashed = entries.slice(group.first, group.last).reverse()
  const lines = squashed.map(entry => `[${entry.sha.slice(0, 10)}] ${oneLineSubject(entry.subject)}`)
  return [
    `${oneLineSubject(entries[group.last].subject)} (+${squashed.length} squashed commits)`,
    '',
    'Squashed commits:',
    ...lines,
  ].join('\n')
}

function selectedIndices(entries: GitRebaseEntry[], selected: ReadonlySet<number>) {
  return [...new Set([...selected].filter(index => index >= 0 && index < entries.length))].sort(
    (a, b) => a - b,
  )
}

function groupContaining(entries: GitRebaseEntry[], index: number) {
  return rebaseGroups(entries).find(group => index >= group.first && index <= group.last)
}

export function squashRebaseSelection(entries: GitRebaseEntry[], selected: ReadonlySet<number>) {
  const indices = selectedIndices(entries, selected)
  if (
    !indices.length ||
    indices.some((index, position) => position > 0 && index !== indices[position - 1] + 1)
  ) return null

  let first = indices[0]
  let last = indices.at(-1)!
  // The visible list is newest first. Include the next replay entry as the squash target.
  if (last < entries.length - 1) last++

  let changed = true
  while (changed) {
    changed = false
    for (const group of rebaseGroups(entries)) {
      if (group.first > last || group.last < first) continue
      const nextFirst = Math.min(first, group.first)
      const nextLast = Math.max(last, group.last)
      if (nextFirst !== first || nextLast !== last) {
        first = nextFirst
        last = nextLast
        changed = true
      }
    }
  }

  if (
    first === last ||
    rebaseGroups(entries).some(group => group.first === first && group.last === last)
  ) return null

  const segment = entries[first].segment
  if (
    entries.slice(first, last + 1).some(
      entry => entry.parents.length > 1 || entry.segment !== segment || entry.action === 'drop',
    )
  ) return null

  const result = entries.map((entry, index) => {
    if (index < first || index > last || index === first) return entry
    return { ...entry, action: 'squash' as const, message: null }
  })
  result[last] = {
    ...result[last],
    action: 'squash',
    message: formatSquashedCommitMessage(entries, { first, last }),
  }
  return { first, last, entries: result }
}

export function rebaseMessageTarget(entries: GitRebaseEntry[], selected: ReadonlySet<number>) {
  const indices = selectedIndices(entries, selected)
  if (!indices.length) return null

  const completeGroup = rebaseGroups(entries).find(
    ({ first, last }) =>
      indices.length === last - first + 1 &&
      indices.every((index, offset) => index === first + offset),
  )
  if (completeGroup) {
    return completeGroup.last > completeGroup.first
      ? { index: completeGroup.last, kind: 'squash' as const, group: completeGroup }
      : entries[completeGroup.first].action === 'drop'
        ? null
        : { index: completeGroup.first, kind: 'commit' as const, group: completeGroup }
  }

  if (indices.length !== 1) return null
  const index = indices[0]
  if (entries[index].action === 'drop') return null
  const group = groupContaining(entries, index)!
  return group.last > group.first
    ? { index: group.last, kind: 'squash' as const, group }
    : { index, kind: 'commit' as const, group }
}

export function setRebaseEditAction(entries: GitRebaseEntry[], index: number, action: 'edit' | 'pick') {
  if (index < 0 || index >= entries.length) return entries
  const next = entries.map((entry, at) =>
    at === index ? { ...entry, action, message: null } : entry,
  )
  for (const previous of rebaseGroups(entries)) {
    if (previous.last === previous.first) continue
    if (entries[previous.last].message !== formatSquashedCommitMessage(entries, previous)) continue
    for (const group of rebaseGroups(next)) {
      if (group.last === group.first || group.first > previous.last || group.last < previous.first)
        continue
      next[group.last] = { ...next[group.last], message: formatSquashedCommitMessage(next, group) }
    }
  }
  return next
}

export function dropRebaseSelection(entries: GitRebaseEntry[], selected: ReadonlySet<number>) {
  const indices = selectedIndices(entries, selected)
  if (!indices.length) return null

  const dropped = new Set<number>()
  for (const index of indices) {
    const group = groupContaining(entries, index)!
    for (let at = group.first; at <= group.last; at++) dropped.add(at)
  }
  if ([...dropped].some(index => entries[index].parents.length > 1)) return null
  if ([...dropped].every(index => entries[index].action === 'drop')) return null

  return entries.map((entry, index) =>
    dropped.has(index) ? { ...entry, action: 'drop' as const, message: null } : entry,
  )
}

export function moveRebaseSelection(
  entries: GitRebaseEntry[],
  selected: ReadonlySet<number>,
  direction: 'up' | 'down',
) {
  const indices = selectedIndices(entries, selected)
  if (!indices.length) return null
  const groups = rebaseGroups(entries)
  const groupIndex = groups.findIndex(
    ({ first, last }) =>
      indices.length === last - first + 1 &&
      indices.every((index, offset) => index === first + offset),
  )
  if (groupIndex < 0) return null

  const group = groups[groupIndex]
  const neighbor = groups[groupIndex + (direction === 'up' ? 1 : -1)]
  if (!neighbor || entries[group.first].segment !== entries[neighbor.first].segment) return null

  const left = group.first < neighbor.first ? group : neighbor
  const right = group.first < neighbor.first ? neighbor : group
  const reordered = [
    ...entries.slice(0, left.first),
    ...entries.slice(right.first, right.last + 1),
    ...entries.slice(left.first, left.last + 1),
    ...entries.slice(right.last + 1),
  ]
  const first = reordered.findIndex(entry => entry.sha === entries[group.first].sha)
  return { first, last: first + group.last - group.first, entries: reordered }
}
