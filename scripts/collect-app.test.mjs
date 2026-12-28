import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./collect-app.mjs', import.meta.url))

test('Windows collection copies the newest NSIS installer, not the first executable', {
  skip: process.platform !== 'win32',
}, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'tide-collect-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const dir = join(cwd, 'src-tauri/target/debug/bundle/nsis')
  mkdirSync(dir, { recursive: true })
  const old = join(dir, 'Tide Dev_0.0.60_x64-setup.exe')
  writeFileSync(old, 'old')
  utimesSync(old, 1000000000, 1000000000)
  writeFileSync(join(dir, 'Tide Dev_0.0.61_x64-setup.exe'), 'current')
  writeFileSync(join(dir, 'helper.exe'), 'unrelated')
  const result = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(readFileSync(join(cwd, 'release/tide-debug-setup.exe'), 'utf8'), 'current')
})
