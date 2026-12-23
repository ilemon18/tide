import { expect, it, vi } from 'vitest'
import { checkResult, initialChecks, sameTurn, verificationOptions, verificationStatus,
  type VerificationBatch } from './agentVerification'

const target = { root: '/repo', chatId: 'chat', messageId: 'reply' }
const batch: VerificationBatch = {
  ...target, id: 'run', stale: false, stopping: false,
  items: [{ command: 'pnpm run lint', status: 'passed' }, { command: 'pnpm run test', status: 'passed' }],
}

it('recommends existing checks from the root and never treats shell bodies as command names', async () => {
  const scripts = {
    build: 'vite build', dev: 'server', 'test:watch': 'watch', 'lint:fix': 'write', release: 'publish',
    'test:frontend': 'vitest run src', lint: 'eslint . && echo ok', 'test;exit': 'bad', typecheck: 'tsc',
  }
  const readFile = vi.fn(async () => ({ size: 300, mtime: 1, binary: false, content: JSON.stringify({ scripts }) }))
  const statFile = vi.fn(async (root: string, path: string) => {
    if (root !== target.root || !['package.json', 'pnpm-lock.yaml', 'Cargo.toml', 'go.mod'].includes(path)) throw Error('missing')
    return { size: 300, mtime: 1 }
  })
  const options = await verificationOptions(target.root, { statFile, readFile })
  expect(options.map(item => item.command)).toEqual([
    'pnpm run typecheck', 'pnpm run lint', 'pnpm run test:frontend', 'pnpm run build',
    'cargo check', 'cargo test', 'cargo build', 'go test ./...', 'go build ./...',
  ])
  expect(options[1].body).toBe(scripts.lint)
  expect(initialChecks(options)).toEqual(['pnpm run typecheck'])
  expect(initialChecks(options, batch)).toEqual(['pnpm run lint'])
  expect(initialChecks(options.slice(2), batch)).toEqual([])
  expect(await verificationOptions('/else', { statFile, readFile })).toEqual([])
  expect(readFile).toHaveBeenCalledExactlyOnceWith('/repo', 'package.json')
})

it('requires a successful, zero exit and does not infer outcomes from log text', () => {
  const result = { stopped: false, timedOut: false, success: true, exitCode: 0, output: 'error', clipped: false }
  expect(checkResult(result)).toBe('passed')
  expect(checkResult({ ...result, exitCode: 2, output: 'success' })).toBe('failed')
  expect(checkResult({ ...result, exitCode: null })).toBe('unknown')
  expect(checkResult({ ...result, success: false })).toBe('unknown')
  expect(checkResult({ ...result, stopped: true })).toBe('stopped')
  expect(checkResult({ ...result, timedOut: true })).toBe('timeout')
})

it('requires the same workspace, chat and turn, and never certifies a stale or partial batch', () => {
  expect(sameTurn(batch, target)).toBe(true)
  for (const key of ['root', 'chatId', 'messageId']) expect(sameTurn(batch, { ...target, [key]: 'other' })).toBe(false)
  expect(verificationStatus(batch)).toBe('passed')
  expect(verificationStatus({ ...batch, stale: true })).toBe('stale')
  expect(verificationStatus({ ...batch, items: [] })).toBe('unknown')
  expect(verificationStatus({ ...batch, items: [...batch.items, { command: 'x', status: 'unknown' }] })).toBe('unknown')
  expect(verificationStatus({ ...batch, items: [...batch.items, { command: 'x', status: 'timeout' }] })).toBe('failed')
})
