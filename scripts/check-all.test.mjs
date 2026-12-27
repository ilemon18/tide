import assert from 'node:assert/strict'
import test from 'node:test'
import { runChecks } from './check-all.mjs'

test('verification overlaps docs with typechecking and waits for both before Cargo', async () => {
  const calls = []
  const types = Promise.withResolvers()
  const docs = Promise.withResolvers()
  const status = runChecks('--verify', async label => {
    calls.push(label)
    if (label === 'typecheck') return types.promise
    if (label === 'check:docs') return docs.promise
    return 0
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls.slice(-3), ['typecheck', 'docs tests', 'check:docs'])
  docs.resolve(0)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(!calls.includes('check:rust'))
  types.resolve(0)
  assert.equal(await status, 0)
  assert.equal(calls.at(-1), 'check:rust')
})

test('failed guards stop later work and every verification stage can fail the gate', async () => {
  for (const failure of ['i18n', 'docs tests', 'check:docs', 'typecheck', 'check:rust']) {
    const calls = []
    const status = await runChecks('--verify', async label => {
      calls.push(label)
      return Number(label === failure)
    })
    assert.equal(status, 1, failure)
    if (failure === 'i18n') assert.ok(!calls.includes('typecheck'))
    if (failure === 'docs tests') assert.ok(!calls.includes('check:docs'))
    if (failure !== 'check:rust') assert.ok(!calls.includes('check:rust'))
  }
})

test('standalone commands keep their original scope', async () => {
  const calls = []
  const record = async label => { calls.push(label); return 0 }
  await runChecks('--docs', record)
  assert.deepEqual(calls.splice(0), ['docs tests', 'check:docs'])
  await runChecks(undefined, record)
  assert.deepEqual(calls, ['icons:check', 'i18n', 'i18n:scan', 'check:workflows', 'check:overlays', 'typecheck'])
})

test('fast mode runs changed app tests only after frontend checks pass', async () => {
  const calls = []
  const record = async (label, script, args) => {
    calls.push([label, script, args])
    return label === 'test:changed' ? 2 : 0
  }
  assert.equal(await runChecks('--changed', record), 2)
  const [changed] = calls.splice(0)
  assert.deepEqual(changed[2], ['run', '--dir', 'src', '--changed', '--passWithNoTests'])
  assert.equal(await runChecks('--fast', record), 2)
  assert.deepEqual(calls.pop(), changed)
  const frontend = calls.splice(0)
  await runChecks(undefined, record)
  assert.deepEqual(calls, frontend)

  for (const failure of ['i18n', 'typecheck']) {
    assert.equal(await runChecks('--fast', async label => {
      assert.notEqual(label, 'test:changed')
      return Number(label === failure)
    }), 1)
  }
})
