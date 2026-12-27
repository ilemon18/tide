// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { Tab } from '../store/tabs'
import { budget, setMemoryProfile } from './memoryBudget'
import { checkpoint, clearRecovery, flushRecovery, noteEditorChange, readRecovery, setRecoveryWriter } from './editorRecovery'

const root = '/repo'
const file = (id: string, options: Partial<Tab> = {}): Tab => ({
  id, kind: 'file', root, rel: id, name: id, dirty: true, readOnly: false, tier: 'full',
  pinned: false, temporary: false, mtime: 0, ...options,
})

afterEach(() => {
  setRecoveryWriter()
  setMemoryProfile('normal')
  vi.restoreAllMocks()
  vi.useRealTimers()
  localStorage.clear()
})

it('isolates writable project edits, including empty documents and unmounted copies', () => {
  const tabs = [
    file('a'), file('clean', { dirty: false }), file('outside', { external: true }),
    file('preview', { readOnly: true }), file('elsewhere', { root: '/other' }),
    file('draft', { kind: 'untitled' }), file('diff', { kind: 'diff' }),
    file('copy', { root: '', rel: '', kind: 'untitled', recoveredFrom: { root, rel: 'b' } }),
  ]
  expect(checkpoint(root, tabs, 'a', id => id === 'a' ? '' : id)).toBe(true)
  expect(readRecovery(root)).toEqual([{ rel: 'b', text: 'copy' }, { rel: 'a', text: '' }])
  expect(readRecovery('/other')).toEqual([])
  expect(checkpoint(root, [], null, () => undefined)).toBe(true)
  expect(readRecovery(root)).toEqual([])
})

it('reuses unchanged document snapshots but replaces same-length edits', () => {
  const tabs = [file('a'), file('b')]
  const stable = { length: 1, toString: vi.fn(() => 'a') }
  for (const text of ['b', 'c']) {
    checkpoint(root, tabs, 'a', id => id === 'a' ? stable : { length: 1, toString: () => text })
  }
  expect(stable.toString).toHaveBeenCalledOnce()
  expect(readRecovery(root)).toEqual([{ rel: 'a', text: 'a' }, { rel: 'b', text: 'c' }])
})

it('prioritizes the active file within the limit and never truncates a document', () => {
  setMemoryProfile('light')
  const tabs = Array.from({ length: budget.recoveryFiles() + 2 }, (_, i) => file(String(i)))
  const active = tabs.at(-1)!.id
  const tooBig = 'x'.repeat(budget.recoveryFileChars() + 1)
  expect(checkpoint(root, tabs, active, id => id === '0' ? tooBig : id)).toBe(false)
  const copies = readRecovery(root)
  expect(copies).toHaveLength(budget.recoveryFiles())
  expect(copies[0]).toEqual({ rel: active, text: active })
  expect(copies.some(item => item.rel === '0')).toBe(false)
})

it('retains a full-sized recovery after switching to lightweight mode', () => {
  const text = 'a'.repeat(budget.recoveryFileChars())
  expect(checkpoint(root, [file('a')], 'a', () => text)).toBe(true)
  setMemoryProfile('light')
  const copy = file('copy', { kind: 'untitled', recoveredFrom: { root, rel: 'a' } })
  expect(checkpoint(root, [copy], null, () => readRecovery(root)[0]?.text)).toBe(true)
  expect(readRecovery(root)[0]?.text.length).toBe(text.length)
})

it('keeps the last good copy if an editor is missing or storage is full, and clears only recovery data', () => {
  localStorage.setItem('other', 'keep')
  checkpoint(root, [file('a')], 'a', () => 'original')
  expect(checkpoint(root, [file('a')], 'a', () => undefined)).toBe(false)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
  expect(checkpoint(root, [file('a')], 'a', () => 'new')).toBe(false)
  expect(readRecovery(root)).toEqual([{ rel: 'a', text: 'original' }])
  expect(clearRecovery()).toBe(true)
  expect(readRecovery(root)).toEqual([])
  expect(localStorage.getItem('other')).toBe('keep')
})

it('coalesces typing without postponing the first deadline and cancels pending writes on disable', () => {
  vi.useFakeTimers()
  const write = vi.fn()
  setRecoveryWriter(write)
  noteEditorChange()
  vi.advanceTimersByTime(1000)
  noteEditorChange()
  vi.advanceTimersByTime(500)
  expect(write).toHaveBeenCalledTimes(1)
  noteEditorChange()
  flushRecovery()
  noteEditorChange()
  setRecoveryWriter()
  vi.runAllTimers()
  expect(write).toHaveBeenCalledTimes(2)
})
