import { expect, it } from 'vitest'
import { filterFavoriteFiles, relativeFavoritePath, sameFavoritePath } from './favoriteFiles'

const files = [
  { path: '/repo/src/App.tsx', name: 'App.tsx', addedAt: 1 },
  { path: '/notes/todo.md', name: 'todo.md', addedAt: 2 },
]

it('searches favorite files by name or absolute path', () => {
  expect(filterFavoriteFiles(files, 'app')).toEqual([files[0]])
  expect(filterFavoriteFiles(files, '/notes')).toEqual([files[1]])
  expect(filterFavoriteFiles(files, ' ')).toEqual(files)
})

it('compares favorite paths with either platform separator spelling', () => {
  expect(sameFavoritePath('C:\\repo\\src\\app.ts', 'C:/repo/src/app.ts')).toBe(true)
  expect(sameFavoritePath('/repo/src/app.ts', '/repo/src/other.ts')).toBe(false)
})

it('uses the deepest known workspace for relative copies and falls back to the filename', () => {
  expect(relativeFavoritePath('/repo/packages/ui/src/App.tsx', [{ id: '/repo' }], [
    { path: '/repo', name: 'repo', openedAt: 1 },
    { path: '/repo/packages/ui', name: 'ui', openedAt: 2 },
  ])).toBe('src/App.tsx')
  expect(relativeFavoritePath('/notes/todo.md', [], [])).toBe('todo.md')
})

it('uses the same Windows prefix rules for favorite identity and nested labels', () => {
  expect(sameFavoritePath('//?/C:/Work/ui/file.ts', 'c:/Work/ui/file.ts')).toBe(true)
  expect(relativeFavoritePath('C:/Work/ui/file.ts', [{ id: '//?/C:/Work' }, { id: 'C:/Work/ui' }], [])).toBe('file.ts')
})
