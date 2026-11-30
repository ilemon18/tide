import { expect, it } from 'vitest'
import { gitCommitDay, gitFileRows } from './gitGraphFiles'
const files = [{ path: 'src/z.ts', status: 'M' }, { path: 'README.md', status: 'A' }, { path: 'src/a.ts', status: 'D' }]
it('sorts the displayed names and builds folders from only the loaded files', () => {
  expect(gitFileRows(files, false, new Set(), 'en').map(row => row.path)).toEqual(['README.md', 'src/a.ts', 'src/z.ts'])
  const tree = gitFileRows(files, true, new Set(), 'en')
  expect(tree.map(row => [row.path, row.depth])).toEqual([['src', 0], ['src/a.ts', 1], ['src/z.ts', 1], ['README.md', 0]])
  expect(tree[1].file?.status).toBe('D')
  expect(gitFileRows(files, true, new Set(['src']), 'en').map(row => row.path)).toEqual(['src', 'README.md'])
})
it('uses local calendar days across month boundaries rather than elapsed hours', () => {
  const now = new Date(2026, 11, 1, 0, 5)
  expect(gitCommitDay(new Date(2026, 11, 1, 0, 1).getTime() / 1000, now)).toBe('today')
  expect(gitCommitDay(new Date(2026, 10, 30, 0, 1).getTime() / 1000, now)).toBe('yesterday')
  expect(gitCommitDay(new Date(2026, 10, 29, 23, 59).getTime() / 1000, now)).toBeNull()
})
