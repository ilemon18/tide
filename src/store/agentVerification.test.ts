import { beforeEach, expect, it, vi } from 'vitest'
import { api, type AgentVerificationResult } from '../lib/ipc'
import { verificationStatus } from '../lib/agentVerification'
import { invalidateVerifications, reconcileVerifications, runVerifications, stopVerification, useVerification } from './agentVerification'

vi.mock('../lib/ipc', () => ({
  api: { statFile: vi.fn(), readFile: vi.fn(), agentVerifyRun: vi.fn(), agentVerifyStop: vi.fn() },
  errorText: String,
}))
const owner = { root: '/repo', chatId: 'a', messageId: 'm' }
const checks = [{ command: 'npm run lint', body: 'eslint' }, { command: 'npm run test', body: 'vitest run' }]
const ok: AgentVerificationResult = { success: true, exitCode: 0, stopped: false, timedOut: false, output: '', clipped: false }
const batch = () => useVerification.getState().batches.a
const run = vi.mocked(api.agentVerifyRun)
const launch = () => runVerifications(owner, checks, () => true)
function pauseFirst() {
  let finish!: (result: AgentVerificationResult) => void
  run.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  return finish
}
beforeEach(() => {
  vi.resetAllMocks()
  useVerification.setState({ batches: {} })
  vi.mocked(api.statFile).mockImplementation(async (_, path) => {
    if (path !== 'package.json') throw Error('missing')
    return { size: 200, mtime: 1 }
  })
  vi.mocked(api.readFile).mockResolvedValue({ size: 200, mtime: 1, binary: false,
    content: JSON.stringify({ packageManager: 'npm@9', scripts: { lint: 'eslint', test: 'vitest run' } }) })
  vi.mocked(api.agentVerifyStop).mockResolvedValue(true)
  run.mockResolvedValue(ok)
})

it('serializes the selected commands, retains a failure and rejects a second simultaneous batch', async () => {
  const finish = pauseFirst()
  const pending = launch()
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
  await launch()
  expect(run).toHaveBeenCalledOnce()
  expect(batch().items.map(item => item.status)).toEqual(['running', 'queued'])
  finish({ ...ok, success: false, exitCode: 1, output: '\x1b[31mfailed\x1b[0m', clipped: true })
  await pending
  expect(run.mock.calls.map(call => call[2])).toEqual(checks.map(item => item.command))
  expect(run.mock.calls[0][1]).not.toBe(run.mock.calls[1][1])
  expect(batch().items[0]).toMatchObject({ durationMs: expect.any(Number), exitCode: 1, output: 'failed', clipped: true })
  expect(verificationStatus(batch())).toBe('failed')
  await launch()
  expect(verificationStatus(batch())).toBe('passed')
  expect(batch().items[0].output).toBe('')
})

it('keeps only check names and outcomes for earlier turns, replaces reruns and drops them on close', async () => {
  run.mockResolvedValueOnce({ ...ok, output: 'old log' })
  await launch()
  const next = { ...owner, messageId: 'second' }
  await runVerifications(next, checks, () => true)
  await runVerifications(next, checks, () => true)
  expect(batch().history).toEqual([{ messageId: owner.messageId, stale: false,
    items: checks.map(({ command }) => ({ command, status: 'passed' })) }])
  expect(JSON.stringify(batch())).not.toContain('old log')
  reconcileVerifications([])
  expect(batch()).toBeUndefined()
})

it('stops the queue when a displayed command has been replaced or a different turn takes ownership', async () => {
  await runVerifications(owner, [{ ...checks[0], body: 'old' }], () => true)
  expect(run).not.toHaveBeenCalled()
  expect(verificationStatus(batch())).toBe('stale')
  let valid = true
  run.mockImplementationOnce(async () => { valid = false; return ok })
  await runVerifications(owner, checks, () => valid)
  expect(run).toHaveBeenCalledOnce()
  expect(verificationStatus(batch())).toBe('stale')
})

it('invalidates only the affected project during a run, on a later edit and on unsaved buffer changes', async () => {
  const finish = pauseFirst()
  const pending = launch()
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
  invalidateVerifications('/else')
  expect(batch().stale).toBe(false)
  invalidateVerifications('/repo')
  finish(ok)
  await pending
  expect(verificationStatus(batch())).toBe('stale')
  expect(run).toHaveBeenCalledOnce()
  await launch()
  invalidateVerifications('/repo')
  expect(verificationStatus(batch())).toBe('stale')
  await launch()
  reconcileVerifications([{ id: 'chat:a', root: '/repo', dirty: false }, { id: 'file', root: '/repo', dirty: true }])
  expect(verificationStatus(batch())).toBe('stale')
})

it('cancels exactly the active process and never resurrects closed or replaced tabs', async () => {
  const finish = pauseFirst()
  const pending = launch()
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
  stopVerification('a')
  stopVerification('a')
  expect(api.agentVerifyStop).toHaveBeenCalledExactlyOnceWith(run.mock.calls[0][1])
  finish(ok)
  await pending
  expect(verificationStatus(batch())).toBe('stopped')
  expect(run).toHaveBeenCalledOnce()
  const late = pauseFirst()
  const closed = launch()
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
  reconcileVerifications([])
  expect(api.agentVerifyStop).toHaveBeenCalledTimes(2)
  await runVerifications({ ...owner, messageId: 'replacement' }, checks, () => true)
  late({ ...ok, exitCode: 1 })
  await closed
  expect(batch().messageId).toBe('replacement')
  expect(verificationStatus(batch())).toBe('passed')
})

it('keeps spawn errors and missing exit codes distinct from success', async () => {
  run.mockRejectedValueOnce(Error('missing executable'))
  await launch()
  expect(verificationStatus(batch())).toBe('unknown')
  expect(batch().items[0]).toMatchObject({ status: 'unknown', output: 'Error: missing executable' })
  run.mockResolvedValueOnce({ ...ok, exitCode: null })
  await launch()
  expect(verificationStatus(batch())).toBe('unknown')
})
