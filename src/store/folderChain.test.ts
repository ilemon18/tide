import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { resolveDirChain } = vi.hoisted(() => ({ resolveDirChain: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api: { resolveDirChain } }))
import { useFolderChain } from './folderChain'
import { setMemoryProfile } from '../lib/memoryBudget'

function deferred() {
  let resolve!: (value: string) => void
  const promise = new Promise<string>((done) => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  useFolderChain.getState().reset()
  resolveDirChain.mockReset()
})
afterEach(() => setMemoryProfile('normal'))

it('keeps the displayed chain during invalidation and reuses the snapshot for an unchanged result', async () => {
  resolveDirChain.mockResolvedValue('src/a/b')
  useFolderChain.getState().resolve('/repo', 'src', false)
  await Promise.resolve()
  const snapshot = useFolderChain.getState().chains
  const pending = deferred()
  resolveDirChain.mockReturnValue(pending.promise)
  useFolderChain.getState().invalidate('/repo', 'src/a')
  expect(useFolderChain.getState().chains).toBe(snapshot)
  useFolderChain.getState().resolve('/repo', 'src', false)
  expect(resolveDirChain).toHaveBeenCalledTimes(2)
  expect(useFolderChain.getState().chains).toBe(snapshot)
  pending.resolve('src/a/b')
  await Promise.resolve()
  expect(useFolderChain.getState().chains).toBe(snapshot)
  useFolderChain.getState().resolve('/repo', 'src', false)
  expect(resolveDirChain).toHaveBeenCalledTimes(2)
})

it('drops late answers after another invalidation and after workspace release', async () => {
  const old = deferred()
  const fresh = deferred()
  resolveDirChain.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
  useFolderChain.getState().resolve('/repo', 'src', false)
  useFolderChain.getState().invalidate('/repo')
  useFolderChain.getState().resolve('/repo', 'src', true)
  fresh.resolve('src/new')
  await Promise.resolve()
  old.resolve('src/old')
  await Promise.resolve()
  expect(useFolderChain.getState().chains['/repo:src']).toBe('src/new')
  const closing = deferred()
  resolveDirChain.mockReturnValueOnce(closing.promise)
  useFolderChain.getState().invalidate('/repo')
  useFolderChain.getState().resolve('/repo', 'src', true)
  useFolderChain.getState().forget('/repo')
  closing.resolve('src/dead')
  await Promise.resolve()
  expect(useFolderChain.getState().chains).toEqual({})
})

it('invalidates root-level changes and keeps the last good result after a failed probe', async () => {
  resolveDirChain.mockResolvedValueOnce('src/a')
  useFolderChain.getState().resolve('/repo', 'src', false)
  await Promise.resolve()
  resolveDirChain.mockRejectedValueOnce(new Error('unreadable'))
  useFolderChain.getState().invalidate('/repo', '')
  useFolderChain.getState().resolve('/repo', 'src', false)
  await Promise.resolve()
  expect(useFolderChain.getState().chains['/repo:src']).toBe('src/a')
  useFolderChain.getState().resolve('/repo', 'src', false)
  expect(resolveDirChain).toHaveBeenCalledTimes(2)
  resolveDirChain.mockResolvedValueOnce('src')
  useFolderChain.getState().invalidate('/repo', '')
  useFolderChain.getState().resolve('/repo', 'src', false)
  await Promise.resolve()
  expect(useFolderChain.getState().chains['/repo:src']).toBe('src')
})

it('primes a batch until every unseen chain settles, then reuses the cache', async () => {
  const first = deferred()
  const second = deferred()
  resolveDirChain.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  let done = false
  const work = useFolderChain.getState().prime('/repo', ['src', 'pkg', 'src'], false)
    .then(() => { done = true })

  expect(resolveDirChain).toHaveBeenCalledTimes(2)
  first.resolve('src/a')
  await Promise.resolve()
  await Promise.resolve()
  expect(done).toBe(false)

  second.resolve('pkg/b')
  await work
  expect(done).toBe(true)
  expect(useFolderChain.getState().chains).toMatchObject({
    '/repo:src': 'src/a',
    '/repo:pkg': 'pkg/b',
  })

  await useFolderChain.getState().prime('/repo', ['src', 'pkg'], false)
  expect(resolveDirChain).toHaveBeenCalledTimes(2)
})

it('finishes priming after a failed probe without retrying it', async () => {
  resolveDirChain.mockRejectedValueOnce(new Error('unreadable'))
  await expect(useFolderChain.getState().prime('/repo', ['src'], false)).resolves.toBeUndefined()
  expect(useFolderChain.getState().chains['/repo:src']).toBeUndefined()

  await useFolderChain.getState().prime('/repo', ['src'], false)
  expect(resolveDirChain).toHaveBeenCalledTimes(1)
})

it('releases primed waiters when a root is invalidated or reset', async () => {
  const invalidated = deferred()
  resolveDirChain.mockReturnValueOnce(invalidated.promise)
  let invalidateDone = false
  const afterInvalidate = useFolderChain.getState().prime('/repo', ['src'], false)
    .then(() => { invalidateDone = true })
  useFolderChain.getState().invalidate('/repo')
  await afterInvalidate
  expect(invalidateDone).toBe(true)
  invalidated.resolve('src/late')
  await Promise.resolve()
  await Promise.resolve()

  const reset = deferred()
  resolveDirChain.mockReturnValueOnce(reset.promise)
  let resetDone = false
  const afterReset = useFolderChain.getState().prime('/repo', ['pkg'], false)
    .then(() => { resetDone = true })
  useFolderChain.getState().reset()
  await afterReset
  expect(resetDone).toBe(true)
  reset.resolve('src/reset')
  await Promise.resolve()
  await Promise.resolve()
})


it('evicts the least-recently-used compact chains when lightweight mode lowers the cap', async () => {
  resolveDirChain.mockImplementation(async (_root: string, rel: string) => rel)
  setMemoryProfile('light')
  for (let index = 0; index < 260; index += 1) {
    useFolderChain.getState().resolve('/repo', `dir-${index}`, false)
  }
  await vi.waitFor(() => {
    expect(Object.keys(useFolderChain.getState().chains)).toHaveLength(256)
    expect(useFolderChain.getState().chains['/repo:dir-259']).toBe('dir-259')
  })
  expect(useFolderChain.getState().chains['/repo:dir-0']).toBeUndefined()
  expect(useFolderChain.getState().chains['/repo:dir-3']).toBeUndefined()
  expect(useFolderChain.getState().chains['/repo:dir-4']).toBe('dir-4')
})

it('invalidates ancestors and descendants once per batch while retaining unrelated chains', async () => {
  resolveDirChain.mockImplementation(async (_root: string, rel: string) => rel)
  const dirs = ['src', 'src/a/child', 'src/b', 'tools/x', 'tools2']
  const store = useFolderChain.getState()
  await store.prime('/repo', dirs, false)
  await store.prime('/other', dirs, false)
  resolveDirChain.mockClear()
  const revision = useFolderChain.getState().revision
  store.invalidate('/repo', new Set(['src/a', 'tools']))
  expect(useFolderChain.getState().revision).toBe(revision + 1)
  await store.prime('/repo', dirs, false)
  await store.prime('/other', dirs, false)
  expect(resolveDirChain.mock.calls.map(([root, rel]) => [root, rel])).toEqual([
    ['/repo', 'src'], ['/repo', 'src/a/child'], ['/repo', 'tools/x'],
  ])
})
