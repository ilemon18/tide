// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { commandAliases, nameCommand, readBookmarks, shortcutChars, toggleBookmark, validCommand } from './projectShortcuts'

afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

it('separates projects, filters and commands and removes explicit bookmarks', () => {
  const filters = { include: './src', exclude: '*.test.ts' }
  expect(toggleBookmark('/one', 'scopes', filters)).toEqual([filters])
  expect(toggleBookmark('/one', 'commands', 'pnpm dev')).toEqual(['pnpm dev'])
  expect(nameCommand('/one','pnpm dev','Web')).toBe(true)
  expect(nameCommand('/two','pnpm dev','Web')).toBe(false)
  expect(commandAliases('/one').get('pnpm dev')).toBe('Web')
  expect(readBookmarks('/two', 'commands')).toEqual([])
  expect(readBookmarks('/one', 'scopes')).toEqual([filters])
  expect(toggleBookmark('/one', 'commands', 'pnpm dev')).toEqual([])
  expect(commandAliases('/one').size).toBe(0)
  expect(readBookmarks('/one', 'commands')).toEqual([])
})

it('rejects control sequences and handles corrupt or unavailable storage', () => {
  for (const value of ['a\rwhoami', '\x1b[A', 'a\u202eb', ' ', 'x'.repeat(shortcutChars + 1)]) {
    expect(validCommand(value)).toBe(false)
  }
  vi.spyOn(Storage.prototype, 'getItem').mockReturnValueOnce('{')
  expect(readBookmarks('/one', 'commands')).toEqual([])
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
  expect(toggleBookmark('/one', 'commands', 'pnpm dev')).toBeNull()
})
