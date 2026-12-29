import { beforeEach, expect, it, vi } from 'vitest'
import { api, type FileIndexPage } from '../lib/ipc'
import { indexHasFile, useFileIndex } from './fileIndex'

vi.mock('../lib/ipc', () => ({ api: { listFiles: vi.fn() }, errorText: String }))

const root = '/repo'
const store = useFileIndex.getState()
const current = () => useFileIndex.getState().byRoot[root]

beforeEach(() => {
  store.forget(root)
  vi.mocked(api.listFiles).mockReset()
})

it('does not repopulate a reclaimed index when an older request resolves after reopening', async () => {
  let resolve!: (value: FileIndexPage) => void
  const files = ['a', '𐀀', '\ue000']
  vi.mocked(api.listFiles)
    .mockReturnValueOnce(new Promise(done => { resolve = done }))
    .mockResolvedValueOnce({ files, truncated: false })
  const old = store.ensure(root)
  store.forget(root)
  await store.ensure(root)
  resolve({ files: ['old'], truncated: true })
  await old
  expect(current().files).toBe(files)
  expect(current().truncated).toBe(false)
  expect(files.every(path => indexHasFile(current(), path))).toBe(true)
  expect(indexHasFile(current(), 'old')).toBe(false)
})

it('remembers a watcher invalidation during a build and retries on next use', async () => {
  vi.mocked(api.listFiles).mockImplementation(async () => ({ files: ['a'], truncated: false }))
  const first = store.ensure(root)
  store.invalidate(root)
  await first
  const paths = current().files
  expect(current().stale).toBe(true)
  await store.ensure(root)
  expect(current().files).toBe(paths)
  expect(current().stale).toBe(false)
  expect(api.listFiles).toHaveBeenCalledTimes(2)
})

it('retains cached files across a failed refresh and clears the error on retry', async () => {
  const files = ['cached.ts']
  vi.mocked(api.listFiles).mockResolvedValueOnce({ files, truncated: false })
    .mockRejectedValueOnce('Offline').mockResolvedValueOnce({ files: ['fresh.ts'], truncated: false })
  await store.ensure(root)
  store.invalidate(root)
  await store.ensure(root)
  expect(current()).toMatchObject({ files, error: 'Offline', stale: true, building: false })
  const retry = store.ensure(root)
  expect(current().error).toBeUndefined()
  await retry
  expect(current()).toMatchObject({ files: ['fresh.ts'], stale: false })
})
